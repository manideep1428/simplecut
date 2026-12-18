import { bavkFetch } from "@/lib/bavk-client";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { hasActiveVideoUpload } from "@/media/upload-store";
import { insertCaptionChunksAsTextTrack, isCaptionOrSubtitleTrack } from "@/subtitles/insert";
import { captionActions } from "@/captions/commands";
import {
	executeCaptionAiActions,
	isCaptionStylePrompt,
	runCaptionAiEditTurn,
	type CaptionAiAction,
} from "@/captions/ai-actions";
import {
	executeEffectAiActions,
	runEffectAiEditTurn,
	type EffectAiAction,
} from "@/effects/ai-actions";
import { isEffectEditPrompt } from "@/effects/prompt-detection";
import { buildConstantRetime } from "@/retime";
import { isVisualElement } from "@/timeline";
import { mediaTimeFromSeconds, roundMediaTime } from "@/wasm";
import {
	isCaptionPrompt,
	isFaceswapPrompt,
	isMusicPrompt,
	isRemoveAudioPrompt,
	isSoundEffectPrompt,
	isTimelinePluginPrompt,
	isTransformPrompt,
} from "./prompt-detection";
import { applyTimelinePlugin, captureEditTimeline } from "./timeline-plugins";
import { insertOpenverseSoundEffect } from "@/sound-effects/timeline-insert";
import type { OpenverseSoundEffect } from "@/sound-effects/types";
import type { MediaAsset } from "@/media/types";
import { generateUUID } from "@/utils/id";
import { insertRenderedVideoLayer, insertStudioLayers } from "@/studio-layers/timeline";
import { getActiveStudioSkill, type StudioLayer } from "@/studio-layers/types";
import { useWorkspaceStore } from "@/editor/workspace-store";
import { syncConvexHttpAuth } from "@/lib/convex";
import { toClientBackendUrl } from "@/lib/env-config";
import { isTransientClientError } from "@/lib/style-onboarding";
import { hasLearnStyleMention, mentionedStyles, type StyleMention } from "./plugin-mentions";
import { api } from "@convex/_generated/api";
import {
	useGeminiChatStore,
	type GeminiAttachment,
	type GeminiModelMessage,
	type GeminiUserMessage,
} from "./chat-store";
import { recordStep, recordTools, restoreActivity, startActivity } from "./turn-activity";
import { buildChatTurnContext } from "./chat-context";
import { attachedFileObjects } from "./attachment-preview";
import {
	deleteGeminiFile,
	uploadGeminiFile,
	waitForGeminiFile,
} from "./client";
import {
	GEMINI_MAX_ATTACHMENTS,
	GEMINI_MAX_AUDIO_SECONDS,
	GEMINI_MAX_VIDEO_SECONDS,
} from "./constants";
import {
	GEMINI_SUPPORTED_FORMATS_LABEL,
	getGeminiLimitError,
	resolveGeminiMediaType,
	type GeminiMediaKind,
} from "./media";
import type { GeminiUsage } from "./protocol";
import {
	beginGeneration,
	detachGenerationWatcher,
	endGeneration,
	getErrorMessage,
	setActiveServerEditJobId,
	stopGenerating,
} from "./generation";
import {
	buildToolFallbackTextPatch,
	computeEditJobThoughtSeconds,
	liveStreamingJobIds,
	parseEditJobToolCalls,
	parseEditJobUsage,
	resolveSyncedEditJobText,
	startAndStreamBackgroundEditJob,
	toHumanEditJobError,
	type BackgroundEditJobRecord,
	type LiveEditJobStreamEvent,
} from "./edit-jobs";
import {
	forgetEdits,
	retryEditTurn,
	sendEdit,
	stopPicking,
} from "./edit/run-edit";
import type { GeminiEditTarget } from "./edit/types";
import type { ElementRef } from "@/timeline/types";

/** Something to attach: a project media asset or a file from disk. */
export type GeminiAttachmentSource =
	| { type: "asset"; asset: MediaAsset }
	| { type: "file"; file: File };

// Reuse an upload only if it outlives a long reply by a wide margin.
const UPLOAD_REUSE_MARGIN_MS = 60 * 60 * 1000;
const PROBE_TIMEOUT_MS = 10_000;

const uploadControllers = new Map<string, AbortController>();
const uploadedBackendVideos = new Map<string, string>();
const displayedJobTools = new Set<string>();
const syncedServerTextByJob = new Map<string, string>();
const pendingAsyncToolImports = new Map<string, Promise<void>>();
const failedAsyncToolImports = new Set<string>();
const latestSyncJobs = new Map<
	string,
	{
		job: BackgroundEditJobRecord;
		applyTimeline: boolean;
		update: (change: (message: GeminiModelMessage) => GeminiModelMessage) => void;
	}
>();

interface RenderedVideoImportTarget {
	videoUrl: string;
	fallbackUrls: string[];
	audioUrl?: string;
	audioFallbackUrls: string[];
	durationSeconds?: number;
	name?: string;
	storageKey?: string;
}

function extractRenderedVideoImportTarget(
	toolName: string | undefined,
	result: Record<string, any>,
): RenderedVideoImportTarget | null {
	if (result.success === false) return null;

	const nonVideoTools = new Set([
		"list_available_effects",
		"style_captions",
		"undo_last_edit",
		"edit_timeline_timing",
		"apply_timeline_effect",
		"animate_clip_zoom",
		"mix_clip_audio",
		"compose_studio_layers",
		"open_live_preview",
		"open_studio_editor",
		"caption",
		"sound_effects",
		"create_music",
	]);
	const resolvedTool = toolName || result.tool;
	if (
		(typeof resolvedTool === "string" && nonVideoTools.has(resolvedTool)) ||
		result.mode === "caption" ||
		result.mode === "sound_effects" ||
		result.mode === "create_music" ||
		result.type === "music"
	) {
		return null;
	}

	const isAudioExtractOnly = Boolean(
		result.audioFilename && !result.videoFilename && !result.maskedVideoFilename,
	);
	if (isAudioExtractOnly) return null;

	const streamUrl =
		toBackendUrl(result.data?.streamUrl) ??
		toBackendUrl(result.streamUrl) ??
		toBackendUrl(result.videoUrl);
	const downloadUrl =
		toBackendUrl(result.data?.downloadUrl) ??
		toBackendUrl(result.downloadUrl);
	const cdnUrl = toBackendUrl(result.cdnUrl) ?? toBackendUrl(result.data?.cdnUrl);
	const storageKey =
		typeof result.storageKey === "string" && result.storageKey.trim()
			? result.storageKey.trim()
			: undefined;
	const storageApiUrl = storageKey
		? toBackendUrl(`/api/media/cdn/${storageKey.replace(/^\/+/, "")}`)
		: undefined;

	const maskedUrl = toBackendUrl(result.maskedVideoUrl);
	const maskedDownloadUrl = toBackendUrl(result.maskedVideoDownloadUrl);
	const videoUrl = maskedUrl ?? streamUrl ?? cdnUrl ?? downloadUrl;
	if (!videoUrl) return null;

	const audioUrl =
		toBackendUrl(result.data?.audio?.streamUrl) ??
		toBackendUrl(result.audioUrl);
	const audioFallbackUrls = [
		toBackendUrl(result.data?.audio?.downloadUrl),
	].filter((u): u is string => Boolean(u && u !== audioUrl));

	const fallbackUrls = [
		cdnUrl,
		storageApiUrl,
		maskedDownloadUrl,
		downloadUrl,
		streamUrl,
	].filter((u): u is string => Boolean(u && u !== videoUrl));

	const durationSeconds =
		typeof result.durationSeconds === "number" &&
		Number.isFinite(result.durationSeconds) &&
		result.durationSeconds > 0
			? result.durationSeconds
			: undefined;

	const name =
		typeof result.videoFilename === "string" && result.videoFilename
			? result.videoFilename
			: typeof result.maskedVideoFilename === "string" && result.maskedVideoFilename
				? result.maskedVideoFilename
				: undefined;

	return {
		videoUrl,
		fallbackUrls,
		audioUrl,
		audioFallbackUrls,
		durationSeconds,
		name,
		storageKey,
	};
}

function markTransformAddedToTimeline(
	update: (change: (message: GeminiModelMessage) => GeminiModelMessage) => void,
	inserted: { trackId: string; elementId: string; audioElementId?: string },
) {
	update((message) => {
		if (!message.transform) return message;
		return {
			...message,
			transform: {
				...message.transform,
				details: {
					...(message.transform.details ?? {}),
					timelineAdded: true,
					trackId: inserted.trackId,
					elementId: inserted.elementId,
					...(inserted.audioElementId ? { audioElementId: inserted.audioElementId } : {}),
				},
			},
		};
	});
}

function applyToolCallOutcome({
	toolName,
	result,
	promptText,
	update,
	applyTimeline,
}: {
	toolName: string;
	result: Record<string, any>;
	promptText: string;
	update: (change: (message: GeminiModelMessage) => GeminiModelMessage) => void;
	applyTimeline: boolean;
}) {
	if (toolName === "animate_clip_zoom" || toolName === "mix_clip_audio") {
		if (!applyTimeline) return;
		if (result.success === false) {
			toast.error(result.error || "Could not prepare clip keyframes.");
			return;
		}
		try {
			return applyTimelinePlugin(EditorCore.getInstance(), toolName, result);
		} catch (error) {
			const reason = error instanceof Error ? error.message : "Could not apply clip keyframes.";
			toast.error(reason);
			update(message => ({ ...message, error: reason }));
			// A stale or invalid target must not block later tools or run on a replacement clip.
			return;
		}
	}
	if (toolName === "compose_studio_layers") {
		if (!applyTimeline) return;
		const plan = result;
		if (plan.success === false) {
			toast.error(
				typeof plan.error === "string"
					? plan.error
					: "Could not prepare the Studio layers.",
			);
			return;
		}
		try {
			const editor = EditorCore.getInstance();
			const project = editor.project.getActiveOrNull();
			const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
			const playhead = editor.playback.getCurrentTime();
			if (
				plan.version === 1 &&
				Array.isArray(plan.layers) &&
				project &&
				sceneId
			) {
				const outcome = insertStudioLayers({
					editor,
					projectId: project.metadata.id,
					sceneId,
					playhead,
					layers: plan.layers as StudioLayer[],
				});
				if (outcome.count > 0) {
					toast.success(
						outcome.queued > 0
							? "Studio layers added. Animation is queued."
							: "Studio layers added.",
					);
					const fallbackBlock = `### Studio Layers Added\n\n- Added **${outcome.count}** editable layer(s) to the timeline.${outcome.queued > 0 ? " Motion animation is queued." : ""}`;
					update((message) =>
						message.text.trim() ? message : { ...message, text: fallbackBlock },
					);
				}
				if (outcome.errors.length > 0) toast.error(outcome.errors.join(" "));
				return outcome.count > 0;
			}
		} catch (err) {
			console.warn("[GeminiChat] Failed to insert background Studio layers:", err);
		}
		return false;
	}

	return applyBackendToolResult({
		toolName,
		result,
		promptText,
		update,
		preserveStreamedText: true,
		applyTimeline,
	});
}

export function syncEditJobToChatAndTimeline({
	job,
	applyTimeline = true,
	fromLiveStream = false,
}: {
	fromLiveStream?: boolean;
	job: BackgroundEditJobRecord;
	applyTimeline?: boolean;
}): void {
	const store = getState();
	if (store.projectId !== job.projectId) {
		return;
	}

	const isActiveJob = job.status === "queued" || job.status === "running";
	const isBeforeClear =
		store.clearedAt > 0 &&
		typeof job.createdAt === "number" &&
		job.createdAt < store.clearedAt &&
		(typeof job.updatedAt !== "number" || job.updatedAt < store.clearedAt);
	if (!isActiveJob && isBeforeClear) {
		return;
	}

	const existingModel = store.messages.find(
		(m): m is GeminiModelMessage =>
			m.role === "model" &&
			(m.id === job.modelMessageId || m.editJobId === job.jobId),
	);
	// While live SSE is actively streaming tokens for this job in this tab,
	// ignore older in-flight Convex snapshots so tokens never roll backwards.
	if (!fromLiveStream && isActiveJob && existingModel && liveStreamingJobIds.has(job.jobId)) {
		return;
	}
	// A delayed running snapshot must not restart a finished turn's timer, or
	// revive a turn the user stopped while the stop request is on its way.
	if (isActiveJob && (existingModel?.status === "done" || existingModel?.status === "stopped") &&
		existingModel.editJobId === job.jobId) return;
	const modelId = existingModel?.id ?? job.modelMessageId;

	const parsedUsage = parseEditJobUsage(job);
	const calls = parseEditJobToolCalls(job);
	const isTerminal =
		job.status === "completed" ||
		job.status === "failed" ||
		job.status === "stopped";
	const incomingServerText = typeof job.text === "string" ? job.text : undefined;
	const prevServerText = syncedServerTextByJob.get(job.jobId);
	if (incomingServerText !== undefined) {
		syncedServerTextByJob.set(job.jobId, incomingServerText);
	}

	if (!existingModel) {
		const hasUserMsg = store.messages.some((m) => m.id === job.userMessageId);
		const missing: Array<GeminiUserMessage | GeminiModelMessage> = [];
		if (!hasUserMsg) {
			missing.push({
				id: job.userMessageId,
				role: "user",
				text: job.prompt,
				attachments: [],
			});
		}
		const initialThoughtSeconds = computeEditJobThoughtSeconds({
			thoughts: job.thoughts ?? "",
			hasMainOutput: (job.text ?? "").length > 0,
			isTerminal,
			createdAt: job.createdAt,
			updatedAt: job.updatedAt,
		});
		missing.push({
			id: modelId,
			role: "model",
			editJobId: job.jobId,
			text: job.text ?? "",
			thoughts: job.thoughts ?? "",
			...(initialThoughtSeconds !== undefined
				? { thoughtSeconds: initialThoughtSeconds }
				: {}),
			processingSteps: job.processingSteps ?? 0,
			status:
				job.status === "completed"
					? "done"
					: job.status === "failed"
						? "error"
						: job.status === "stopped"
							? "stopped"
							: "streaming",
			...(job.error ? { error: toHumanEditJobError(job.error) } : {}),
		});
		store.addMessages(missing);
	}

	const update = (change: (message: GeminiModelMessage) => GeminiModelMessage) =>
		getState().updateModelMessage({ id: modelId, update: change });

	update((message) => {
		const previous = message.activity ?? startActivity(job.createdAt);
		const next = recordTools({ ...previous, startedAt: job.createdAt, endedAt: undefined }, calls);
		// A Worker snapshot includes intermediate stages that may have passed between polls.
		// Replace the prefix instead of appending it again after a reconnect.
		const activity = job.activitySteps?.length
			? restoreActivity({ ...next, steps: job.activitySteps }) ?? next
			: next;
		const textSync = resolveSyncedEditJobText({
			existingText: message.text,
			incomingServerText,
			prevServerText,
		});
		const computedThoughtSeconds = computeEditJobThoughtSeconds({
			currentThoughtSeconds: message.thoughtSeconds,
			thoughts: typeof job.thoughts === "string" ? job.thoughts : message.thoughts,
			hasMainOutput: textSync.nextText.length > 0,
			isTerminal,
			createdAt: job.createdAt,
			updatedAt: job.updatedAt,
		});

		return {
			...message,
			editJobId: job.jobId,
			activity: isTerminal
				? { ...activity, endedAt: job.updatedAt }
				: job.activitySteps ? activity : recordStep(activity, job.step || "", job.detail, job.updatedAt),
			...(typeof job.thoughts === "string" ? { thoughts: job.thoughts } : {}),
			...(textSync.shouldUpdate ? { text: textSync.nextText } : {}),
			...(computedThoughtSeconds !== undefined
				? { thoughtSeconds: computedThoughtSeconds }
				: {}),
			...(typeof job.processingSteps === "number"
				? { processingSteps: job.processingSteps }
				: {}),
			status:
				job.status === "completed"
					? "done"
					: job.status === "failed"
						? "error"
						: job.status === "stopped"
							? "stopped"
							: "streaming",
			liveProgress: isTerminal
				? undefined
				: {
						step: job.step || "Editing on server...",
						detail: job.detail,
						current: job.progress,
						total: 100,
					},
			...(job.status === "failed"
				? {
						error: toHumanEditJobError(
							job.error,
							"Background editing paused due to a temporary issue. Please retry.",
						),
					}
				: {}),
			...(job.status === "completed" && parsedUsage
				? { usage: parsedUsage }
				: {}),
		};
	});

	syncEditJobTools(job, applyTimeline, update);

	if (job.status === "completed") {
		getState().finishTurn({
			interactionId: job.interactionId ?? null,
			usage: parsedUsage,
		});
	}

}

// The snapshot and live paths share the same ordered, persisted timeline cursor.
function syncEditJobTools(
	job: BackgroundEditJobRecord,
	applyTimeline: boolean,
	update: (change: (message: GeminiModelMessage) => GeminiModelMessage) => void,
) {
	const jobKey = JSON.stringify([job.projectId, job.jobId]);
	latestSyncJobs.set(jobKey, { job, applyTimeline, update });

	const calls = parseEditJobToolCalls(job);
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const activeScene = editor.scenes.getActiveSceneOrNull();
	const ready = applyTimeline && !job.appliedToTimeline && project?.metadata.id === job.projectId
		&& !editor.project.getIsLoading() && Boolean(activeScene);
	let count = project?.appliedEditTools?.[job.jobId] ?? 0;
	let blockedOnAsyncImport = false;
	for (const [index, call] of calls.entries()) {
		const key = JSON.stringify([job.projectId, job.jobId, index]);
		const apply = ready && index === count;
		const videoTarget = extractRenderedVideoImportTarget(call.toolName, call.result);
		if (!displayedJobTools.has(key)) {
			// Populate the chat card immediately; timeline import for rendered videos runs below if ready.
			const syncHandled = applyToolCallOutcome({
				toolName: call.toolName,
				result: call.result,
				promptText: job.prompt,
				update,
				applyTimeline: videoTarget ? false : apply,
			});
			displayedJobTools.add(key);
			if (!videoTarget && apply && (syncHandled !== false || call.result.success === false)) {
				count++;
				editor.project.recordEditProgress(job.jobId, count, false);
			}
		} else if (!videoTarget && apply) {
			const syncHandled = applyToolCallOutcome({
				toolName: call.toolName,
				result: call.result,
				promptText: job.prompt,
				update,
				applyTimeline: true,
			});
			if (syncHandled !== false || call.result.success === false) {
				count++;
				editor.project.recordEditProgress(job.jobId, count, false);
			}
		}

		if (videoTarget && apply) {
			if (pendingAsyncToolImports.has(key) || failedAsyncToolImports.has(key)) {
				blockedOnAsyncImport = true;
				break;
			}
			const targetSceneId = activeScene?.id;
			const importPromise = insertRenderedVideoLayer(editor, videoTarget.videoUrl, {
				audioUrl: videoTarget.audioUrl,
				fallbackUrls: videoTarget.fallbackUrls,
				audioFallbackUrls: videoTarget.audioFallbackUrls,
				durationSeconds: videoTarget.durationSeconds,
				name: videoTarget.name,
				storageKey: videoTarget.storageKey,
				preferMainTrack: true,
				expectedProjectId: job.projectId,
				expectedSceneId: targetSceneId,
			})
				.then((inserted) => {
					markTransformAddedToTimeline(update, inserted);
					const latestEntry = latestSyncJobs.get(jobKey);
					const latestJob = latestEntry?.job ?? job;
					const totalCalls = parseEditJobToolCalls(latestJob).length;
					const currentEditor = EditorCore.getInstance();
					const activeProject = currentEditor.project.getActiveOrNull();
					if (activeProject?.metadata.id === job.projectId) {
						const nextCount = Math.max(activeProject.appliedEditTools?.[job.jobId] ?? 0, index + 1);
						const isComplete = latestJob.status === "completed" && nextCount >= totalCalls;
						currentEditor.project.recordEditProgress(job.jobId, nextCount, isComplete);
						if (nextCount < totalCalls && latestEntry) {
							syncEditJobTools(latestJob, latestEntry.applyTimeline, latestEntry.update);
						}
					}
					toast.success(
						inserted.audioElementId
							? "Added rendered video and audio to Studio timeline."
							: "Added rendered video to Studio timeline.",
					);
				})
				.catch((error) => {
					const activeId = EditorCore.getInstance().project.getActiveOrNull()?.metadata.id;
					if (activeId !== job.projectId) return;
					failedAsyncToolImports.add(key);
					toast.error(
						error instanceof Error
							? error.message
							: "Could not add the rendered video to Studio.",
					);
				})
				.finally(() => {
					pendingAsyncToolImports.delete(key);
				});
			pendingAsyncToolImports.set(key, importPromise);
			blockedOnAsyncImport = true;
			break;
		}
	}
	if (!blockedOnAsyncImport && ready && job.status === "completed" && count === calls.length) {
		editor.project.recordEditProgress(job.jobId, count, true);
	}
}

// A new subscription starts with the server's complete prefix, even after a reconnect.
export function createLiveEditJobSync() {
	let job: BackgroundEditJobRecord | undefined;
	return (event: LiveEditJobStreamEvent) => {
		if (event.type === "job_started" || event.type === "snapshot" ||
			event.type === "done" || event.type === "stopped" || event.type === "error") {
			if (event.job) {
				job = { ...event.job, toolCalls: parseEditJobToolCalls(event.job) };
				syncEditJobToChatAndTimeline({ job, fromLiveStream: true });
			}
			return;
		}
		if (!job || getState().projectId !== job.projectId) return;
		const { modelMessageId: id, createdAt } = job;
		if (event.type === "stage" || event.type === "progress") {
			getState().updateModelMessage({ id, update: message => {
				if (message.activity?.endedAt !== undefined) return message;
				const current = event.type === "stage" ? event.progress
					: typeof event.current === "number" && event.total && event.total > 0
						? Math.round(25 + 65 * Math.min(1, Math.max(0, event.current / event.total)))
						: undefined;
				return {
					...message,
					status: "streaming",
					activity: recordStep(message.activity ?? startActivity(createdAt), event.step, event.detail, event.at),
					liveProgress: {
						step: event.step, detail: event.detail,
						current: Math.max(message.liveProgress?.current ?? 0, current ?? 0), total: 100,
					},
				};
			} });
			return;
		}
		if (event.type !== "tool_result") return;
		const calls = job.toolCalls ?? [];
		// A duplicate is already covered. A missing prefix is reconciled by the next snapshot.
		if (event.toolIndex !== calls.length) return;
		const { toolName, result, startedAt, completedAt } = event;
		const toolCalls = [...calls, { toolName, result, startedAt, completedAt }];
		job = { ...job, toolCalls };
		getState().updateModelMessage({ id, update: message => ({
			...message,
			activity: recordTools(message.activity ?? startActivity(createdAt), toolCalls),
		}) });
		syncEditJobTools(job, true, (update) => getState().updateModelMessage({ id, update }));
	};
}

function toBackendUrl(rawUrl?: unknown): string | undefined {
	return toClientBackendUrl(rawUrl);
}

async function resolveActiveVideoFilename({
	userMessage,
	signal,
}: {
	userMessage: GeminiUserMessage;
	signal: AbortSignal;
}): Promise<{ projectId?: string; videoFilename?: string }> {
	let projectId: string | undefined;
	let videoFile: File | null = null;
	let cacheKey: string | undefined;

	// Next check video/audio files directly attached in this chat message
	for (const att of userMessage.attachments) {
		if (att.kind !== "video" && att.kind !== "audio") continue;
		const attachedFile = attachedFileObjects.get(att.id);
		if (attachedFile) {
			videoFile = attachedFile;
			cacheKey = `att:${att.id}:${attachedFile.name}:${attachedFile.size}`;
			break;
		}
	}

	try {
		const editor = EditorCore.getInstance();
		projectId = editor.project.getActiveOrNull()?.metadata.id;
		const assets = editor.media.getAssets();

		if (!videoFile) {
			let chosenAsset = undefined as (typeof assets)[number] | undefined;

			// 1. Check asset backing an attached asset:<id> chip in this message
			for (const att of userMessage.attachments) {
				if (att.kind !== "video" && att.kind !== "audio") continue;
				if (att.sourceKey.startsWith("asset:")) {
					const assetId = att.sourceKey.slice("asset:".length);
					const match = assets.find((a) => a.id === assetId);
					if (match) {
						chosenAsset = match;
						break;
					}
				}
			}

			// 2. Check currently selected timeline element's asset
			if (!chosenAsset) {
				const selected = editor.selection.getSelectedElements();
				if (selected.length > 0) {
					const resolved = editor.timeline.getElementsWithTracks({
						elements: selected,
					});
					for (const item of resolved) {
						const mediaId = (item.element as { mediaId?: string }).mediaId;
						if (!mediaId) continue;
						const match = assets.find(
							(a) =>
								a.id === mediaId && (a.type === "video" || a.type === "audio"),
						);
						if (match) {
							chosenAsset = match;
							break;
						}
					}
				}
			}

			// 3. Check active scene track elements (prefer main video track over audio)
			if (!chosenAsset) {
				const scene = editor.scenes.getActiveSceneOrNull();
				if (scene) {
					const tracksToScan = [scene.tracks.main, ...scene.tracks.overlay];
					for (const track of tracksToScan) {
						for (const el of track.elements) {
							const mediaId =
								"mediaId" in el && typeof el.mediaId === "string"
									? el.mediaId
									: undefined;
							if (!mediaId) continue;
							const match = assets.find(
								(a) => a.id === mediaId && a.type === "video",
							);
							if (match) {
								chosenAsset = match;
								break;
							}
						}
						if (chosenAsset) break;
					}
				}
			}

			// 4. Fallback to first video (or audio) asset in the project
			if (!chosenAsset) {
				chosenAsset =
					assets.find((a) => a.type === "video") ??
					assets.find((a) => a.type === "audio");
			}

			if (chosenAsset?.file) {
				videoFile = chosenAsset.file;
				cacheKey = `${projectId ?? "default"}:${chosenAsset.id}:${chosenAsset.file.name}:${chosenAsset.file.size}`;
			} else if (
				chosenAsset &&
				(chosenAsset.storageKey || chosenAsset.cdnUrl || chosenAsset.originalUrl)
			) {
				// Remote-only asset synced via Convex/Bunny; bavk resolves via projectId
				return { projectId };
			}
		}
	} catch {
		// EditorCore may not be mounted in non-browser tests
	}

	if (!videoFile || !cacheKey) {
		return { projectId };
	}

	const cached = uploadedBackendVideos.get(cacheKey);
	if (cached) {
		return { projectId, videoFilename: cached };
	}

	// Upload editor media to bavk once when a tool prompt needs backend access
	try {
		const formData = new FormData();
		formData.append(videoFile.type.startsWith("audio/") ? "audio" : "video", videoFile);
		formData.append("title", videoFile.name);
		if (projectId) {
			formData.append("metadata", JSON.stringify({ projectId }));
		}
		const res = await bavkFetch("/api/upload", {
			method: "POST",
			body: formData,
			signal,
		});
		if (res.ok) {
			const json = await res.json();
			const uploadedFilename =
				json?.data?.video?.filename ?? json?.data?.audio?.filename;
			if (typeof uploadedFilename === "string" && uploadedFilename) {
				uploadedBackendVideos.set(cacheKey, uploadedFilename);
				return { projectId, videoFilename: uploadedFilename };
			}
		}
	} catch {
		// Ignore upload fallback failure; Gemini chat continues cleanly
	}

	return { projectId };
}

function toolFallbackPatch({
	message,
	fallbackText,
	preserveStreamedText,
	failed = false,
}: {
	message: GeminiModelMessage;
	fallbackText: string;
	preserveStreamedText: boolean;
	failed?: boolean;
}) {
	return buildToolFallbackTextPatch({
		currentText: message.text,
		fallbackText,
		preserveStreamedText,
		failed,
	});
}

function applyBackendToolResult({
	toolName,
	result,
	promptText,
	update,
	preserveStreamedText = false,
	applyTimeline = true,
}: {
	toolName?: string;
	result: Record<string, any>;
	promptText: string;
	update: (change: (message: GeminiModelMessage) => GeminiModelMessage) => void;
	preserveStreamedText?: boolean;
	applyTimeline?: boolean;
}): boolean | void {
	const decision =
		result.decision ||
		(toolName === "list_available_effects" ||
		result.tool === "list_available_effects"
			? "list_available_effects"
			: toolName === "style_captions" ||
				  result.tool === "style_captions"
				? "caption_style"
				: toolName === "undo_last_edit" ||
					  result.tool === "undo_last_edit"
					? "undo_edit"
					: toolName === "edit_timeline_timing" ||
						  result.tool === "edit_timeline_timing"
						? "timeline_timing"
						: toolName === "apply_timeline_effect" ||
							  result.tool === "apply_timeline_effect"
							? "effect"
							: toolName === "caption" ||
					  result.mode === "caption" ||
					  result.tool === "caption"
					? "caption"
					: toolName === "sound_effects" ||
						  result.mode === "sound_effects" ||
						  result.tool === "sound_effects"
						? "sound_effects"
						: toolName === "create_music" ||
						  result.mode === "create_music" ||
						  result.tool === "create_music" ||
						  result.type === "music"
						? "create_music"
						: toolName === "remove_audio" ||
							  result.mode === "remove_audio" ||
							  result.tool === "remove_audio" ||
							  result.type === "remove_audio"
							? "remove_audio"
							: toolName === "face_swap" ||
								  result.mode === "colab_faceswap" ||
								  result.decision === "colab_faceswap"
								? "colab_faceswap"
								: toolName === "open_live_preview" ||
									  result.tool === "open_live_preview"
									? "open_preview"
									: toolName === "open_studio_editor" ||
										  result.tool === "open_studio_editor"
										? "open_studio"
										: toolName === "veo_video_generate" ||
											  result.mode === "veo_generate" ||
											  result.mode === "veo_edit"
											? "veo"
											: "hono_direct");

	if (decision === "list_available_effects") {
		return;
	}

	if (decision === "open_preview") {
		if (!applyTimeline) return;
		const timestampSeconds =
			typeof result.timestampSeconds === "number" &&
			Number.isFinite(result.timestampSeconds)
				? Math.max(0, result.timestampSeconds)
				: undefined;
		const autoplay = Boolean(result.autoplay);
		const workspace = useWorkspaceStore.getState();
		if (workspace.workspaceMode === "chat") {
			workspace.openChatPreview();
		}
		try {
			const editor = EditorCore.getInstance();
			if (timestampSeconds !== undefined) {
				editor.playback.seek({
					time: mediaTimeFromSeconds({ seconds: timestampSeconds }),
				});
			}
			if (autoplay) {
				editor.playback.play();
			}
		} catch (err) {
			console.warn("Unable to control playback while opening preview:", err);
		}
		const block =
			timestampSeconds !== undefined
				? `### Live Video Preview\n\n- Opened video preview at **${timestampSeconds.toFixed(1)}s**${autoplay ? " and started playback" : ""}.`
				: `### Live Video Preview\n\n- Opened video-only preview beside chat${autoplay ? " and started playback" : ""}.`;
		toast.success(result.message || "Opened live video preview");
		update((message) => ({
			...message,
			...(preserveStreamedText
				? { text: message.text ? `${message.text}\n\n${block}` : block }
				: { status: "done", text: block }),
		}));
		return;
	}

	if (decision === "open_studio") {
		if (!applyTimeline) return;
		useWorkspaceStore.getState().openStudio();
		toast.success(result.message || "Switched to Studio timeline editor");
		const block = `### Opened Studio Editor\n\n- Switched to the full timeline workspace with tracks, assets, and properties synced to this conversation.`;
		update((message) => ({
			...message,
			...(preserveStreamedText
				? { text: message.text ? `${message.text}\n\n${block}` : block }
				: { status: "done", text: block }),
		}));
		return;
	}

	if (decision === "caption_style") {
		const rawActions = (result.captionActions ??
			result.data?.captionActions ??
			[]) as CaptionAiAction[];
		if (applyTimeline && Array.isArray(rawActions) && rawActions.length > 0) {
			try {
				const editor = EditorCore.getInstance();
				const applied = executeCaptionAiActions({
					editor,
					actions: rawActions,
				});
				if (applied.length > 0) {
					toast.success(result.message || "Captions updated", {
						action: {
							label: "Undo",
							onClick: () => {
								for (let i = 0; i < applied.length; i++) {
									editor.command.undo();
								}
							},
						},
					});
					const appliedBlock = `### Captions Updated\n\n${applied.map((item) => `- ${item}`).join("\n")}\n\n*(Use Undo / Ctrl+Z to revert)*`;
					update((message) => ({
						...message,
						...(preserveStreamedText
							? {
									text: message.text
										? `${message.text}\n\n${appliedBlock}`
										: appliedBlock,
								}
							: { status: "done", text: appliedBlock }),
					}));
					return true;
				}
			} catch (err) {
				console.error("Failed to apply Gemini style_captions tool:", err);
			}
		}
		return false;
	}

	if (decision === "undo_edit") {
		if (!applyTimeline) return;
		const steps = Math.max(1, Math.min(5, Number(result.steps ?? 1)));
		try {
			const editor = EditorCore.getInstance();
			if (!editor.command.canUndo()) return false;
			for (let i = 0; i < steps && editor.command.canUndo(); i++) {
				editor.command.undo();
			}
			toast.success(`Reverted last ${steps} edit(s)`);
			const block = `### Reverted Edit\n\n- Undid **${steps}** recent action(s) on the timeline.`;
			update((message) => ({
				...message,
				...(preserveStreamedText
					? { text: message.text ? `${message.text}\n\n${block}` : block }
					: { status: "done", text: block }),
			}));
			return true;
		} catch (err) {
			console.error("Failed to undo edit via Gemini tool:", err);
		}
		return false;
	}

	if (decision === "timeline_timing") {
		if (!applyTimeline) return;
		const timing = (result.timingAction ?? result) as {
			operation?: string;
			splitSeconds?: number;
			startSeconds?: number;
			durationSeconds?: number;
			playbackRate?: number;
			clipIndex?: number;
		};
		try {
			const editor = EditorCore.getInstance();
			const scene = editor.scenes.getActiveSceneOrNull();
			if (scene) {
				const allTargets: Array<{ trackId: string; element: any }> = [];
				for (const track of [scene.tracks.main, ...scene.tracks.overlay]) {
					for (const el of track.elements) {
						if (isVisualElement(el)) allTargets.push({ trackId: track.id, element: el });
					}
				}
				const selected = editor.selection.getSelectedElements();
				const selectedResolved =
					selected.length > 0
						? editor.timeline.getElementsWithTracks({ elements: selected })
						: [];
				const chosen =
					typeof timing.clipIndex === "number"
						? allTargets[Math.max(0, timing.clipIndex - 1)]
						: selectedResolved[0]
							? { trackId: selectedResolved[0].track.id, element: selectedResolved[0].element }
							: allTargets[0];

				const notes: string[] = [];
				if (chosen) {
					if (timing.operation === "split" && typeof timing.splitSeconds === "number") {
						const splitTime = roundMediaTime({
							time: mediaTimeFromSeconds({ seconds: timing.splitSeconds }),
						});
						const inserted = editor.timeline.splitElements({
							elements: [{ trackId: chosen.trackId, elementId: chosen.element.id }],
							splitTime,
						});
						if (!inserted.length) return false;
						notes.push(`Split **${chosen.element.name}** at **${timing.splitSeconds}s**`);
					} else if (timing.operation === "trim" && typeof timing.durationSeconds === "number") {
						editor.timeline.updateElements({
							updates: [
								{
									trackId: chosen.trackId,
									elementId: chosen.element.id,
									patch: {
										duration: roundMediaTime({
											time: mediaTimeFromSeconds({ seconds: timing.durationSeconds }),
										}),
									},
								},
							],
						});
						notes.push(`Trimmed **${chosen.element.name}** duration to **${timing.durationSeconds}s**`);
					} else if (timing.operation === "move" && typeof timing.startSeconds === "number") {
						editor.timeline.moveElements({
							moves: [
								{
									sourceTrackId: chosen.trackId,
									targetTrackId: chosen.trackId,
									elementId: chosen.element.id,
									newStartTime: roundMediaTime({
										time: mediaTimeFromSeconds({ seconds: timing.startSeconds }),
									}),
								},
							],
						});
						notes.push(`Moved **${chosen.element.name}** to **${timing.startSeconds}s**`);
					} else if (timing.operation === "speed" && typeof timing.playbackRate === "number") {
						editor.timeline.updateElementRetime({
							trackId: chosen.trackId,
							elementId: chosen.element.id,
							retime: buildConstantRetime({
								rate: timing.playbackRate,
								maintainPitch: false,
							}),
						});
						notes.push(`Set **${chosen.element.name}** speed to **${timing.playbackRate}x**`);
					}
				}
				if (notes.length > 0) {
					toast.success("Timeline timing updated", {
						action: { label: "Undo", onClick: () => editor.command.undo() },
					});
					const block = `### Timeline Timing Updated\n\n${notes.map((n) => `- ${n}`).join("\n")}\n\n*(Use Undo / Ctrl+Z to revert)*`;
					update((message) => ({
						...message,
						...(preserveStreamedText
							? { text: message.text ? `${message.text}\n\n${block}` : block }
							: { status: "done", text: block }),
					}));
					return true;
				}
			}
		} catch (err) {
			console.error("Failed to apply Gemini timeline timing tool:", err);
		}
		return false;
	}

	if (decision === "effect") {
		const rawActions = (result.effectActions ??
			result.data?.effectActions ??
			result.actions ??
			[]) as EffectAiAction[];
		if (applyTimeline && Array.isArray(rawActions) && rawActions.length > 0) {
			try {
				const editor = EditorCore.getInstance();
				const applied = executeEffectAiActions({
					editor,
					actions: rawActions,
				});
				if (applied.length > 0) {
					toast.success(result.message || "Effects applied to timeline", {
						action: {
							label: "Undo",
							onClick: () => editor.command.undo(),
						},
					});
					const appliedBlock = `### Effects Applied\n\n${applied.map((item) => `- ${item}`).join("\n")}\n\n*(Use Undo / Ctrl+Z to revert)*`;
					update((message) => ({
						...message,
						...(preserveStreamedText
							? {
									text: message.text
										? `${message.text}\n\n${appliedBlock}`
										: appliedBlock,
								}
							: { status: "done", text: appliedBlock }),
					}));
					return true;
				}
			} catch (err) {
				console.error("Failed to apply Gemini timeline effect tool:", err);
			}
		}
		return false;
	}

	const streamUrl =
		toBackendUrl(result.data?.streamUrl) ??
		toBackendUrl(result.streamUrl) ??
		toBackendUrl(result.videoUrl);
	const downloadUrl =
		toBackendUrl(result.data?.downloadUrl) ??
		toBackendUrl(result.downloadUrl) ??
		streamUrl;

	if (decision === "caption") {
		const captions = result.captions || result.data?.captions || [];
		const words = result.words || result.data?.words || [];
		let insertedTrackId: string | null = null;
		if (applyTimeline) {
			try {
				const editor = EditorCore.getInstance();
				if (editor && Array.isArray(words) && words.length > 0) {
					captionActions.setTranscript({
						editor,
						transcript: {
							id: `tr_${generateUUID().slice(0, 10)}`,
							language: result.language || "auto",
							words,
							createdAt: new Date().toISOString(),
						},
					});
					insertedTrackId =
						editor.scenes.getActiveSceneOrNull()?.captions?.trackId ?? "captions";
					toast.success(`Inserted ${words.length} word-timed captions`);
				} else if (editor && Array.isArray(captions) && captions.length > 0) {
					insertedTrackId =
						captionActions.replaceFromCues({ editor, cues: captions }) ??
						insertCaptionChunksAsTextTrack({ editor, captions });
					if (insertedTrackId) {
						toast.success(`Inserted ${captions.length} captions as timeline track`);
					}
				}
				const recommendedActions = (result.recommendedCaptionActions ??
					result.data?.recommendedCaptionActions) as CaptionAiAction[] | undefined;
				if (editor && Array.isArray(recommendedActions) && recommendedActions.length > 0) {
					executeCaptionAiActions({ editor, actions: recommendedActions });
				}
			} catch (insertErr) {
				console.warn("[GeminiChat] Failed to insert caption track:", insertErr);
			}
		}

		const audioTrackUrl = toBackendUrl(result.audioUrl);
		const fallbackText =
			`### 📝 AI Captions & Subtitles Layer\n\n` +
			`- **Captions Generated**: \`${captions.length}\` segments\n` +
			`- **Timeline Layer**: ${insertedTrackId ? `✅ Added to timeline as new editable text layer (\`${insertedTrackId}\`)` : "Ready to add to timeline"}\n\n` +
			`The audio of your video was transcribed. You can review and edit any misspellings below and sync to the timeline:`;

		update((message) => ({
			...message,
			...toolFallbackPatch({ message, fallbackText, preserveStreamedText }),
			transform: {
				backend: "gemini",
				mode: "caption",
				decision: "caption",
				pyStarted: false,
				colabStarted: false,
				message:
					result.message ||
					"Captions generated successfully from audio using Gemini.",
				prompt: promptText,
				captions,
				fullText: result.fullText || result.data?.fullText,
				audioUrl: audioTrackUrl,
				status: result.success === false ? "error" : "completed",
				details: {
					trackId: insertedTrackId,
					cueCount: captions.length,
					language: result.language || "en",
				},
			},
		}));
		return Boolean(insertedTrackId) || (!words.length && !captions.length);
	}

	if (decision === "sound_effects") {
		const soundEffects: OpenverseSoundEffect[] = Array.isArray(result.results)
			? result.results
			: [];
		const selected = (result.selectedEffect ?? soundEffects[0]) as
			| OpenverseSoundEffect
			| undefined;
		const startSeconds =
			typeof result.startSeconds === "number" &&
			Number.isFinite(result.startSeconds)
				? Math.max(0, result.startSeconds)
				: undefined;
		const gainDb =
			typeof result.gainDb === "number" && Number.isFinite(result.gainDb)
				? result.gainDb
				: undefined;

		let insertedTitle: string | null = null;
		if (applyTimeline && result.success !== false && selected && result.action !== "search") {
			try {
				const editor = EditorCore.getInstance();
				if (
					insertOpenverseSoundEffect({
						editor,
						effect: selected,
						startTimeSeconds: startSeconds,
						gainDb,
					})
				) {
					insertedTitle = selected.title;
					toast.success(`Added sound effect "${selected.title}" to timeline`, {
						action: { label: "Undo", onClick: () => editor.command.undo() },
					});
				}
			} catch (err) {
				console.warn("Unable to auto-insert Openverse SFX on timeline:", err);
			}
		}

		const fallbackText =
			`### Sound Effects (Openverse API)\n\n` +
			(selected
				? `- **Query**: \`${result.query || promptText}\`\n- **Selected**: **${selected.title}** (${selected.durationSeconds}s)${insertedTitle ? " ✅ Added to timeline" : ""}\n- **Matches**: ${soundEffects.length} Openverse result(s) below`
				: result.message || "No matching sound effects found.");

		update((message) => ({
			...message,
			...toolFallbackPatch({ message, fallbackText, preserveStreamedText }),
			transform: {
				backend: "hono",
				mode: "sound_effects",
				decision: "sound_effects",
				pyStarted: false,
				colabStarted: false,
				veoStarted: false,
				message: result.message || "Fetched Openverse sound effects.",
				prompt: promptText,
				audioUrl: toBackendUrl(result.audioUrl) ?? selected?.streamUrl,
				downloadUrl: result.downloadUrl ?? selected?.url,
				query: result.query || promptText,
				startSeconds,
				gainDb,
				soundEffects,
				logs: result.logs || [],
				status: result.success === false ? "error" : "completed",
			},
		}));
		return !selected || result.action === "search" || Boolean(insertedTitle);
	}

	if (decision === "create_music") {
		const audioTrackUrl = toBackendUrl(result.audioUrl);
		const musicDownloadUrl = toBackendUrl(result.downloadUrl) ?? audioTrackUrl;
		const fallbackText =
			`### 🎵 AI Music Generated\n\n` +
			`- **Genre & Mood**: \`${result.genre || "ambient"}\` • \`${result.mood || "cinematic"}\`  \n` +
			`- **Tempo**: \`${result.tempo || 120} BPM\` | **Duration**: \`${result.durationSeconds || 15}s\`  \n` +
			`${result.message ?? ""}`;

		update((message) => ({
			...message,
			...toolFallbackPatch({ message, fallbackText, preserveStreamedText }),
			transform: {
				backend: "hono",
				mode: "create_music",
				decision: "create_music",
				reasoning: result.reasoning,
				veoStarted: false,
				pyStarted: false,
				colabStarted: false,
				model: result.model || "Google DeepMind Lyria (MusicFX)",
				message: result.message || "AI music generated.",
				prompt: promptText,
				audioUrl: audioTrackUrl,
				downloadUrl: musicDownloadUrl,
				genre: result.genre,
				mood: result.mood,
				tempo: result.tempo,
				durationSeconds: result.durationSeconds,
				logs: result.logs || [],
				status: result.success === false ? "error" : "completed",
			},
		}));
		return;
	}

	if (decision === "remove_audio") {
		const mutedVideoUrl = toBackendUrl(result.videoUrl) ?? streamUrl;
		const mutedDownloadUrl = toBackendUrl(result.downloadUrl) ?? mutedVideoUrl;
		const fallbackText =
			`### 🔇 Audio Stripped / Silent Video Ready\n\n` +
			`${result.message ?? ""}`;

		update((message) => ({
			...message,
			...toolFallbackPatch({ message, fallbackText, preserveStreamedText }),
			transform: {
				backend: "hono",
				mode: "remove_audio",
				decision: "remove_audio",
				reasoning: result.reasoning,
				veoStarted: false,
				pyStarted: false,
				colabStarted: false,
				message: result.message || "Audio removed cleanly.",
				prompt: promptText,
				videoUrl: mutedVideoUrl,
				downloadUrl: mutedDownloadUrl,
				...(typeof result.durationSeconds === "number" && Number.isFinite(result.durationSeconds)
					? { durationSeconds: result.durationSeconds }
					: {}),
				audioRemoved: true,
				logs: [],
				status: result.success === false ? "error" : "completed",
			},
		}));
		return;
	}

	if (decision === "veo") {
		const isEditTask =
			result.task === "edit" ||
			result.task === "extend" ||
			result.mode === "veo_edit";
		const failed = result.success === false;
		const resolvedError =
			typeof result.error === "string" && result.error.trim()
				? result.error.trim()
				: undefined;
		const headingTitle = failed
			? "AI Video Edit Failed"
			: isEditTask
				? "AI Video Edit Complete"
				: "AI Video Generation Complete";
		const audioTrackUrl = failed
			? undefined
			: (toBackendUrl(result.data?.audio?.streamUrl) ??
				toBackendUrl(result.audioUrl));
		const durationSeconds =
			typeof result.durationSeconds === "number" && Number.isFinite(result.durationSeconds)
				? result.durationSeconds
				: undefined;
		const segmentsProcessed =
			typeof result.segmentsProcessed === "number" && Number.isFinite(result.segmentsProcessed)
				? result.segmentsProcessed
				: undefined;
		const fallbackText = failed
			? `### ${headingTitle}\n\n- ${resolvedError || result.message || "Gemini Omni Flash could not process this clip."}`
			: `### 🎬 ${headingTitle}\n\n` +
				`${result.message ?? ""}`;

		update((message) => ({
			...message,
			liveProgress: undefined,
			...toolFallbackPatch({ message, fallbackText, preserveStreamedText, failed }),
			transform: {
				backend: "veo",
				mode: "veo_generate",
				decision: "veo",
				reasoning: result.reasoning,
				veoStarted: true,
				pyStarted: false,
				colabStarted: false,
				model: result.model || "gemini-omni-1.2-flash",
				message: failed
					? resolvedError || result.message || "Gemini Omni Flash could not process this video."
					: result.message ||
						(isEditTask
							? "Edited source video via Omni Flash 1.2."
							: "Generated video via Omni Flash 1.2."),
				prompt: promptText,
				videoUrl: failed ? undefined : streamUrl,
				audioUrl: audioTrackUrl,
				downloadUrl: failed ? undefined : downloadUrl,
				durationSeconds,
				segmentsProcessed,
				status: failed ? "error" : "completed",
			},
		}));
		return;
	}

	if (decision === "colab_faceswap") {
		const maskedStreamUrl = toBackendUrl(result.maskedVideoUrl) ?? streamUrl;
		const maskedDownloadUrl =
			toBackendUrl(result.maskedVideoDownloadUrl) ?? downloadUrl;
		const audioTrackUrl =
			toBackendUrl(result.audioUrl) ??
			toBackendUrl(result.data?.audio?.streamUrl);
		const fallbackText =
			`### 🎭 Face Swap Pipeline (Human-Depth Masking)\n\n` +
			`- **Job ID**: \`${result.jobId ?? "n/a"}\`\n` +
			`${result.message ?? ""}`;

		update((message) => ({
			...message,
			...toolFallbackPatch({ message, fallbackText, preserveStreamedText }),
			transform: {
				backend: "colab",
				mode: "colab_faceswap",
				decision: "colab_faceswap",
				pyStarted: true,
				colabStarted: true,
				message: result.message || "Face swap pipeline finished.",
				prompt: promptText,
				jobId: result.jobId,
				status: result.data?.status || (result.success === false ? "error" : "completed"),
				pipeline:
					result.data?.pipeline ||
					"Google Colab (process_genjustu.py / T4 GPU)",
				videoUrl: maskedStreamUrl,
				downloadUrl: maskedDownloadUrl,
				audioUrl: audioTrackUrl,
				maskedVideoUrl: maskedStreamUrl,
				maskedVideoDownloadUrl: maskedDownloadUrl,
				logs: result.logs || [],
				details: result.details || result.data?.details || {},
			},
		}));
		return;
	}

	// Default: rendered edit / cut / trim / plugin transform
	const failed = result.success === false;
	const audioTrackUrl = failed ? undefined :
		toBackendUrl(result.data?.audio?.streamUrl) ??
		toBackendUrl(result.audioUrl);
	const editVideoUrl = failed || (result.audioFilename && !result.videoFilename)
		? undefined
		: streamUrl;
	const editSummary = result.message || (failed ? "The edit failed." : "Edited media is ready.");
	const fallbackText =
		`### ${failed ? "Edit Failed" : "Edit Complete"}\n\n` +
		editSummary;

	update((message) => ({
		...message,
		...toolFallbackPatch({ message, fallbackText, preserveStreamedText, failed }),
		transform: {
			backend: "hono",
			mode: toolName === "render_narrated_animation" || toolName === "render_2d_short"
				? "narrated_animation"
				: toolName === "video_effects" || result.tool === "video_effects"
					? "video_effects"
					: "hono_direct",
			...(toolName === "render_2d_short" && { pipeline: toolName }),
			decision: "hono_direct",
			reasoning: undefined,
			veoStarted: false,
			pyStarted: false,
			colabStarted: false,
			message: editSummary,
			prompt: promptText,
			videoUrl: editVideoUrl,
			audioUrl: audioTrackUrl,
			downloadUrl: failed ? undefined : downloadUrl,
			...(typeof result.durationSeconds === "number" && Number.isFinite(result.durationSeconds)
				? { durationSeconds: result.durationSeconds }
				: {}),
			logs: result.logs || [],
			status: failed ? "error" : "completed",
		},
	}));
}

function getState() {
	return useGeminiChatStore.getState();
}

/** Reads duration and whether there's a picture, for files picked from disk. */
function probeMedia({
	file,
}: {
	file: File;
}): Promise<{ durationSeconds?: number; hasVideo?: boolean }> {
	return new Promise((resolve) => {
		const element = document.createElement("video");
		const url = URL.createObjectURL(file);
		const finish = (result: { durationSeconds?: number; hasVideo?: boolean }) => {
			window.clearTimeout(timer);
			URL.revokeObjectURL(url);
			element.removeAttribute("src");
			element.load();
			resolve(result);
		};
		const timer = window.setTimeout(() => finish({}), PROBE_TIMEOUT_MS);

		element.preload = "metadata";
		element.muted = true;
		element.onloadedmetadata = () =>
			finish({
				durationSeconds: Number.isFinite(element.duration)
					? element.duration
					: undefined,
				hasVideo: element.videoWidth > 0,
			});
		element.onerror = () => finish({});
		element.src = url;
	});
}

async function describeSource({
	source,
}: {
	source: GeminiAttachmentSource;
}): Promise<{
	file: File;
	name: string;
	sourceKey: string;
	kind?: GeminiMediaKind;
	durationSeconds?: number;
}> {
	if (source.type === "asset") {
		const { asset } = source;
		return {
			file: asset.file,
			name: asset.name,
			sourceKey: `asset:${asset.id}`,
			kind: asset.type,
			durationSeconds: asset.type === "image" ? undefined : asset.duration,
		};
	}

	const { file } = source;
	const sourceKey = `file:${file.name}:${file.size}:${file.lastModified}`;
	if (resolveGeminiMediaType({ mimeType: file.type, fileName: file.name })?.kind === "image") {
		return { file, name: file.name, sourceKey, kind: "image" };
	}
	const probe = await probeMedia({ file });
	return {
		file,
		name: file.name,
		sourceKey,
		kind:
			probe.hasVideo === undefined
				? undefined
				: probe.hasVideo
					? "video"
					: "audio",
		durationSeconds: probe.durationSeconds,
	};
}

/**
 * Checks each source against the documented limits, adds it to the draft and
 * uploads it to the Files API (or reuses an earlier upload of the same clip).
 */
export async function attachMedia({
	sources,
}: {
	sources: GeminiAttachmentSource[];
}) {
	for (const source of sources) {
		const described = await describeSource({ source });
		const { file, name, sourceKey, durationSeconds } = described;
		const state = getState();

		const media = resolveGeminiMediaType({
			mimeType: file.type,
			fileName: name,
			kind: described.kind,
		});
		if (!media) {
			toast.error(`Gemini can't read ${name}`, {
				description: `Use ${GEMINI_SUPPORTED_FORMATS_LABEL}.`,
			});
			continue;
		}

		const limitError = getGeminiLimitError({
			kind: media.kind,
			sizeBytes: file.size,
			durationSeconds,
		});
		if (limitError) {
			toast.error(`${name} is too large for Gemini`, {
				description: limitError,
			});
			continue;
		}

		if (state.draftAttachments.some((item) => item.sourceKey === sourceKey)) {
			toast.info(`${name} is already attached.`);
			continue;
		}

		if (state.draftAttachments.length >= GEMINI_MAX_ATTACHMENTS) {
			toast.error(`Attach up to ${GEMINI_MAX_ATTACHMENTS} clips per message.`);
			break;
		}

		const maxSeconds =
			media.kind === "video" ? GEMINI_MAX_VIDEO_SECONDS : GEMINI_MAX_AUDIO_SECONDS;
		const attachedSeconds = state.draftAttachments
			.filter((item) => item.kind === media.kind)
			.reduce((total, item) => total + (item.durationSeconds ?? 0), 0);
		if (media.kind !== "image" && attachedSeconds + (durationSeconds ?? 0) > maxSeconds) {
			toast.error(`Too much ${media.kind} for one message`, {
				description: `Gemini accepts up to ${maxSeconds / 3600} hours of ${media.kind} per message.`,
			});
			continue;
		}

		const previous = state.uploads[sourceKey];
		const canReuse =
			previous !== undefined &&
			(previous.expiresAt ?? 0) - Date.now() > UPLOAD_REUSE_MARGIN_MS;

		const attachment: GeminiAttachment = {
			id: generateUUID(),
			sourceKey,
			name,
			kind: media.kind,
			mimeType: media.mimeType,
			sizeBytes: file.size,
			durationSeconds,
			status: canReuse ? "ready" : "uploading",
			progress: canReuse ? 1 : 0,
			fileName: canReuse ? previous.fileName : undefined,
		};
		attachedFileObjects.set(attachment.id, file);
		state.addDraftAttachment(attachment);

		if (!canReuse) void uploadAttachment({ attachment, file });
	}
}

async function uploadAttachment({
	attachment,
	file,
}: {
	attachment: GeminiAttachment;
	file: File;
}) {
	const controller = new AbortController();
	uploadControllers.set(attachment.id, controller);

	const update = (patch: Partial<GeminiAttachment>) =>
		getState().updateDraftAttachment({ id: attachment.id, patch });

	let lastPercent = 0;
	try {
		const uploaded = await uploadGeminiFile({
			file,
			mimeType: attachment.mimeType,
			displayName: attachment.name,
			signal: controller.signal,
			onProgress: (progress) => {
				const percent = Math.floor(progress * 100);
				if (percent === lastPercent) return;
				lastPercent = percent;
				update({ progress });
			},
		});

		// The file exists on Google's side from here on, so record its name
		// before waiting: removing the attachment now must delete it.
		update({ status: "processing", progress: 1, fileName: uploaded.name });

		const active =
			uploaded.state === "ACTIVE"
				? uploaded
				: await waitForGeminiFile({
					name: uploaded.name,
					signal: controller.signal,
				});

		getState().setUpload({
			sourceKey: attachment.sourceKey,
			upload: {
				fileName: active.name,
				expiresAt: active.expirationTime
					? Date.parse(active.expirationTime)
					: undefined,
				sent: false,
			},
		});
		update({ status: "ready" });
	} catch (error) {
		if (controller.signal.aborted) return;
		update({
			status: "error",
			error: getErrorMessage({ error, fallback: "Upload failed." }),
		});
	} finally {
		uploadControllers.delete(attachment.id);
	}
}

/** Removes a draft attachment. Uploads that were never sent are deleted. */
export function removeAttachment({ id }: { id: string }) {
	const state = getState();
	const attachment = state.draftAttachments.find((item) => item.id === id);
	if (!attachment) return;

	uploadControllers.get(id)?.abort();
	attachedFileObjects.delete(id);
	state.removeDraftAttachment(id);

	const upload = state.uploads[attachment.sourceKey];
	if (upload?.sent) return;

	const fileName = attachment.fileName ?? upload?.fileName;
	if (fileName) {
		state.removeUpload(attachment.sourceKey);
		void deleteGeminiFile({ name: fileName });
	}
}

export function isDraftSendable({
	isGenerating,
	draftText,
	draftAttachments,
	editTarget,
	isCapturingTarget,
}: {
	isGenerating: boolean;
	draftText: string;
	draftAttachments: GeminiAttachment[];
	editTarget?: GeminiEditTarget | null;
	isCapturingTarget?: boolean;
}): boolean {
	if (isGenerating || isCapturingTarget) return false;
	// An edit needs a description of the change; attachments aren't used.
	if (editTarget) return draftText.trim().length > 0;
	return (
		(draftText.trim().length > 0 || draftAttachments.length > 0) &&
		draftAttachments.every((attachment) => attachment.status === "ready")
	);
}

function createModelMessage(): GeminiModelMessage {
	return {
		id: generateUUID(),
		role: "model",
		text: "",
		thoughts: "",
		processingSteps: 0,
		activity: startActivity(Date.now()),
		status: "pending",
	};
}

/**
 * Detects if a prompt or route mode targets video transformation.
 */
export {
	isTransformPrompt,
	isCaptionPrompt,
	isMusicPrompt,
	isSoundEffectPrompt,
	isRemoveAudioPrompt,
	isFaceswapPrompt,
} from "./prompt-detection";

/**
 * Executes a Video Transformation turn:
 * - If normal video transformation -> routed directly to Hono backend (no Python/Colab started).
 * - Only if user specifies faceswap -> starts Colab / Python pipeline.
 */
export async function runTransformTurn({
	userMessage,
	modelMessageId,
	isFaceswap,
	isCaption,
	isMusic,
	isRemoveAudio,
}: {
	userMessage: GeminiUserMessage;
	modelMessageId: string;
	isFaceswap: boolean;
	isCaption?: boolean;
	isMusic?: boolean;
	isRemoveAudio?: boolean;
}) {
	const controller = beginGeneration();
	const update = (change: (message: GeminiModelMessage) => GeminiModelMessage) =>
		getState().updateModelMessage({ id: modelMessageId, update: change });

	update((message) => ({
		...message,
		status: "streaming",
		text: isCaption
			? "Extracting audio for speech transcription..."
			: isMusic
				? "Generating background music..."
				: isRemoveAudio
					? "Stripping audio track and creating silent video..."
					: isFaceswap
						? "Face Swap specified in prompt. Running face swap pipeline..."
						: "Processing video transformation...",
	}));

	try {
		// Find video file: check attachments, or active editor assets
		let videoFile: File | null = null;
		for (const att of userMessage.attachments) {
			const f = attachedFileObjects.get(att.id);
			if (f && (att.kind === "video" || att.kind === "audio")) {
				videoFile = f;
				break;
			}
		}

		if (!videoFile) {
			const editor = EditorCore.getInstance();
			const assets = editor.media.getAssets();
			const videoAsset = assets.find((a) => a.type === "video" || a.type === "audio");
			if (videoAsset) {
				videoFile = videoAsset.file;
			}
		}

		const routeMode = getState().routeMode;
		const formData = new FormData();
		formData.append("prompt", userMessage.text);
		formData.append(
			"mode",
			isCaption
				? "caption"
				: isMusic
					? "music"
					: isRemoveAudio
						? "remove_audio"
						: isFaceswap
							? "faceswap"
							: routeMode || "auto"
		);
		formData.append("title", userMessage.text.slice(0, 50));

		if (videoFile) {
			formData.append("video", videoFile);
		}

		const res = await bavkFetch("/api/gemini/transform", {
			method: "POST",
			body: formData,
			signal: controller.signal,
		});

		const result = await res.json();

		if (!res.ok || !result.success) {
			throw new Error(result.error || `Transformation failed with status ${res.status}`);
		}

		applyBackendToolResult({
			toolName: isCaption
				? "caption"
				: isMusic
					? "create_music"
					: isRemoveAudio
						? "remove_audio"
						: isFaceswap
							? "face_swap"
							: undefined,
			result,
			promptText: userMessage.text,
			update,
			preserveStreamedText: false,
		});
		const videoTarget = extractRenderedVideoImportTarget(
			isCaption
				? "caption"
				: isMusic
					? "create_music"
					: isRemoveAudio
						? "remove_audio"
						: isFaceswap
							? "face_swap"
							: undefined,
			result,
		);
		if (videoTarget) {
			try {
				const editor = EditorCore.getInstance();
				if (editor.project.getActiveOrNull() && editor.scenes.getActiveSceneOrNull()) {
					const inserted = await insertRenderedVideoLayer(editor, videoTarget.videoUrl, {
						audioUrl: videoTarget.audioUrl,
						fallbackUrls: videoTarget.fallbackUrls,
						audioFallbackUrls: videoTarget.audioFallbackUrls,
						durationSeconds: videoTarget.durationSeconds,
						name: videoTarget.name,
						storageKey: videoTarget.storageKey,
						preferMainTrack: true,
					});
					markTransformAddedToTimeline(update, inserted);
				}
			} catch (importErr) {
				toast.error(
					importErr instanceof Error
						? importErr.message
						: "Could not add the rendered video to Studio.",
				);
			}
		}
	} catch (error: any) {
		update((message) =>
			controller.signal.aborted
				? { ...message, status: "stopped" }
				: {
					...message,
					status: "error",
					error: getErrorMessage({
						error,
						fallback: "Failed to process transformation with Hono backend.",
					}),
				},
		);
	} finally {
		endGeneration({ controller });
	}
}

/** Sends the draft as the next turn of the conversation. */
export async function sendDraft({ styles = [] }: { styles?: StyleMention[] } = {}) {
	let activeProjectId: string | null = null;
	try {
		activeProjectId =
			EditorCore.getInstance().project.getActiveOrNull()?.metadata.id ?? null;
	} catch {
		activeProjectId = null;
	}
	if (hasActiveVideoUpload(activeProjectId)) {
		toast.info("Wait for the video upload to finish before running AI edits.");
		return;
	}
	const state = getState();
	if (!isDraftSendable(state)) return;
	const draftPrompt = state.draftText.trim();
	// Learning runs inside the composer. It must never start a timeline edit.
	if (hasLearnStyleMention(draftPrompt)) return;
	const selected = mentionedStyles(draftPrompt, styles);
	if (selected.length + Number(Boolean(state.draftStyle)) > 1) {
		toast.error("Choose one style per edit.");
		return;
	}
	const style = selected.length ? { skillId: selected[0].skillId } : state.draftStyle;
	const hasPluginMention = Boolean(style) || /(?:^|\s)@[\w-]/.test(draftPrompt);
	const wantsTimelinePlugin = isTimelinePluginPrompt(draftPrompt);
	const editorForSkill = EditorCore.getInstance();
	const wantsStudioLayers = Boolean(getActiveStudioSkill(editorForSkill.project.getActiveOrNull()?.settings)) ||
		/\b(?:editable layers|animation layers?|transparent overlays?|paris|eiffel tower|(?:brush|hand-drawn) underline)\b/i.test(draftPrompt);
	let hasExistingCaptions = false;
	try {
		const scene = EditorCore.getInstance().scenes.getActiveSceneOrNull();
		hasExistingCaptions =
			(scene?.captions?.transcript?.words?.length ?? 0) > 0 ||
			Boolean(
				scene?.tracks.overlay.some(
					(t) =>
						isCaptionOrSubtitleTrack(t, scene?.captions?.trackId) &&
						t.elements.length > 0,
				),
			);
	} catch {
		hasExistingCaptions = false;
	}

	if (state.editTarget) {
		const isToolOrCaptionStyleOnVideo =
			wantsTimelinePlugin ||
			wantsStudioLayers ||
			(isCaptionStylePrompt(draftPrompt) && hasExistingCaptions) ||
			isEffectEditPrompt(draftPrompt) ||
			(state.editTarget.elementType === "video" &&
				(isCaptionPrompt(draftPrompt) ||
					isMusicPrompt(draftPrompt) ||
					isSoundEffectPrompt(draftPrompt) ||
					isRemoveAudioPrompt(draftPrompt) ||
					isFaceswapPrompt(draftPrompt)));
		if (!hasPluginMention && !isToolOrCaptionStyleOnVideo && !state.draftAttachments.length) {
			await sendEdit();
			return;
		}
	}

	const userMessage: GeminiUserMessage = {
		id: generateUUID(),
		role: "user",
		text: draftPrompt,
		attachments: state.draftAttachments,
		...(style ? { style } : {}),
	};
	const modelMessage = createModelMessage();

	state.clearDraft();
	state.setEditTarget(null);
	state.addMessages([userMessage, modelMessage]);

	if (!style && userMessage.attachments.length === 0) {
		const previewOpenMatch =
			/^\s*(?:show|open|play|watch|toggle)\s+(?:the\s+|me\s+(?:the\s+)?)?(?:live\s+)?(?:video\s+)?preview(?:\s+(?:panel|drawer|window|pane|please))?\s*[.!?]*$/i.test(
				userMessage.text,
			);
		const previewCloseMatch =
			/^\s*(?:hide|close)\s+(?:the\s+)?(?:live\s+)?(?:video\s+)?preview(?:\s+(?:panel|drawer|window|pane|please))?\s*[.!?]*$/i.test(
				userMessage.text,
			);
		const openStudioMatch =
			/^\s*(?:open|switch\s+to|go\s+to|enter)\s+(?:in\s+|the\s+|full\s+)?studio(?:\s+(?:editor|mode|timeline|please))?\s*[.!?]*$/i.test(
				userMessage.text,
			);

		if (previewOpenMatch) {
			const workspace = useWorkspaceStore.getState();
			if (workspace.workspaceMode === "chat") {
				workspace.openChatPreview();
			}
			const autoplay = /\b(?:play|watch)\b/i.test(userMessage.text);
			if (autoplay) {
				try {
					EditorCore.getInstance().playback.play();
				} catch {}
			}
			state.updateModelMessage({
				id: modelMessage.id,
				update: (m) => ({
					...m,
					status: "done",
					text: `### Live Video Preview\n\n- Opened the video-only preview beside chat${autoplay ? " and started playback" : ""}. Use **Open in Studio** anytime when you want the full timeline and inspector panels.`,
				}),
			});
			return;
		}

		if (previewCloseMatch) {
			useWorkspaceStore.getState().setChatPreviewOpen(false);
			state.updateModelMessage({
				id: modelMessage.id,
				update: (m) => ({
					...m,
					status: "done",
					text: `### Preview Closed\n\n- Returned to full-page **Agent Chat** mode.`,
				}),
			});
			return;
		}

		if (openStudioMatch) {
			useWorkspaceStore.getState().openStudio();
			state.updateModelMessage({
				id: modelMessage.id,
				update: (m) => ({
					...m,
					status: "done",
					text: `### Opened Studio Editor\n\n- Switched to the full timeline workspace with tracks, assets, and properties synced to this conversation.`,
				}),
			});
			return;
		}
	}

	const wantsAgentEffectTools =
		hasPluginMention ||
		wantsTimelinePlugin ||
		wantsStudioLayers ||
		userMessage.attachments.length > 0 ||
		isSoundEffectPrompt(userMessage.text) ||
		/\b(watch|analy[sz]e|detect|find|suggest|recommend|best|beat\s*drop|scene|wherever|anywhere|if\s+needed|ai\s+decide|caption|subtitle|transcribe|music)\b/i.test(
			userMessage.text,
		);

	if (isEffectEditPrompt(userMessage.text) && !wantsAgentEffectTools) {
		try {
			const editor = EditorCore.getInstance();
			const { summary, applied } = await runEffectAiEditTurn({
				editor,
				prompt: userMessage.text,
			});
			if (applied.length > 0) {
				state.updateModelMessage({
					id: modelMessage.id,
					update: (m) => ({
						...m,
						status: "done",
						text: `### Effects Updated\n\n${applied.map((a) => `- ${a}`).join("\n")}\n\n> ${summary} *(Use Undo / Ctrl+Z to revert)*`,
					}),
				});
				return;
			}
		} catch (err) {
			console.warn("Direct effect turn fell back to agent chat:", err);
		}
	}

	if (!hasPluginMention && !wantsTimelinePlugin && !wantsStudioLayers && isCaptionStylePrompt(userMessage.text) && hasExistingCaptions && !isSoundEffectPrompt(userMessage.text)) {
		try {
			const editor = EditorCore.getInstance();
			const { summary, applied } = await runCaptionAiEditTurn({
				editor,
				prompt: userMessage.text,
			});
			if (applied.length > 0) {
				state.updateModelMessage({
					id: modelMessage.id,
					update: (m) => ({
						...m,
						status: "done",
						text: `### Captions Updated\n\n${applied.map((a) => `- ${a}`).join("\n")}\n\n> ${summary} *(Use Undo / Ctrl+Z to revert)*`,
					}),
				});
				return;
			}
		} catch (err) {
			console.warn("Direct caption style turn fell back to agent chat:", err);
		}
	}

	await runTurn({ userMessage, modelMessageId: modelMessage.id, picked: state.editTarget });
}

/** Runs the last turn again after it failed or was stopped. */
export async function retryLastTurn() {
	const state = getState();
	const failed = state.messages.at(-1);
	const userMessage = state.messages.at(-2);
	if (
		state.isGenerating ||
		failed?.role !== "model" ||
		(failed.status !== "error" && failed.status !== "stopped") ||
		userMessage?.role !== "user"
	) {
		return;
	}

	if (userMessage.editTarget) {
		await retryEditTurn({ userMessage, failedMessageId: failed.id });
		return;
	}

	const modelMessage = createModelMessage();
	state.removeMessages([failed.id]);
	state.addMessages([modelMessage]);
	await runTurn({ userMessage, modelMessageId: modelMessage.id });
}

async function runTurn({
	userMessage,
	modelMessageId,
	picked,
}: {
	userMessage: GeminiUserMessage;
	modelMessageId: string;
	picked?: ElementRef | null;
}) {
	const state = getState();
	const controller = beginGeneration();
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const projectSkill = userMessage.style ? undefined : getActiveStudioSkill(project?.settings);
	const timeline = captureEditTimeline(editor, picked);
	const { attachments, historyTurns } = buildChatTurnContext(
		state.messages,
		userMessage,
		Boolean(picked) || isTimelinePluginPrompt(userMessage.text),
	);
	const jobId = `edit-job-${Date.now()}-${generateUUID().slice(0, 8)}`;

	setActiveServerEditJobId(jobId);

	const update = (change: (message: GeminiModelMessage) => GeminiModelMessage) =>
		getState().updateModelMessage({ id: modelMessageId, update: change });

	update((message) => ({
		...message,
		editJobId: jobId,
		status: "streaming",
		liveProgress: {
			step: "Reading your request",
			current: 4,
			total: 100,
		},
	}));

	// Sent uploads are part of the stored conversation, so never delete them.
	for (const attachment of userMessage.attachments) {
		const upload = getState().uploads[attachment.sourceKey];
		if (upload) {
			getState().setUpload({
				sourceKey: attachment.sourceKey,
				upload: { ...upload, sent: true },
			});
		}
	}

	try {
		controller.signal.throwIfAborted();
		if (state.projectId !== getState().projectId ||
			(state.projectId && project && project.metadata.id !== state.projectId)) {
			throw new Error("The active project changed. Reopen the original chat to continue.");
		}
		// A named upload is already on the server. Never replace it with the
		// first video on the timeline, or upload the same source a second time.
		const { projectId, videoFilename } = attachments.length
			? { projectId: project?.metadata.id, videoFilename: undefined }
			: await resolveActiveVideoFilename({ userMessage, signal: controller.signal });
		const resolvedProjectId =
			projectId || project?.metadata.id || state.projectId || "default";
		const startedAt = Date.now();
		// Tool cards may supply temporary text. Append only server deltas to
		// the server prefix so the final reply never inherits that fallback.
		let reply = "";

		const body = {
			jobId,
			userMessageId: userMessage.id,
			modelMessageId,
			text: userMessage.text,
			attachments,
			previousInteractionId: state.previousInteractionId ?? undefined,
			historyTurns,
			thinkingLevel: state.thinkingLevel,
			model: state.model,
			videoFilename,
			projectId: resolvedProjectId,
			timeline,
			projectSkill,
			userSkill: userMessage.style,
			usePersonalStyle: Boolean(userMessage.style),
		};
		// Starting again with the same job ID re-attaches to that job. Each
		// connection begins with the server's complete prefix.
		const streamJob = () => {
			const syncLiveEdit = createLiveEditJobSync();
			liveStreamingJobIds.add(jobId);
			return startAndStreamBackgroundEditJob({
				body,
				signal: controller.signal,
				onEvent: (event) => {
					if (controller.signal.aborted) return;
					syncLiveEdit(event);
					switch (event.type) {
						case "job_started":
						case "snapshot":
							reply = event.job.text ?? "";
							break;
						case "interaction":
							getState().finishTurn({ interactionId: event.id, usage: null });
							break;
						case "thought":
							update((message) => ({
								...message,
								status: "streaming",
								thoughts: message.thoughts + event.text,
							}));
							break;
						case "text":
							reply += event.text;
							update((message) => ({
								...message,
								status: "streaming",
								text: reply,
								thoughtSeconds:
									message.thoughtSeconds ??
									(message.thoughts.trim()
										? Math.max(1, Math.round((Date.now() - startedAt) / 1000))
										: undefined),
							}));
							break;
						case "processing":
							update((message) => ({
								...message,
								status: "streaming",
								processingSteps: message.processingSteps + 1,
								thoughtSeconds: message.thoughtSeconds ?? (message.thoughts.trim()
									? Math.max(1, Math.round((Date.now() - startedAt) / 1000))
									: undefined),
							}));
							break;
						case "error":
							liveStreamingJobIds.delete(jobId);
							if (!event.job) {
								update((message) => ({
									...message,
									status: "error",
									liveProgress: undefined,
									error: toHumanEditJobError(
										event.message,
										"Editing paused due to a temporary issue. Please retry.",
									),
								}));
							}
							break;
					}
				},
			}).finally(() => liveStreamingJobIds.delete(jobId));
		};

		let streamResult = await streamJob();
		// The server keeps editing when the connection drops, so re-attach until
		// the job ends. Convex snapshots keep the turn current in between.
		for (let attempt = 0; !streamResult.streamedToTerminal && !controller.signal.aborted;) {
			await waitUnlessAborted(Math.min(8_000, 500 * 2 ** attempt++), controller.signal);
			if (controller.signal.aborted || isTurnSettled(modelMessageId)) break;
			const connectedAt = Date.now();
			try {
				streamResult = await streamJob();
				// Back off while the server keeps closing at once, for example
				// during a restart. A connection that stayed open starts over.
				if (Date.now() - connectedAt > 10_000) attempt = 0;
			} catch (error) {
				if (controller.signal.aborted || !isTransientClientError(error)) throw error;
			}
		}
	} catch (error) {
		if (!controller.signal.aborted) {
			update((message) => ({
				...message,
				status: "error",
				liveProgress: undefined,
				error: getErrorMessage({
					error,
					fallback: "Gemini edit could not start on server right now.",
				}),
			}));
		}
	} finally {
		liveStreamingJobIds.delete(jobId);
		endGeneration({ controller });
	}
}

function waitUnlessAborted(ms: number, signal: AbortSignal) {
	return new Promise<void>((resolve) => {
		const timer = setTimeout(done, ms);
		signal.addEventListener("abort", done, { once: true });
		function done() {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		}
	});
}

// Convex snapshots can settle the turn while the live stream reconnects.
function isTurnSettled(modelMessageId: string) {
	const message = getState().messages.find((m) => m.id === modelMessageId);
	return message?.role !== "model" || (message.status !== "pending" && message.status !== "streaming");
}

export { stopGenerating };

async function clearProjectChatInConvex({
	projectId,
	clearedAt,
}: {
	projectId: string;
	clearedAt: number;
}) {
	if (typeof window === "undefined" || !projectId) return;
	try {
		const convexClient = await syncConvexHttpAuth();
		const res = await convexClient.mutation(api.projectChats.clearForProject, {
			projectId,
			clearedAt,
		});
		if (res && typeof res.clearedAt === "number") {
			getState().setClearedAt({ projectId, clearedAt: res.clearedAt });
		}
	} catch {
		// Offline or unauthenticated; local clearedAt already protects state
	}
}

/**
 * Clears the active project's conversation view without cancelling active background server jobs.
 * Only explicit user Stop cancels a running server edit job.
 */
export function startNewChat({ projectId }: { projectId: string | null }) {
	const clearedAt = Date.now();
	failedAsyncToolImports.clear();
	detachGenerationWatcher();
	stopPicking();
	for (const attachment of getState().draftAttachments) {
		removeAttachment({ id: attachment.id });
	}
	forgetEdits();
	getState().resetConversation({ projectId, clearedAt });
	if (projectId) {
		void clearProjectChatInConvex({ projectId, clearedAt });
	}
}

/**
 * Switches local chat view when opening another project (preserving per-project history
 * and never cancelling active server background jobs).
 */
export function syncChatProject({ projectId }: { projectId: string }) {
	if (!projectId) return;
	failedAsyncToolImports.clear();
	const state = getState();
	if (state.projectId === projectId) {
		state.switchProjectConversation({ projectId });
		return;
	}
	detachGenerationWatcher();
	stopPicking();
	for (const attachment of state.draftAttachments) {
		removeAttachment({ id: attachment.id });
	}
	attachedFileObjects.clear();
	forgetEdits();
	state.switchProjectConversation({ projectId });
}
