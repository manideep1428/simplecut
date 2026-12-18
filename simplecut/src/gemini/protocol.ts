import type { GeminiModelId, GeminiThinkingLevel } from "./constants";

/** Files API resource names or `bavk-files/<kind>/<name>` local uploads. */
export const GEMINI_FILE_NAME_PATTERN =
	/^(?:files\/[a-z0-9-]{1,40}|bavk-files\/(?:video|audio|image)\/[A-Za-z0-9._-]{1,120})$/;

/** A file in the Gemini Files API, as returned by `/api/gemini/files`. */
export interface GeminiFileInfo {
	name: string;
	uri: string;
	mimeType: string;
	/** `PROCESSING`, `ACTIVE` or `FAILED`. Only `ACTIVE` files can be prompted. */
	state: string;
	expirationTime?: string;
	error?: string;
}

/** A media file sent with a chat message. */
export interface GeminiChatAttachment {
	/** Files API name, such as `files/abc-123`. */
	name: string;
	/** Use agentic video processing, for long videos. */
	agentic?: boolean;
}

/** Inline guidance belongs to one turn. Never send the reference files as footage. */
export interface OneTimeStyle {
	name: string;
	description?: string;
	instructions: string;
	styleProfile?: object;
	/** Lets the backend add the reference-video directive without any file metadata. */
	hasReferenceVideo?: boolean;
}

/** Saved styles are resolved server-side for the authenticated owner. */
export type GeminiUserSkillPayload = { skillId: string } | OneTimeStyle;

/** Body of `POST /api/gemini/chat`. */
export interface GeminiChatRequest {
	text: string;
	attachments: GeminiChatAttachment[];
	/** Continues the server-side conversation from this interaction. */
	previousInteractionId?: string;
	thinkingLevel: GeminiThinkingLevel;
	model?: GeminiModelId;
	videoFilename?: string;
	projectId?: string;
	projectSkill?: { name: string; instructions: string };
	userSkill?: GeminiUserSkillPayload;
	usePersonalStyle?: boolean;
}

export interface GeminiUsage {
	totalTokens: number;
	inputTokens: number;
	outputTokens: number;
	thoughtTokens: number;
	cachedTokens: number;
	toolUseTokens: number;
}

/** Events the chat route streams to the browser, one per SSE `data:` line. */
export type GeminiStreamEvent =
	| { type: "interaction"; id: string }
	| { type: "thought"; text: string }
	| { type: "text"; text: string }
	| { type: "processing" }
	| {
			type: "progress";
			toolName?: string;
			step: string;
			detail?: string;
			current?: number;
			total?: number;
	  }
	| { type: "tool_result"; toolName: string; result: Record<string, unknown> }
	| { type: "done"; status: string; usage?: GeminiUsage }
	| { type: "error"; message: string };

/** Timeline element types that "Edit with AI" can target. */
export const GEMINI_EDIT_ELEMENT_TYPES = [
	"video",
	"image",
	"text",
	"sticker",
	"graphic",
] as const;
export type GeminiEditElementType = (typeof GEMINI_EDIT_ELEMENT_TYPES)[number];

/**
 * The part of the element the person picked, in the element's own
 * coordinates: 0..1 from its left and top edges.
 */
export type GeminiEditArea =
	| { kind: "point"; x: number; y: number }
	| { kind: "box"; x: number; y: number; width: number; height: number }
	| { kind: "whole" };

export type GeminiEditPropertyType =
	| "number"
	| "boolean"
	| "color"
	| "select"
	| "text"
	| "font";

/** One editor property of the element, with its value at the picked time. */
export interface GeminiEditProperty {
	key: string;
	label: string;
	type: GeminiEditPropertyType;
	value: number | string | boolean;
	min?: number;
	max?: number;
	options?: string[];
}

/** Step 1 of an edit: Gemini 4 Neon decides how to make the change. */
export interface GeminiEditPlanRequest {
	mode: "plan";
	prompt: string;
	element: {
		type: GeminiEditElementType;
		name: string;
		properties: GeminiEditProperty[];
	};
	canvas: { width: number; height: number };
	area: GeminiEditArea;
	/**
	 * Base64 JPEG of the element's own picture with the area marked in red
	 * (images and videos only).
	 */
	markedFrame?: string;
	/**
	 * Base64 JPEG of the canvas frame with the element outlined in blue. For
	 * elements without their own picture, the area is marked here in red.
	 */
	contextFrame?: string;
}

/** Step 2 of an edit: repaint the picture with an image or video model. */
export interface GeminiEditGenerateRequest {
	mode: "generate";
	elementType: "image" | "video";
	editPrompt: string;
	canvas: { width: number; height: number };
	area: GeminiEditArea;
	markedFrame?: string;
	/** The picture to repaint, uploaded to the Files API. */
	source: {
		name: string;
		width: number;
		height: number;
		durationSeconds?: number;
	};
}

/** Body of `POST /api/gemini/edit`. */
export type GeminiEditRequest =
	| GeminiEditPlanRequest
	| GeminiEditGenerateRequest;

export type GeminiEditAction = "generate" | "properties" | "none";

export interface GeminiPropertyChange {
	key: string;
	value: number | string | boolean;
}

export interface GeminiEditPlan {
	action: GeminiEditAction;
	/** What Gemini says the person picked. */
	target: string;
	/** One sentence for the person about the change. */
	summary: string;
	/** For "generate": the instruction for the image or video model. */
	editPrompt?: string;
	/** For "properties": new property values. */
	changes?: GeminiPropertyChange[];
}

/** Events `/api/gemini/edit` streams to the browser. */
export type GeminiEditEvent =
	| { type: "status"; stage: "planning" | "generating" | "finishing"; model?: string }
	| ({ type: "plan" } & GeminiEditPlan)
	| { type: "image"; mimeType: string; data: string }
	| { type: "video"; mimeType: string; fileName?: string; data?: string }
	| { type: "error"; message: string }
	| { type: "done" };
