import type { MediaTime } from "@/wasm";
import type {
	GeminiEditArea,
	GeminiEditElementType,
	GeminiEditProperty,
} from "../protocol";

/**
 * The part of a video clip Omni Flash edits. It only takes 10 s of video, so
 * longer clips are cut to a segment and the result is put back in place.
 */
export interface GeminiEditVideoRange {
	/** Timeline range of the whole clip when picked. */
	clipStart: MediaTime;
	clipEnd: MediaTime;
	/** Timeline range of the segment to edit. */
	start: MediaTime;
	end: MediaTime;
	/** Longest segment allowed, in timeline ticks (10 s of source at the clip's speed). */
	maxLength: MediaTime;
	/** The clip is longer than one segment. */
	isCut: boolean;
	/** The footage is larger than Gemini needs and is scaled down before upload. */
	isDownscaled: boolean;
}

/** A pick on the preview, in canvas pixels. */
export type GeminiCanvasPick =
	| { kind: "point"; x: number; y: number }
	| { kind: "box"; x: number; y: number; width: number; height: number }
	| { kind: "whole" };

/** Another element under the same pick, offered when elements overlap. */
export interface GeminiEditAlternative {
	trackId: string;
	elementId: string;
	label: string;
}

/** What the person picked to edit with AI, captured at pick time. */
export interface GeminiEditTarget {
	id: string;
	trackId: string;
	elementId: string;
	elementType: GeminiEditElementType;
	elementName: string;
	mediaId?: string;
	/** Timeline time of the picked frame. */
	time: MediaTime;
	area: GeminiEditArea;
	/** Base64 JPEG of the element's own picture with the area marked (images and videos). */
	markedFrame?: string;
	/** Base64 JPEG of the canvas frame with the element outlined. */
	contextFrame?: string;
	/** Data URL shown in the chat. */
	thumbnail?: string;
	/** The element's properties and their values at the picked time. */
	properties: GeminiEditProperty[];
	canvas: { width: number; height: number };
	/** Pixel size of the picture to repaint (images and videos). */
	sourceSize?: { width: number; height: number };
	video?: GeminiEditVideoRange;
	/** Element timing and media when picked. Media edits only apply if unchanged. */
	fingerprint: string;
	/** For example "Video · Interview take 2". */
	label: string;
	/** For example "Point", "Box" or "Whole clip". */
	areaLabel: string;
	/**
	 * Skips planning and repaints with this instruction. Used to repeat an
	 * edit on the next part of a long clip.
	 */
	presetEditPrompt?: string;
	/** The click or box on the canvas, kept to switch to an alternative. */
	canvasPick?: Exclude<GeminiCanvasPick, { kind: "whole" }>;
	/** Other editable elements under the pick, so overlaps can be resolved. */
	alternatives?: GeminiEditAlternative[];
}

/** The part of a target kept on the person's chat message. */
export interface GeminiEditTargetSummary {
	elementType: GeminiEditElementType;
	label: string;
	areaLabel: string;
	rangeLabel?: string;
	thumbnail?: string;
}

export type GeminiEditStage =
	| "preparing"
	| "planning"
	| "uploading"
	| "generating"
	| "finishing"
	| "downloading"
	| "applying"
	| "done";

export type GeminiEditOutcome =
	| {
			kind: "media";
			mediaKind: "image" | "video";
			assetName: string;
			thumbnailUrl?: string;
			/** False when the clip changed or was removed before the result came back. */
			applied: boolean;
			undone?: boolean;
			/** The rest of a long clip, after the edited segment. */
			next?: { trackId: string; elementId: string; rangeLabel: string };
	  }
	| {
			kind: "properties";
			changes: Array<{ label: string; value: string }>;
			undone?: boolean;
	  }
	| { kind: "none" };

/** Progress of an edit, kept on the model's chat message. */
export interface GeminiEditProgress {
	elementType: GeminiEditElementType;
	stage: GeminiEditStage;
	/** 0..1 for preparing, uploading and downloading. */
	progress?: number;
	stageStartedAt: number;
	/** Label of the model working on the current stage. */
	model?: string;
	/** What Gemini says the person picked. */
	target?: string;
	/** For video segments, for example "0:12–0:22". */
	rangeLabel?: string;
	/** For example "Scaled down from 3840×2160 for Gemini." */
	notes?: string[];
	/** The instruction sent to the image or video model. */
	editPrompt?: string;
	outcome?: GeminiEditOutcome;
}
