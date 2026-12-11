import { create } from "zustand";
import { persist } from "zustand/middleware";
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
import type { GeminiUsage } from "./protocol";
import type {
	GeminiEditProgress,
	GeminiEditTarget,
	GeminiEditTargetSummary,
} from "./edit/types";
import type { OpenverseSoundEffect } from "@/sound-effects/types";

export interface GeminiTransformResult {
	backend: "hono" | "colab" | "veo" | "gemini";
	mode: "hono_direct" | "video_effects" | "colab_faceswap" | "veo_generate" | "caption" | "create_music" | "remove_audio" | "sound_effects";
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
	updates: string[];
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
	/** Resizable sidebar width in pixels (clamped to max 40% of window width). */
	sidebarWidth: number;
	/** True while user is actively dragging the sidebar resize handle. */
	isSidebarResizing: boolean;
	setOpen: (isOpen: boolean) => void;
	setModel: (model: GeminiModelId) => void;
	setThinkingLevel: (thinkingLevel: GeminiThinkingLevel) => void;
	setRouteMode: (routeMode: GeminiRouteMode) => void;
	setDraftText: (draftText: string) => void;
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
	resetConversation: (args: { projectId: string | null }) => void;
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
			messages: [],
			previousInteractionId: null,
			usage: null,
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
			clearDraft: () => set({ draftText: "", draftAttachments: [] }),
			addMessages: (messages) =>
				set((state) => ({ messages: [...state.messages, ...messages] })),
			updateModelMessage: ({ id, update }) =>
				set((state) => ({
					messages: state.messages.map((message) =>
						message.id === id && message.role === "model"
							? update(message)
							: message,
					),
				})),
			removeMessages: (ids) =>
				set((state) => ({
					messages: state.messages.filter(
						(message) => !ids.includes(message.id),
					),
				})),
			finishTurn: ({ interactionId, usage }) =>
				set((state) => ({
					previousInteractionId: interactionId ?? state.previousInteractionId,
					usage: usage ?? state.usage,
				})),
			setGenerating: (isGenerating) => set({ isGenerating }),
			setActiveEditJobId: (activeEditJobId) => set({ activeEditJobId }),
			resetConversation: ({ projectId }) =>
				set({
					projectId,
					draftText: "",
					draftAttachments: [],
					messages: [],
					previousInteractionId: null,
					usage: null,
					isGenerating: false,
					activeEditJobId: null,
					isPicking: false,
					editTarget: null,
				}),
		}),
		{
			name: "gemini-chat",
			version: 1,
			partialize: (state) => ({
				isOpen: state.isOpen,
				model: state.model,
				thinkingLevel: state.thinkingLevel,
				sidebarWidth: state.sidebarWidth,
			}),
			merge: (persisted, current) => {
				if (typeof persisted !== "object" || persisted === null) {
					return current;
				}

				const thinkingLevel =
					"thinkingLevel" in persisted
						? GEMINI_THINKING_LEVELS.find(
							(level) => level === persisted.thinkingLevel,
						)
						: undefined;

				const model =
					"model" in persisted &&
						typeof persisted.model === "string" &&
						GEMINI_MODELS.some((m) => m.id === persisted.model)
						? (persisted.model as GeminiModelId)
						: undefined;

				const sidebarWidth =
					"sidebarWidth" in persisted &&
						typeof persisted.sidebarWidth === "number" &&
						!Number.isNaN(persisted.sidebarWidth) &&
						persisted.sidebarWidth !== 384
						? persisted.sidebarWidth
						: current.sidebarWidth;

				return {
					...current,
					isOpen: "isOpen" in persisted && persisted.isOpen === true,
					model: model ?? current.model,
					thinkingLevel: thinkingLevel ?? current.thinkingLevel,
					sidebarWidth: sidebarWidth ?? current.sidebarWidth,
				};
			},
		},
	),
);
