"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "@convex/_generated/api";
import {
	fetchBackgroundStyleJob,
	toHumanOnboardingError,
	type BackgroundStyleJobRecord,
} from "@/lib/style-onboarding";

export function BackgroundStyleJobSync() {
	const router = useRouter();
	const { isAuthenticated } = useConvexAuth();
	const latestJob = useQuery(
		api.userSkills.getLatestStyleJob,
		isAuthenticated ? {} : "skip",
	);
	const updateStyleJob = useMutation(api.userSkills.updateStyleLearningJob);
	const saveGeneratedSkill = useMutation(api.userSkills.saveGeneratedSkill);

	const announcedCompletionRef = useRef<Set<string>>(new Set());
	const lastSnapshotRef = useRef<string>("");

	useEffect(() => {
		if (!latestJob) return;
		const eventKey = `${latestJob.jobId}:${latestJob.attemptCount ?? 1}:${latestJob.status}`;
		if (
			latestJob.status === "completed" &&
			!announcedCompletionRef.current.has(eventKey)
		) {
			// Only celebrate recently finished jobs (last 90s) to avoid toast spam on reload
			announcedCompletionRef.current.add(eventKey);
			if (Date.now() - latestJob.updatedAt < 90_000) {
				toast.success(
					latestJob.resultSkillName
						? `Saved "${latestJob.resultSkillName}". Type @ in chat to use it.`
						: "Your style is ready. Type @ in chat to use it.",
					{
						action: {
							label: "View in Settings",
							onClick: () => router.push("/settings?tab=personality"),
						},
					},
				);
			}
		} else if (
			latestJob.status === "failed" &&
			!announcedCompletionRef.current.has(eventKey) &&
			Date.now() - latestJob.updatedAt < 90_000
		) {
			announcedCompletionRef.current.add(eventKey);
			toast.error(
				toHumanOnboardingError(
					latestJob.error || latestJob.message,
					"Background style learning hit a temporary snag. Open Settings → Personality to retry.",
				),
				{
					action: {
						label: "Retry in Settings",
						onClick: () => router.push("/settings?tab=personality"),
					},
				},
			);
		}
	}, [latestJob, router]);

	useEffect(() => {
		if (
			!isAuthenticated ||
			!latestJob ||
			(latestJob.status !== "queued" && latestJob.status !== "running")
		) {
			return;
		}

		let cancelled = false;
		const jobId = latestJob.jobId;

		const pollOnce = async () => {
			try {
				const remote: BackgroundStyleJobRecord | null =
					await fetchBackgroundStyleJob(jobId);
				if (cancelled || !remote) return;

				const sig = `${remote.status}|${remote.stage}|${remote.progress}|${remote.message}`;
				if (
					remote.status === "completed" &&
					remote.skill &&
					!remote.savedSkillId
				) {
					await saveGeneratedSkill({
						jobId: remote.jobId,
						name: remote.skill.name,
						description: remote.skill.description,
						instructions: remote.skill.instructions,
						triggers: remote.skill.triggers,
						styleProfile: remote.skill.styleProfile,
						sourceVideos: remote.skill.sourceVideos,
						userNotes: remote.skill.userNotes,
						activate: false,
					});
					return;
				}

				if (sig !== lastSnapshotRef.current) {
					lastSnapshotRef.current = sig;
					if (
						remote.progress > latestJob.progress ||
						remote.status !== latestJob.status ||
						remote.stage !== latestJob.stage ||
						remote.message !== latestJob.message
					) {
						const safeRemoteMessage = toHumanOnboardingError(
							remote.message,
							"Learning your personal editing style...",
						);
						const safeRemoteError = remote.error
							? toHumanOnboardingError(
									remote.error,
									"Style learning paused due to a temporary service issue. Tap Retry to try again.",
								)
							: undefined;
						await updateStyleJob({
							jobId: remote.jobId,
							status: remote.status,
							stage: remote.stage,
							message: safeRemoteMessage,
							progress: remote.progress,
							...(safeRemoteError ? { error: safeRemoteError } : {}),
							...(remote.savedSkillId
								? { resultSkillId: remote.savedSkillId }
								: {}),
						});
					}
				}
			} catch {
				// Transient network error while polling; retry next interval
			}
		};

		void pollOnce();
		const timer = setInterval(() => {
			void pollOnce();
		}, 2500);

		return () => {
			cancelled = true;
			clearInterval(timer);
		};
	}, [
		isAuthenticated,
		latestJob?.jobId,
		latestJob?.status,
		latestJob?.progress,
		latestJob?.stage,
		updateStyleJob,
		saveGeneratedSkill,
	]);

	return null;
}
