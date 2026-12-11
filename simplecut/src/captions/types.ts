export type CaptionHighlightMode = "none" | "active-word" | "karaoke-sweep";

export type CaptionAnimation =
	| "none"
	| "fade"
	| "pop"
	| "bounce"
	| "slide-up";

export type CaptionAlignment = "left" | "center" | "right";

export interface TranscriptWord {
	id: string;
	text: string;
	/** Start time in seconds relative to the source media / timeline clip. */
	start: number;
	/** End time in seconds relative to the source media / timeline clip. */
	end: number;
	/** Optional speaker label from Gemini 3.5 Transcribe diarization. */
	speaker?: string;
}

export interface CaptionTranscript {
	id: string;
	mediaId?: string;
	language?: string;
	durationSeconds?: number;
	words: TranscriptWord[];
	createdAt: string;
}

export interface CaptionShadowStyle {
	enabled: boolean;
	color: string;
	blur: number;
	offsetX: number;
	offsetY: number;
}

export interface CaptionBackgroundBoxStyle {
	enabled: boolean;
	color: string;
	paddingX: number;
	paddingY: number;
	cornerRadius: number;
}

/** Position as fractions (0..1) of video width and height so it scales from 360p proxy to 4K export. */
export interface CaptionPosition {
	x: number;
	y: number;
}

export interface CaptionStyle {
	presetId?: string;
	fontFamily: string;
	/** Percentage of canvas height (e.g. 5.5 => 5.5% of video height). */
	fontSize: number;
	fontWeight: number;
	uppercase: boolean;
	textColor: string;
	highlightColor: string;
	/** Optional palette rotated across phrases or words (e.g. MrBeast / multi-color). */
	rotatingHighlightColors?: string[];
	/** When enabled, each word rotates through rotatingHighlightColors. */
	multiColorWords?: boolean;
	outlineColor: string;
	/** Outline thickness in % of fontSize (0..25). */
	outlineWidth: number;
	shadow: CaptionShadowStyle;
	backgroundBox: CaptionBackgroundBoxStyle;
	/** 1..8 words grouped per caption card. */
	wordsPerCaption: number;
	highlightMode: CaptionHighlightMode;
	animation: CaptionAnimation;
	position: CaptionPosition;
	/** Maximum text block width as a fraction (0.2..0.95) of video width. */
	maxWidth: number;
	alignment: CaptionAlignment;
}

export interface CaptionChunkOverride {
	fontFamily?: string;
	textColor?: string;
	highlightColor?: string;
	rotatingHighlightColors?: string[];
	multiColorWords?: boolean;
	outlineColor?: string;
	position?: CaptionPosition;
	fontSize?: number;
	maxWidth?: number;
	alignment?: CaptionAlignment;
}

export interface CaptionChunk {
	id: string;
	index: number;
	startTime: number;
	endTime: number;
	wordIds: string[];
	words: TranscriptWord[];
	text: string;
}

export interface ProjectCaptionsState {
	transcript: CaptionTranscript | null;
	style: CaptionStyle;
	overrides: Record<string, CaptionChunkOverride>;
	hiddenChunkIds: string[];
	trackId?: string;
}

export interface CaptionPreset {
	id: string;
	name: string;
	description: string;
	style: CaptionStyle;
}

/** Vertical-video (9:16) safe-area bounds as fractions of canvas width & height. */
export const VERTICAL_SAFE_AREA = {
	minX: 0.08,
	maxX: 0.92,
	minY: 0.12,
	maxY: 0.86,
} as const;
