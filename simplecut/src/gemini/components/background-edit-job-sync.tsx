"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "@convex/_generated/api";
import { EditorCore } from "@/core";
import { syncEditJobToChatAndTimeline } from "@/gemini/chat-actions";
import {
	normalizeHydratedMessages,
	serializeMessagesForPersistence,
	useGeminiChatStore,
} from "@/gemini/chat-store";
import {
	isBackgroundEditJobActive,
	supersededReplyIds,
	toHumanEditJobError,
	type BackgroundEditJobRecord,
} from "@/gemini/edit-jobs";
import type { GeminiUsage } from "@/gemini/protocol";

function parseUsageJson(raw: string | null | undefined): GeminiUsage | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" ? (parsed as GeminiUsage) : null;
	} catch {
		return null;
	}
}

function buildConversationSyncSignature(args: {
	clearedAt: number;
	previousInteractionId: string | null;
	usage: GeminiUsage | null;
	messages: unknown[];
}): string {
	return JSON.stringify({
		clearedAt: args.clearedAt,
		previousInteractionId: args.previousInteractionId ?? null,
		usage: args.usage ?? null,
		messages: args.messages,
	});
}

export function BackgroundEditJobSync() {
	const router = useRouter();
	const pathname = usePathname();
	const { isAuthenticated } = useConvexAuth();
	const currentChatProjectId = useGeminiChatStore((state) => state.projectId);
	const chatMessages = useGeminiChatStore((state) => state.messages);
	const previousInteractionId = useGeminiChatStore(
		(state) => state.previousInteractionId,
	);
	const chatUsage = useGeminiChatStore((state) => state.usage);
	const clearedAt = useGeminiChatStore((state) => state.clearedAt);
	const chatUpdatedAt = useGeminiChatStore((state) => state.chatUpdatedAt);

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
	const remoteProjectChat = useQuery(
		api.projectChats.getForProject,
		isAuthenticated && currentChatProjectId
			? { projectId: currentChatProjectId }
			: "skip",
	);

	const saveProjectChat = useMutation(api.projectChats.saveForProject);
	const announcedKeysRef = useRef<Set<string>>(new Set());
	const lastSavedChatSigRef = useRef<Map<string, string>>(new Map());
	const lastHydratedRemoteKeyRef = useRef<Map<string, string>>(new Map());

	// Hydrate persisted conversation for the active project from Convex when loaded/updated remotely
	useEffect(() => {
		if (!isAuthenticated || !currentChatProjectId || !remoteProjectChat) return;

		const remoteKey = `${remoteProjectChat.projectId}:${remoteProjectChat.updatedAt}:${remoteProjectChat.clearedAt}:${remoteProjectChat.messagesJson.length}`;
		if (
			lastHydratedRemoteKeyRef.current.get(remoteProjectChat.projectId) ===
			remoteKey
		) {
			return;
		}
		lastHydratedRemoteKeyRef.current.set(
			remoteProjectChat.projectId,
			remoteKey,
		);

		let parsedMessages: unknown[] = [];
		try {
			const parsed = JSON.parse(remoteProjectChat.messagesJson);
			if (Array.isArray(parsed)) parsedMessages = parsed;
		} catch {
			parsedMessages = [];
		}

		const normalizedMessages = normalizeHydratedMessages(parsedMessages);
		const parsedUsage = parseUsageJson(remoteProjectChat.usageJson);
		const remoteSig = buildConversationSyncSignature({
			clearedAt: remoteProjectChat.clearedAt,
			previousInteractionId: remoteProjectChat.previousInteractionId ?? null,
			usage: parsedUsage,
			messages: serializeMessagesForPersistence(normalizedMessages),
		});

		const localClearedAt = useGeminiChatStore.getState().clearedAt;
		if (remoteProjectChat.clearedAt >= localClearedAt) {
			lastSavedChatSigRef.current.set(remoteProjectChat.projectId, remoteSig);
		}

		useGeminiChatStore.getState().hydrateProjectConversation({
			projectId: remoteProjectChat.projectId,
			messages: normalizedMessages,
			previousInteractionId: remoteProjectChat.previousInteractionId ?? null,
			usage: parsedUsage,
			clearedAt: remoteProjectChat.clearedAt,
			updatedAt: remoteProjectChat.updatedAt,
		});
	}, [isAuthenticated, currentChatProjectId, remoteProjectChat]);

	// Persist active project's conversation changes (all turn types, attachments, edits) to Convex
	useEffect(() => {
		if (
			!isAuthenticated ||
			!currentChatProjectId ||
			remoteProjectChat === undefined
		) {
			return;
		}

		const hasStreamingMsg = chatMessages.some(
			(m) => m.role === "model" && (m.status === "pending" || m.status === "streaming"),
		);
		const delayMs = hasStreamingMsg ? 700 : 180;
		const targetProjectId = currentChatProjectId;
		// Build the full persistence payload only when a save is due.
		const timer = setTimeout(() => {
			const serializedMessages = serializeMessagesForPersistence(chatMessages);
			const remoteClearedAt = remoteProjectChat?.clearedAt ?? 0;
			const hasContentToSave = serializedMessages.length > 0;
			const hasNewerClearToSave =
				remoteProjectChat !== null &&
				serializedMessages.length === 0 &&
				clearedAt > remoteClearedAt;

			if (!hasContentToSave && !hasNewerClearToSave) return;
			if (chatUpdatedAt <= 0 && !hasContentToSave) return;

			const sig = buildConversationSyncSignature({
				clearedAt,
				previousInteractionId,
				usage: chatUsage,
				messages: serializedMessages,
			});
			if (lastSavedChatSigRef.current.get(currentChatProjectId) === sig) {
				return;
			}

			const payload = {
				projectId: targetProjectId,
				messagesJson: JSON.stringify(serializedMessages),
				previousInteractionId,
				usageJson: chatUsage ? JSON.stringify(chatUsage) : null,
				clearedAt,
				updatedAt: chatUpdatedAt || Date.now(),
			};

			void saveProjectChat(payload)
				.then((result) => {
					if (result?.saved) {
						lastSavedChatSigRef.current.set(targetProjectId, sig);
					}
				})
				.catch(() => null);
		}, delayMs);

		return () => clearTimeout(timer);
	}, [
		isAuthenticated,
		currentChatProjectId,
		remoteProjectChat,
		chatMessages,
		previousInteractionId,
		chatUsage,
		clearedAt,
		chatUpdatedAt,
		saveProjectChat,
	]);

	// Sync project edit jobs (including completed offline runs & active background jobs) into chat + timeline
	useEffect(() => {
		if (
			!isAuthenticated ||
			!currentChatProjectId ||
			!projectJobs ||
			remoteProjectChat === undefined
		) {
			return;
		}

		const effectiveClearedAt = Math.max(
			useGeminiChatStore.getState().clearedAt,
			remoteProjectChat?.clearedAt ?? 0,
		);

		const superseded = supersededReplyIds(projectJobs);
		const syncIntoCurrentProject = () => {
			let activeFoundJobId: string | null = null;
			const store = useGeminiChatStore.getState();
			if (store.projectId !== currentChatProjectId) return false;
			if (store.messages.some((m) => m.role === "model" && superseded.has(m.id))) {
				store.removeMessages([...superseded]);
			}
			const editor = EditorCore.getInstance();
			const editorReady = editor.project.getActiveOrNull()?.metadata.id === currentChatProjectId
				&& !editor.project.getIsLoading() && Boolean(editor.scenes.getActiveSceneOrNull());

			for (const rawJob of projectJobs) {
				const job = rawJob as unknown as BackgroundEditJobRecord;
				if (superseded.has(job.modelMessageId)) continue;
				const isActive = isBackgroundEditJobActive(job);
				if (isActive) {
					activeFoundJobId = job.jobId;
				}
				const isBeforeClear =
					effectiveClearedAt > 0 &&
					job.createdAt < effectiveClearedAt &&
					job.updatedAt < effectiveClearedAt;
				if (!isActive && isBeforeClear) {
					continue;
				}
				const canApplyTimeline =
					editorReady && currentChatProjectId === job.projectId && !job.appliedToTimeline;
				syncEditJobToChatAndTimeline({
					job,
					applyTimeline: canApplyTimeline,
				});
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
			return editorReady;
		};

		const editorReady = syncIntoCurrentProject();
		const hasPendingTimelineApply = projectJobs.some(
			(j) =>
				j.status === "completed" &&
				!j.appliedToTimeline &&
				(effectiveClearedAt === 0 ||
					j.createdAt >= effectiveClearedAt ||
					j.updatedAt >= effectiveClearedAt),
		);
		if (!hasPendingTimelineApply || !pathname?.startsWith("/editor/")) return;

		// Keyframe plans wait for their original scene. Track updates also notify
		// this listener, so only retry on a change of the active scene ID.
		const scenes = EditorCore.getInstance().scenes;
		let sceneId = scenes.getActiveSceneOrNull()?.id;
		const unsubscribe = scenes.subscribe(() => {
			const next = scenes.getActiveSceneOrNull()?.id;
			if (next === sceneId) return;
			sceneId = next;
			if (next) syncIntoCurrentProject();
		});
		if (editorReady) return unsubscribe;

		// If EditorProvider is still loading the project on mount, re-check briefly until active project matches
		const timer = setInterval(() => {
			if (syncIntoCurrentProject()) clearInterval(timer);
		}, 600);
		return () => {
			clearInterval(timer);
			unsubscribe();
		};
	}, [
		isAuthenticated,
		currentChatProjectId,
		projectJobs,
		remoteProjectChat,
		pathname,
	]);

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

	return null;
}
