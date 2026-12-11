"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "@convex/_generated/api";
import { EditorCore } from "@/core";
import { syncEditJobToChatAndTimeline } from "@/gemini/chat-actions";
import { useGeminiChatStore } from "@/gemini/chat-store";
import {
	fetchBackgroundEditJob,
	isBackgroundEditJobActive,
	toHumanEditJobError,
	type BackgroundEditJobRecord,
} from "@/gemini/edit-jobs";

export function BackgroundEditJobSync() {
	const router = useRouter();
	const pathname = usePathname();
	const { isAuthenticated } = useConvexAuth();
	const currentChatProjectId = useGeminiChatStore((state) => state.projectId);
	const localActiveJobId = useGeminiChatStore((state) => state.activeEditJobId);

	const recentJobs = useQuery(
		api.editJobs.listActiveOrRecent,
		isAuthenticated ? {} : "skip",
	);
	const projectJobs = useQuery(
		api.editJobs.listForProject,
		isAuthenticated && currentChatProjectId
			? { projectId: currentChatProjectId }
			: "skip",
	);

	const updateEditJob = useMutation(api.editJobs.updateEditJob);
	const markEditJobApplied = useMutation(api.editJobs.markEditJobApplied);
	const announcedKeysRef = useRef<Set<string>>(new Set());
	const lastSyncedSigRef = useRef<Map<string, string>>(new Map());

	// Sync project edit jobs (including completed offline runs & active background jobs) into chat + timeline
	useEffect(() => {
		if (!isAuthenticated || !currentChatProjectId || !projectJobs) return;

		const syncIntoCurrentProject = () => {
			let activeFoundJobId: string | null = null;
			let activeEditorProjectId: string | null = null;
			try {
				activeEditorProjectId =
					EditorCore.getInstance().project.getActiveOrNull()?.metadata.id ?? null;
			} catch {
				activeEditorProjectId = null;
			}

			for (const rawJob of projectJobs) {
				const job = rawJob as unknown as BackgroundEditJobRecord;
				if (isBackgroundEditJobActive(job)) {
					activeFoundJobId = job.jobId;
				}
				const canApplyTimeline =
					activeEditorProjectId === job.projectId && !job.appliedToTimeline;
				const { appliedNewTimelineChanges } = syncEditJobToChatAndTimeline({
					job,
					applyTimeline: canApplyTimeline,
				});
				if (job.status === "completed" && appliedNewTimelineChanges) {
					void markEditJobApplied({ jobId: job.jobId }).catch(() => null);
				}
			}

			const chatStore = useGeminiChatStore.getState();
			if (activeFoundJobId) {
				chatStore.setActiveEditJobId(activeFoundJobId);
				chatStore.setGenerating(true);
			} else if (
				chatStore.activeEditJobId &&
				projectJobs.some(
					(j) =>
						j.jobId === chatStore.activeEditJobId &&
						!isBackgroundEditJobActive(j as unknown as BackgroundEditJobRecord),
				)
			) {
				chatStore.setActiveEditJobId(null);
				chatStore.setGenerating(false);
			}
		};

		syncIntoCurrentProject();
		const hasPendingTimelineApply = projectJobs.some(
			(j) => j.status === "completed" && !j.appliedToTimeline,
		);
		if (!hasPendingTimelineApply) return;

		// If EditorProvider is still loading the project on mount, re-check briefly until active project matches
		const timer = setInterval(syncIntoCurrentProject, 600);
		return () => clearInterval(timer);
	}, [isAuthenticated, currentChatProjectId, projectJobs, markEditJobApplied]);

	// Celebrate completions / notify failures across all routes
	useEffect(() => {
		if (!recentJobs) return;
		for (const rawJob of recentJobs) {
			const job = rawJob as unknown as BackgroundEditJobRecord;
			const eventKey = `${job.jobId}:${job.status}`;
			if (announcedKeysRef.current.has(eventKey)) continue;

			const isFresh = Date.now() - job.updatedAt < 120_000;
			const isViewingThisProjectEditor =
				pathname?.startsWith(`/editor/${encodeURIComponent(job.projectId)}`) ||
				pathname === `/editor/${job.projectId}`;

			announcedKeysRef.current.add(eventKey);
			if (!isFresh || isViewingThisProjectEditor) continue;

			if (job.status === "completed") {
				toast.success(
					`Background edit ready: "${job.prompt.slice(0, 48)}${job.prompt.length > 48 ? "..." : ""}"`,
					{
						action: {
							label: "Open Editor",
							onClick: () =>
								router.push(`/editor/${encodeURIComponent(job.projectId)}`),
						},
					},
				);
			} else if (job.status === "failed") {
				toast.error(
					toHumanEditJobError(
						job.error,
						"A background edit ran into a temporary issue.",
					),
					{
						action: {
							label: "Open Project",
							onClick: () =>
								router.push(`/editor/${encodeURIComponent(job.projectId)}`),
						},
					},
				);
			}
		}
	}, [recentJobs, pathname, router]);

	// Keep active server jobs polled cleanly even while user navigates across /projects or /settings
	const activeJobIdsKey = (recentJobs ?? [])
		.filter((job) => isBackgroundEditJobActive(job as unknown as BackgroundEditJobRecord))
		.map((job) => job.jobId)
		.join(",");

	useEffect(() => {
		if (!isAuthenticated || !activeJobIdsKey) return;
		let cancelled = false;
		const jobIds = activeJobIdsKey.split(",").filter(Boolean);

		const pollAll = async () => {
			for (const jobId of jobIds) {
				if (cancelled) return;
				if (jobId === localActiveJobId) continue; // runTurn watcher already polls this
				try {
					const remote = await fetchBackgroundEditJob(jobId);
					if (!remote || cancelled) continue;

					if (remote.projectId === useGeminiChatStore.getState().projectId) {
						syncEditJobToChatAndTimeline({ job: remote, applyTimeline: true });
					}

					const sig = `${remote.status}|${remote.stage}|${remote.progress}|${remote.step}|${remote.toolCalls?.length ?? 0}`;
					if (lastSyncedSigRef.current.get(jobId) !== sig) {
						lastSyncedSigRef.current.set(jobId, sig);
						await updateEditJob({
							jobId: remote.jobId,
							status: remote.status,
							stage: remote.stage,
							step: remote.step,
							...(remote.detail ? { detail: remote.detail } : {}),
							progress: remote.progress,
							...(remote.thoughts ? { thoughts: remote.thoughts } : {}),
							...(remote.text ? { text: remote.text } : {}),
							...(typeof remote.processingSteps === "number"
								? { processingSteps: remote.processingSteps }
								: {}),
							...(remote.toolCalls && remote.toolCalls.length > 0
								? { toolCallsJson: JSON.stringify(remote.toolCalls) }
								: {}),
							...(remote.interactionId
								? { interactionId: remote.interactionId }
								: {}),
							...(remote.usage
								? { usageJson: JSON.stringify(remote.usage) }
								: {}),
							...(remote.error ? { error: remote.error } : {}),
						}).catch(() => null);
					}
				} catch {
					// Transient network issue; keep trying without stopping server job
				}
			}
		};

		void pollAll();
		const timer = setInterval(() => {
			void pollAll();
		}, 2500);

		return () => {
			cancelled = true;
			clearInterval(timer);
		};
	}, [isAuthenticated, activeJobIdsKey, localActiveJobId, updateEditJob]);

	return null;
}
