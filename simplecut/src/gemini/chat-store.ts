import { create } from "zustand";
import { persist } from "zustand/middleware";
import { restoreActivity, type TurnActivity } from "./turn-activity";
import {
	DEFAULT_GEMINI_MODEL,
	DEFAULT_GEMINI_ROUTE_MODE,
	DEFAULT_GEMINI_SIDEBAR_WIDTH,
	GEMINI_DEFAULT_THINKING_LEVEL,
	GEMINI_MODELS,
	GEMINI_ROUTE_MODES,
	GEMINI_THINKING_LEVELS,
	getDefaultSidebarWidth,
	type GeminiModelId,
	type GeminiRouteMode,
	type GeminiThinkingLevel,
} from "./constants";
import type { GeminiMediaKind, GeminiMediaMimeType } from "./media";
import type { GeminiUsage, GeminiUserSkillPayload, OneTimeStyle } from "./protocol";
import type {
	GeminiEditProgress,
	GeminiEditTarget,
	GeminiEditTargetSummary,
} from "./edit/types";
import type { OpenverseSoundEffect } from "@/sound-effects/types";

export interface GeminiTransformResult {
	backend: "hono" | "colab" | "veo" | "gemini";
	mode: "hono_direct" | "narrated_animation" | "video_effects" | "colab_faceswap" | "veo_generate" | "caption" | "create_music" | "remove_audio" | "sound_effects";
	decision?: "veo" | "hono_direct" | "colab_faceswap" | "caption" | "create_music" | "remove_audio" | "sound_effects";
	reasoning?: string;
	pyStarted: boolean;
	colabStarted: boolean;
	veoStarted?: boolean;
	model?: string;
	message: string;
	prompt: string;
	videoUrl?: string;
	audioUrl?: string;
	downloadUrl?: string;
	jobId?: string;
	status?: string;
	pipeline?: string;
	maskedVideoUrl?: string;
	maskedVideoDownloadUrl?: string;
	logs?: string[];
	details?: Record<string, unknown>;
	compositeMode?: string;
	colormap?: string;
	genre?: string;
	mood?: string;
	tempo?: number;
	durationSeconds?: number;
	segmentsProcessed?: number;
	audioRemoved?: boolean;
	captions?: Array<{
		id: string;
		text: string;
		startTime: number;
		duration: number;
		endTime?: number;
	}>;
	fullText?: string;
	language?: string;
	query?: string;
	startSeconds?: number;
	soundEffects?: OpenverseSoundEffect[];
	gainDb?: number;
}

export type GeminiAttachmentStatus =
	| "uploading"
	| "processing"
	| "ready"
	| "error";

export interface GeminiAttachment {
	id: string;
	/** Identifies the source file, so a finished upload can be reused. */
	sourceKey: string;
	name: string;
	kind: GeminiMediaKind;
	mimeType: GeminiMediaMimeType;
	sizeBytes: number;
	durationSeconds?: number;
	status: GeminiAttachmentStatus;
	/** Browser-to-server upload progress, from 0 to 1. */
	progress: number;
	error?: string;
	/** Files API name once uploaded, such as `files/abc-123`. */
	fileName?: string;
}

export interface GeminiUserMessage {
	id: string;
	role: "user";
	text: string;
	attachments: GeminiAttachment[];
	/** Retry the same request without inheriting a different style on the next turn. */
	style?: GeminiUserSkillPayload;
	/** Set when the message asked Gemini to edit a picked element. */
	editTarget?: GeminiEditTargetSummary;
}

export type GeminiModelMessageStatus =
	| "pending"
	| "streaming"
	| "done"
	| "stopped"
	| "error";

export interface GeminiProgressState {
	step: string;
	detail?: string;
	current?: number;
	total?: number;
	updates?: string[];
}

export interface GeminiModelMessage {
	id: string;
	role: "model";
	editJobId?: string;
	text: string;
	/** Thought summaries streamed while the model thinks. */
	thoughts: string;
	/** Seconds the model thought before the reply started. */
	thoughtSeconds?: number;
	/** Video segments loaded by agentic video understanding. */
	processingSteps: number;
	/** Older conversations saved only the labels of successful tools. */
	toolLabels?: string[];
	activity?: TurnActivity;
	status: GeminiModelMessageStatus;
	error?: string;
	/** Shown under a finished reply, such as hitting the output limit. */
	notice?: string;
	usage?: GeminiUsage;
	/** Live granular progress shown on the frontend while edits or generations run. */
	liveProgress?: GeminiProgressState;
	/** Set when this reply is an edit of a picked element. */
	edit?: GeminiEditProgress;
	/** Set when this reply is a video transformation or faceswap from Hono / Colab. */
	transform?: GeminiTransformResult;
}

export type GeminiChatMessage = GeminiUserMessage | GeminiModelMessage;

export interface PersistedProjectConversation {
	messages: GeminiChatMessage[];
	previousInteractionId: string | null;
	usage: GeminiUsage | null;
	clearedAt: number;
	updatedAt: number;
}

const MAX_PERSISTED_MESSAGES_PER_PROJECT = 80;
const MAX_PERSISTED_PROJECTS_IN_LOCAL_STORAGE = 25;
const MAX_SERIALIZED_CHAT_CHARS = 350_000;

function stripOversizedDataUrls(value: unknown, maxStringLength = 4_000): unknown {
	if (typeof value === "string") {
		if (value.startsWith("data:") && value.length > maxStringLength) {
			return undefined;
		}
		return value;
	}
	if (Array.isArray(value)) {
		return value.map((item) => stripOversizedDataUrls(item, maxStringLength));
	}
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
			const cleaned = stripOversizedDataUrls(v, maxStringLength);
			if (cleaned !== undefined) {
				out[k] = cleaned;
			}
		}
		return out;
	}
	return value;
}

function sanitizeMessageForPersistence(
	message: GeminiChatMessage,
): GeminiChatMessage {
	if (message.role === "user") {
		return {
			id: message.id,
			role: "user",
			text: message.text,
			...(message.style ? { style: message.style } : {}),
			attachments: (message.attachments ?? []).map((att) => ({
				id: att.id,
				sourceKey: att.sourceKey,
				name: att.name,
				kind: att.kind,
				mimeType: att.mimeType,
				sizeBytes: att.sizeBytes,
				...(att.durationSeconds !== undefined
					? { durationSeconds: att.durationSeconds }
					: {}),
				status: att.status === "uploading" ? "ready" : att.status,
				progress: att.status === "uploading" ? 1 : att.progress,
				...(att.error ? { error: att.error } : {}),
				...(att.fileName ? { fileName: att.fileName } : {}),
			})),
			...(message.editTarget ? { editTarget: message.editTarget } : {}),
		};
	}

	return {
		id: message.id,
		role: "model",
		...(message.editJobId ? { editJobId: message.editJobId } : {}),
		text: message.text,
		thoughts: message.thoughts,
		...(message.thoughtSeconds !== undefined
			? { thoughtSeconds: message.thoughtSeconds }
			: {}),
		processingSteps: message.processingSteps,
		...(message.activity ? { activity: message.activity } : {}),
		...(message.toolLabels?.length ? { toolLabels: message.toolLabels } : {}),
		status: message.status,
		...(message.error ? { error: message.error } : {}),
		...(message.notice ? { notice: message.notice } : {}),
		...(message.usage ? { usage: message.usage } : {}),
		...(message.liveProgress ? { liveProgress: message.liveProgress } : {}),
		...(message.edit ? { edit: message.edit } : {}),
		...(message.transform ? { transform: message.transform } : {}),
	};
}

export function serializeMessagesForPersistence(
	messages: GeminiChatMessage[],
): GeminiChatMessage[] {
	const sanitized = messages
		.slice(-MAX_PERSISTED_MESSAGES_PER_PROJECT)
		.map(sanitizeMessageForPersistence);

	try {
		const raw = JSON.stringify(sanitized);
		if (raw.length <= MAX_SERIALIZED_CHAT_CHARS) {
			return sanitized;
		}
	} catch {
		return [];
	}

	const stripped = sanitized.map(
		(msg) => stripOversizedDataUrls(msg) as GeminiChatMessage,
	);
	let trimmed = stripped;
	while (trimmed.length > 1) {
		try {
			if (JSON.stringify(trimmed).length <= MAX_SERIALIZED_CHAT_CHARS) {
				break;
			}
		} catch {
			break;
		}
		trimmed = trimmed.slice(1);
	}
	return trimmed;
}

export function normalizeHydratedMessages(
	messages: unknown,
): GeminiChatMessage[] {
	if (!Array.isArray(messages)) return [];
	const normalized: GeminiChatMessage[] = [];
	for (const item of messages) {
		if (!item || typeof item !== "object") continue;
		const candidate = item as Partial<GeminiChatMessage>;
		if (typeof candidate.id !== "string" || !candidate.id) continue;
		if (candidate.role === "user") {
			normalized.push({
				id: candidate.id,
				role: "user",
				text: typeof candidate.text === "string" ? candidate.text : "",
				...(candidate.style ? { style: candidate.style } : {}),
				attachments: Array.isArray(candidate.attachments)
					? candidate.attachments
					: [],
				...(candidate.editTarget ? { editTarget: candidate.editTarget } : {}),
			});
		} else if (candidate.role === "model") {
			const status = candidate.status ?? "done";
			const isInterruptedLocalTurn =
				(status === "pending" || status === "streaming") &&
				!candidate.editJobId;
			normalized.push({
				id: candidate.id,
				role: "model",
				...(typeof candidate.editJobId === "string"
					? { editJobId: candidate.editJobId }
					: {}),
				text: typeof candidate.text === "string" ? candidate.text : "",
				thoughts: typeof candidate.thoughts === "string" ? candidate.thoughts : "",
				...(candidate.activity ? { activity: restoreActivity(candidate.activity) } : {}),
				...(Array.isArray(candidate.toolLabels)
					? { toolLabels: candidate.toolLabels.filter((name) => typeof name === "string") }
					: {}),
				...(typeof candidate.thoughtSeconds === "number"
					? { thoughtSeconds: candidate.thoughtSeconds }
					: {}),
				processingSteps:
					typeof candidate.processingSteps === "number"
						? candidate.processingSteps
						: 0,
				status: isInterruptedLocalTurn ? "error" : status,
				...(isInterruptedLocalTurn
					? {
							error:
								typeof candidate.error === "string" && candidate.error
									? candidate.error
									: "Interrupted when the page reloaded.",
						}
					: typeof candidate.error === "string"
						? { error: candidate.error }
						: {}),
				...(typeof candidate.notice === "string"
					? { notice: candidate.notice }
					: {}),
				...(candidate.usage ? { usage: candidate.usage } : {}),
				...(!isInterruptedLocalTurn && candidate.liveProgress
					? { liveProgress: candidate.liveProgress }
					: {}),
				...(candidate.edit ? { edit: candidate.edit } : {}),
				...(candidate.transform ? { transform: candidate.transform } : {}),
			});
		}
	}
	return normalized;
}

function isTerminalModelStatus(status: GeminiModelMessageStatus): boolean {
	return status === "done" || status === "stopped" || status === "error";
}

export interface CompactHistoryTurn {
	role: "user" | "model";
	text: string;
}

const MAX_COMPACT_HISTORY_TURNS = 20;
const MAX_COMPACT_TURN_CHARS = 4_000;

export function buildCompactHistoryTurns(
	messages: GeminiChatMessage[],
	maxTurns = MAX_COMPACT_HISTORY_TURNS,
): CompactHistoryTurn[] {
	const turns: CompactHistoryTurn[] = [];
	for (const msg of messages) {
		if (msg.role === "user") {
			const parts: string[] = [];
			if (msg.text.trim()) parts.push(msg.text.trim());
			if (msg.editTarget) {
				parts.push(
					`[Picked element: ${msg.editTarget.label} (${msg.editTarget.areaLabel})]`,
				);
			}
			if (msg.attachments && msg.attachments.length > 0) {
				const attLabels = msg.attachments
					.map((att) =>
						att.fileName ? `${att.name} (${att.fileName})` : att.name,
					)
					.join(", ");
				parts.push(`[Attached media: ${attLabels}]`);
			}
			const combined = parts.join("\n").trim();
			if (combined) {
				turns.push({
					role: "user",
					text: combined.slice(0, MAX_COMPACT_TURN_CHARS),
				});
			}
			continue;
		}

		if (msg.status === "pending" || msg.status === "streaming") {
			continue;
		}
		let modelText = msg.text.trim();
		if (!modelText && msg.transform?.message) {
			modelText = `[Transform: ${msg.transform.message}]`;
		} else if (!modelText && msg.edit?.outcome) {
			if (msg.edit.outcome.kind === "media") {
				modelText = `[Edited ${msg.edit.outcome.mediaKind}: ${msg.edit.outcome.assetName}]`;
			} else if (msg.edit.outcome.kind === "properties") {
				const summary = msg.edit.outcome.changes
					.map((c) => `${c.label}: ${c.value}`)
					.join(", ");
				modelText = `[Updated properties: ${summary}]`;
			}
		} else if (!modelText && msg.notice) {
			modelText = msg.notice.trim();
		} else if (!modelText && msg.status === "error" && msg.error) {
			modelText = `[Error: ${msg.error}]`;
		} else if (!modelText && msg.status === "stopped") {
			modelText = "[Stopped by user]";
		}
		if (modelText) {
			turns.push({
				role: "model",
				text: modelText.slice(0, MAX_COMPACT_TURN_CHARS),
			});
		}
	}
	return turns.slice(-maxTurns);
}

export function mergeConversationMessages({
	local,
	remote,
	preferRemote,
}: {
	local: GeminiChatMessage[];
	remote: GeminiChatMessage[];
	preferRemote: boolean;
}): GeminiChatMessage[] {
	if (local.length === 0) return remote;
	if (remote.length === 0) return local;

	const primary = preferRemote ? remote : local;
	const secondary = preferRemote ? local : remote;
	const secondaryById = new Map(secondary.map((msg) => [msg.id, msg]));
	const seenIds = new Set<string>();
	const merged: GeminiChatMessage[] = [];

	for (const item of primary) {
		seenIds.add(item.id);
		const other = secondaryById.get(item.id);
		if (!other) {
			merged.push(item);
			continue;
		}
		if (item.role === "user" && other.role === "user") {
			merged.push({
				...item,
				...(item.style || other.style ? { style: item.style ?? other.style } : {}),
				attachments:
					item.attachments.length > 0 ? item.attachments : other.attachments,
				...(item.editTarget
					? { editTarget: item.editTarget }
					: other.editTarget
						? { editTarget: other.editTarget }
						: {}),
			});
			continue;
		}
		if (item.role !== "model" || other.role !== "model") {
			merged.push(item);
			continue;
		}
		if (!isTerminalModelStatus(item.status) && isTerminalModelStatus(other.status)) {
			merged.push(other);
			continue;
		}
		merged.push(item);
	}

	for (const item of secondary) {
		if (!seenIds.has(item.id)) {
			seenIds.add(item.id);
			merged.push(item);
		}
	}

	return merged.slice(-MAX_PERSISTED_MESSAGES_PER_PROJECT);
}

function buildConversationSnapshot(args: {
	messages: GeminiChatMessage[];
	previousInteractionId: string | null;
	usage: GeminiUsage | null;
	clearedAt: number;
	updatedAt: number;
}): PersistedProjectConversation {
	return {
		messages: serializeMessagesForPersistence(args.messages),
		previousInteractionId: args.previousInteractionId,
		usage: args.usage,
		clearedAt: args.clearedAt,
		updatedAt: args.updatedAt,
	};
}

function pruneConversationsByProject(
	map: Record<string, PersistedProjectConversation>,
): Record<string, PersistedProjectConversation> {
	const entries = Object.entries(map);
	if (entries.length <= MAX_PERSISTED_PROJECTS_IN_LOCAL_STORAGE) {
		return map;
	}
	entries.sort(([, a], [, b]) => b.updatedAt - a.updatedAt);
	return Object.fromEntries(entries.slice(0, MAX_PERSISTED_PROJECTS_IN_LOCAL_STORAGE));
}

function withActiveProjectSnapshot(
	state: GeminiChatState,
	overrides: Partial<{
		messages: GeminiChatMessage[];
		previousInteractionId: string | null;
		usage: GeminiUsage | null;
		clearedAt: number;
		chatUpdatedAt: number;
	}>,
): Partial<GeminiChatState> {
	const messages = overrides.messages ?? state.messages;
	const previousInteractionId =
		overrides.previousInteractionId !== undefined
			? overrides.previousInteractionId
			: state.previousInteractionId;
	const usage = overrides.usage !== undefined ? overrides.usage : state.usage;
	const clearedAt = overrides.clearedAt ?? state.clearedAt;
	const chatUpdatedAt = overrides.chatUpdatedAt ?? Date.now();

	if (!state.projectId) {
		return {
			messages,
			previousInteractionId,
			usage,
			clearedAt,
			chatUpdatedAt,
		};
	}

	return {
		messages,
		previousInteractionId,
		usage,
		clearedAt,
		chatUpdatedAt,
		conversationsByProject: pruneConversationsByProject({
			...state.conversationsByProject,
			[state.projectId]: buildConversationSnapshot({
				messages,
				previousInteractionId,
				usage,
				clearedAt,
				updatedAt: chatUpdatedAt,
			}),
		}),
	};
}

/** A finished upload, kept so the same clip isn't uploaded twice. */
export interface GeminiUploadedFile {
	fileName: string;
	/** Files API uploads are deleted after 48 hours. */
	expiresAt?: number;
	/** Part of the server-side conversation, so it must not be deleted. */
	sent: boolean;
}

interface GeminiChatState {
	isOpen: boolean;
	model: GeminiModelId;
	thinkingLevel: GeminiThinkingLevel;
	routeMode: GeminiRouteMode;
	/** The project the conversation belongs to. */
	projectId: string | null;
	draftText: string;
	draftAttachments: GeminiAttachment[];
	draftStyle: OneTimeStyle | null;
	messages: GeminiChatMessage[];
	/** The last finished turn. The next turn continues from it. */
	previousInteractionId: string | null;
	/** Token usage of the last finished turn, which covers the whole history. */
	usage: GeminiUsage | null;
	isGenerating: boolean;
	activeEditJobId: string | null;
	uploads: Record<string, GeminiUploadedFile>;
	/** Pick mode: the next click on the preview picks what to edit. */
	isPicking: boolean;
	/** Cursor Agent Mode: clicking "A" toggles agent cursor and sends selection to AI. */
	cursorAgentMode: boolean;
	/** A picked area is being captured from the preview. */
	isCapturingTarget: boolean;
	/** The element the next message will edit. */
	editTarget: GeminiEditTarget | null;
	/** Timestamp of the last explicit "New chat" clear for this project. */
	clearedAt: number;
	/** Timestamp of the last conversation update for this project. */
	chatUpdatedAt: number;
	/** Cached conversations keyed by projectId for instant local reload/switch. */
	conversationsByProject: Record<string, PersistedProjectConversation>;
	/** Resizable sidebar width in pixels (clamped to max 40% of window width). */
	sidebarWidth: number;
	/** True while user is actively dragging the sidebar resize handle. */
	isSidebarResizing: boolean;
	setOpen: (isOpen: boolean) => void;
	setModel: (model: GeminiModelId) => void;
	setThinkingLevel: (thinkingLevel: GeminiThinkingLevel) => void;
	setRouteMode: (routeMode: GeminiRouteMode) => void;
	setDraftText: (draftText: string) => void;
	setDraftStyle: (style: OneTimeStyle | null) => void;
	setPicking: (isPicking: boolean) => void;
	setCursorAgentMode: (cursorAgentMode: boolean) => void;
	setCapturingTarget: (isCapturingTarget: boolean) => void;
	setEditTarget: (editTarget: GeminiEditTarget | null) => void;
	setSidebarWidth: (sidebarWidth: number) => void;
	setSidebarResizing: (isSidebarResizing: boolean) => void;
	resetSidebarWidth: () => void;
	addDraftAttachment: (attachment: GeminiAttachment) => void;
	updateDraftAttachment: (args: {
		id: string;
		patch: Partial<GeminiAttachment>;
	}) => void;
	removeDraftAttachment: (id: string) => void;
	setUpload: (args: { sourceKey: string; upload: GeminiUploadedFile }) => void;
	removeUpload: (sourceKey: string) => void;
	clearDraft: () => void;
	addMessages: (messages: GeminiChatMessage[]) => void;
	updateModelMessage: (args: {
		id: string;
		update: (message: GeminiModelMessage) => GeminiModelMessage;
	}) => void;
	removeMessages: (ids: string[]) => void;
	finishTurn: (args: {
		interactionId: string | null;
		usage: GeminiUsage | null;
	}) => void;
	setGenerating: (isGenerating: boolean) => void;
	setActiveEditJobId: (activeEditJobId: string | null) => void;
	switchProjectConversation: (args: { projectId: string }) => void;
	hydrateProjectConversation: (args: {
		projectId: string;
		messages: GeminiChatMessage[];
		previousInteractionId: string | null;
		usage: GeminiUsage | null;
		clearedAt: number;
		updatedAt: number;
	}) => void;
	setClearedAt: (args: { projectId: string; clearedAt: number }) => void;
	resetConversation: (args: {
		projectId: string | null;
		clearedAt?: number;
	}) => void;
}

export const useGeminiChatStore = create<GeminiChatState>()(
	persist(
		(set) => ({
			isOpen: false,
			model: DEFAULT_GEMINI_MODEL,
			thinkingLevel: GEMINI_DEFAULT_THINKING_LEVEL,
			routeMode: DEFAULT_GEMINI_ROUTE_MODE,
			projectId: null,
			draftText: "",
			draftAttachments: [],
			draftStyle: null,
			messages: [],
			previousInteractionId: null,
			usage: null,
			clearedAt: 0,
			chatUpdatedAt: 0,
			conversationsByProject: {},
			isGenerating: false,
			activeEditJobId: null,
			uploads: {},
			isPicking: false,
			cursorAgentMode: false,
			isCapturingTarget: false,
			editTarget: null,
			sidebarWidth: DEFAULT_GEMINI_SIDEBAR_WIDTH,
			isSidebarResizing: false,
			setOpen: (isOpen) => set({ isOpen }),
			setModel: (model) => set({ model }),
			setThinkingLevel: (thinkingLevel) => set({ thinkingLevel }),
			setRouteMode: (routeMode) => set({ routeMode }),
			setDraftText: (draftText) => set({ draftText }),
			setDraftStyle: (draftStyle) => set({ draftStyle }),
			setPicking: (isPicking) => set({ isPicking }),
			setCursorAgentMode: (cursorAgentMode) => set({ cursorAgentMode }),
			setCapturingTarget: (isCapturingTarget) => set({ isCapturingTarget }),
			setEditTarget: (editTarget) => set({ editTarget }),
			setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
			setSidebarResizing: (isSidebarResizing) => set({ isSidebarResizing }),
			resetSidebarWidth: () => set({ sidebarWidth: getDefaultSidebarWidth() }),
			addDraftAttachment: (attachment) =>
				set((state) => ({
					draftAttachments: [...state.draftAttachments, attachment],
				})),
			updateDraftAttachment: ({ id, patch }) =>
				set((state) => ({
					draftAttachments: state.draftAttachments.map((attachment) =>
						attachment.id === id ? { ...attachment, ...patch } : attachment,
					),
				})),
			removeDraftAttachment: (id) =>
				set((state) => ({
					draftAttachments: state.draftAttachments.filter(
						(attachment) => attachment.id !== id,
					),
				})),
			setUpload: ({ sourceKey, upload }) =>
				set((state) => ({ uploads: { ...state.uploads, [sourceKey]: upload } })),
			removeUpload: (sourceKey) =>
				set((state) => {
					const { [sourceKey]: _removed, ...uploads } = state.uploads;
					return { uploads };
				}),
			clearDraft: () => set({ draftText: "", draftAttachments: [], draftStyle: null }),
			addMessages: (messages) =>
				set((state) =>
					withActiveProjectSnapshot(state, {
						messages: [...state.messages, ...messages],
					}),
				),
			updateModelMessage: ({ id, update }) =>
				set((state) => {
					let changed = false;
					const nextMessages = state.messages.map((message) => {
						if (message.id === id && message.role === "model") {
							const updated = update(message);
							if (updated !== message) changed = true;
							if (updated.activity && updated.activity.endedAt === undefined &&
								isTerminalModelStatus(updated.status) && !isTerminalModelStatus(message.status)) {
								// A local cancellation or network error can finish before the server snapshot.
								return { ...updated, activity: { ...updated.activity, endedAt: Date.now() } };
							}
							return updated;
						}
						return message;
					});
					if (!changed) return {};
					return withActiveProjectSnapshot(state, {
						messages: nextMessages,
					});
				}),
			removeMessages: (ids) =>
				set((state) =>
					withActiveProjectSnapshot(state, {
						messages: state.messages.filter(
							(message) => !ids.includes(message.id),
						),
					}),
				),
			finishTurn: ({ interactionId, usage }) =>
				set((state) =>
					withActiveProjectSnapshot(state, {
						previousInteractionId: interactionId ?? state.previousInteractionId,
						usage: usage ?? state.usage,
					}),
				),
			setGenerating: (isGenerating) => set({ isGenerating }),
			setActiveEditJobId: (activeEditJobId) => set({ activeEditJobId }),
			switchProjectConversation: ({ projectId }) =>
				set((state) => {
					if (state.projectId === projectId) {
						if (
							state.messages.length > 0 &&
							!state.conversationsByProject[projectId]
						) {
							return withActiveProjectSnapshot(state, {});
						}
						return {};
					}

					const nextMap: Record<string, PersistedProjectConversation> = {
						...state.conversationsByProject,
					};
					if (state.projectId) {
						nextMap[state.projectId] = buildConversationSnapshot({
							messages: state.messages,
							previousInteractionId: state.previousInteractionId,
							usage: state.usage,
							clearedAt: state.clearedAt,
							updatedAt: state.chatUpdatedAt || Date.now(),
						});
					}

					const target = nextMap[projectId];
					return {
						projectId,
						draftText: "",
						draftAttachments: [],
						draftStyle: null,
						messages: target ? normalizeHydratedMessages(target.messages) : [],
						previousInteractionId: target?.previousInteractionId ?? null,
						usage: target?.usage ?? null,
						clearedAt: target?.clearedAt ?? 0,
						chatUpdatedAt: target?.updatedAt ?? 0,
						conversationsByProject: pruneConversationsByProject(nextMap),
						isGenerating: false,
						activeEditJobId: null,
						isPicking: false,
						editTarget: null,
					};
				}),
			hydrateProjectConversation: ({
				projectId,
				messages,
				previousInteractionId,
				usage,
				clearedAt,
				updatedAt,
			}) =>
				set((state) => {
					const remoteMessages = normalizeHydratedMessages(messages);
					const localEntry: PersistedProjectConversation =
						state.projectId === projectId
							? {
									messages: state.messages,
									previousInteractionId: state.previousInteractionId,
									usage: state.usage,
									clearedAt: state.clearedAt,
									updatedAt: state.chatUpdatedAt,
								}
							: (state.conversationsByProject[projectId] ?? {
									messages: [],
									previousInteractionId: null,
									usage: null,
									clearedAt: 0,
									updatedAt: 0,
								});

					if (localEntry.clearedAt > clearedAt) {
						return {};
					}

					let nextMessages: GeminiChatMessage[];
					let nextPrevId: string | null;
					let nextUsage: GeminiUsage | null;
					let nextUpdatedAt: number;

					if (clearedAt > localEntry.clearedAt) {
						nextMessages = remoteMessages;
						nextPrevId = previousInteractionId;
						nextUsage = usage;
						nextUpdatedAt = updatedAt;
					} else if (
						remoteMessages.length === 0 &&
						localEntry.messages.length > 0
					) {
						return {};
					} else {
						const preferRemote = updatedAt > localEntry.updatedAt;
						nextMessages = mergeConversationMessages({
							local: localEntry.messages,
							remote: remoteMessages,
							preferRemote,
						});
						nextPrevId = preferRemote
							? (previousInteractionId ?? localEntry.previousInteractionId)
							: (localEntry.previousInteractionId ?? previousInteractionId);
						nextUsage = preferRemote
							? (usage ?? localEntry.usage)
							: (localEntry.usage ?? usage);
						nextUpdatedAt = Math.max(localEntry.updatedAt, updatedAt);
					}

					const snapshot = buildConversationSnapshot({
						messages: nextMessages,
						previousInteractionId: nextPrevId,
						usage: nextUsage,
						clearedAt: Math.max(localEntry.clearedAt, clearedAt),
						updatedAt: nextUpdatedAt,
					});
					const nextMap = pruneConversationsByProject({
						...state.conversationsByProject,
						[projectId]: snapshot,
					});

					if (state.projectId === projectId) {
						return {
							messages: snapshot.messages,
							previousInteractionId: snapshot.previousInteractionId,
							usage: snapshot.usage,
							clearedAt: snapshot.clearedAt,
							chatUpdatedAt: snapshot.updatedAt,
							conversationsByProject: nextMap,
						};
					}

					return {
						conversationsByProject: nextMap,
					};
				}),
			setClearedAt: ({ projectId, clearedAt }) =>
				set((state) => {
					const existing = state.conversationsByProject[projectId];
					const nextClearedAt = Math.max(
						existing?.clearedAt ?? 0,
						state.projectId === projectId ? state.clearedAt : 0,
						clearedAt,
					);
					const nextMap = existing
						? {
								...state.conversationsByProject,
								[projectId]: {
									...existing,
									clearedAt: nextClearedAt,
								},
							}
						: state.conversationsByProject;
					if (state.projectId === projectId) {
						return {
							clearedAt: nextClearedAt,
							conversationsByProject: nextMap,
						};
					}
					return { conversationsByProject: nextMap };
				}),
			resetConversation: ({ projectId, clearedAt }) =>
				set((state) => {
					const now = clearedAt ?? Math.max(state.clearedAt, Date.now());
					const nextMap: Record<string, PersistedProjectConversation> = {
						...state.conversationsByProject,
					};
					if (projectId) {
						nextMap[projectId] = {
							messages: [],
							previousInteractionId: null,
							usage: null,
							clearedAt: now,
							updatedAt: now,
						};
					}
					return {
						projectId,
						draftText: "",
						draftAttachments: [],
						draftStyle: null,
						messages: [],
						previousInteractionId: null,
						usage: null,
						clearedAt: now,
						chatUpdatedAt: now,
						conversationsByProject: pruneConversationsByProject(nextMap),
						isGenerating: false,
						activeEditJobId: null,
						isPicking: false,
						editTarget: null,
					};
				}),
		}),
		{
			name: "gemini-chat",
			version: 2,
			migrate: (persisted) => persisted as GeminiChatState,
			partialize: (state) => ({
				isOpen: state.isOpen,
				model: state.model,
				thinkingLevel: state.thinkingLevel,
				routeMode: state.routeMode,
				projectId: state.projectId,
				messages: serializeMessagesForPersistence(state.messages),
				previousInteractionId: state.previousInteractionId,
				usage: state.usage,
				clearedAt: state.clearedAt,
				chatUpdatedAt: state.chatUpdatedAt,
				conversationsByProject: pruneConversationsByProject(
					state.conversationsByProject,
				),
				sidebarWidth: state.sidebarWidth,
			}),
			merge: (persisted, current) => {
				if (typeof persisted !== "object" || persisted === null) {
					return current;
				}
				const record = persisted as Record<string, unknown>;

				const thinkingLevel =
					"thinkingLevel" in record
						? GEMINI_THINKING_LEVELS.find(
								(level) => level === record.thinkingLevel,
							)
						: undefined;

				const model =
					"model" in record &&
					typeof record.model === "string" &&
					GEMINI_MODELS.some((m) => m.id === record.model)
						? (record.model as GeminiModelId)
						: undefined;

				const routeMode =
					"routeMode" in record &&
					typeof record.routeMode === "string" &&
					GEMINI_ROUTE_MODES.some((m) => m.id === record.routeMode)
						? (record.routeMode as GeminiRouteMode)
						: undefined;

				const sidebarWidth =
					"sidebarWidth" in record &&
					typeof record.sidebarWidth === "number" &&
					!Number.isNaN(record.sidebarWidth) &&
					record.sidebarWidth !== 384
						? record.sidebarWidth
						: current.sidebarWidth;

				const projectId =
					typeof record.projectId === "string" && record.projectId
						? record.projectId
						: current.projectId;

				const restoredConversations: Record<
					string,
					PersistedProjectConversation
				> = {};
				if (
					record.conversationsByProject &&
					typeof record.conversationsByProject === "object"
				) {
					for (const [key, val] of Object.entries(
						record.conversationsByProject as Record<string, unknown>,
					)) {
						if (!val || typeof val !== "object") continue;
						const entry = val as Record<string, unknown>;
						restoredConversations[key] = {
							messages: normalizeHydratedMessages(entry.messages),
							previousInteractionId:
								typeof entry.previousInteractionId === "string"
									? entry.previousInteractionId
									: null,
							usage:
								entry.usage && typeof entry.usage === "object"
									? (entry.usage as GeminiUsage)
									: null,
							clearedAt:
								typeof entry.clearedAt === "number" ? entry.clearedAt : 0,
							updatedAt:
								typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
						};
					}
				}

				const rawMessages = normalizeHydratedMessages(record.messages);
				const cachedForProject = projectId
					? restoredConversations[projectId]
					: undefined;
				const messages =
					rawMessages.length > 0
						? rawMessages
						: (cachedForProject?.messages ?? current.messages);
				const previousInteractionId =
					typeof record.previousInteractionId === "string"
						? record.previousInteractionId
						: (cachedForProject?.previousInteractionId ??
							current.previousInteractionId);
				const usage =
					record.usage && typeof record.usage === "object"
						? (record.usage as GeminiUsage)
						: (cachedForProject?.usage ?? current.usage);
				const clearedAt =
					typeof record.clearedAt === "number"
						? record.clearedAt
						: (cachedForProject?.clearedAt ?? current.clearedAt);
				const chatUpdatedAt =
					typeof record.chatUpdatedAt === "number"
						? record.chatUpdatedAt
						: (cachedForProject?.updatedAt ?? current.chatUpdatedAt);

				return {
					...current,
					isOpen: record.isOpen === true,
					model: model ?? current.model,
					thinkingLevel: thinkingLevel ?? current.thinkingLevel,
					routeMode: routeMode ?? current.routeMode,
					projectId,
					messages,
					previousInteractionId,
					usage,
					clearedAt,
					chatUpdatedAt,
					conversationsByProject: pruneConversationsByProject(
						restoredConversations,
					),
					sidebarWidth: sidebarWidth ?? current.sidebarWidth,
				};
			},
		},
	),
);
