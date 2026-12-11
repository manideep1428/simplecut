/**
 * Gemini 4 Neon settings and the input limits from the Gemini API docs.
 *
 * - Model: https://aistudio.google.com/docs/models/gemini-4-neon
 * - Files API: https://aistudio.google.com/docs/files
 * - Video: https://aistudio.google.com/docs/video-understanding
 * - Audio: https://aistudio.google.com/docs/audio
 */

export const GEMINI_MODELS = [
	{
		id: "gemini-4-neon",
		label: "Gemini 4 Neon",
		description: "Fast multimodal reasoning, balanced for video & chat",
	},
	{
		id: "gemini-4-hydrogen",
		label: "Gemini 4 Hydrogen",
		description: "High-intelligence model with deep multimodal reasoning",
	},
	{
		id: "gemini-3.8-flash",
		label: "Gemini 3.8 Flash",
		description: "Lightweight, ultra-fast model for quick responses",
	},
] as const;

export type GeminiModelId = (typeof GEMINI_MODELS)[number]["id"];
export const DEFAULT_GEMINI_MODEL: GeminiModelId = "gemini-4-neon";

export const GEMINI_MODEL: GeminiModelId = DEFAULT_GEMINI_MODEL;
export const GEMINI_MODEL_LABEL = "Gemini 4 Neon";

/** Input, thinking and output share one window of 1,048,576 tokens. */
export const GEMINI_CONTEXT_WINDOW_TOKENS = 1_048_576;

/**
 * Cap on thinking plus output tokens for one reply. Neon can spend more of
 * the limit on thinking than earlier models, so the docs recommend at least
 * 32,768.
 */
export const GEMINI_MAX_OUTPUT_TOKENS = 32_768;

export const GEMINI_THINKING_LEVELS = ["low", "medium", "high"] as const;
export type GeminiThinkingLevel = (typeof GEMINI_THINKING_LEVELS)[number];
export const GEMINI_DEFAULT_THINKING_LEVEL: GeminiThinkingLevel = "medium";

/**
 * Files API: 2 GB per file and 20 GB per project. Uploads are deleted after
 * 48 hours.
 */
export const GEMINI_MAX_FILE_BYTES = 2_000_000_000;

/**
 * A 1M-token context holds up to 3 hours of video at the default media
 * resolution (about 100 tokens per second).
 */
export const GEMINI_MAX_VIDEO_SECONDS = 3 * 60 * 60;

/** Up to 9.5 hours of audio per prompt (32 tokens per second). */
export const GEMINI_MAX_AUDIO_SECONDS = 9.5 * 60 * 60;

/**
 * Static processing samples 1 frame per second and suits clips under about
 * 5 to 10 minutes. Longer videos use agentic processing, which loads only the
 * parts of the timeline the prompt needs.
 */
export const GEMINI_AGENTIC_VIDEO_MIN_SECONDS = 10 * 60;

/**
 * Hard prompts and long videos can take several minutes. The docs suggest
 * client timeouts of at least 15 minutes.
 */
export const GEMINI_REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

// App limits, not API limits. They bound what the routes accept.
export const GEMINI_MAX_ATTACHMENTS = 10;
export const GEMINI_MAX_PROMPT_CHARS = 100_000;

/**
 * Image editing ("Nano Banana"). About $0.034 per 1K, $0.050 per 2K and
 * $0.113 per 4K image. https://aistudio.google.com/docs/image-generation
 */
export const GEMINI_IMAGE_EDIT_MODEL = "gemini-nano-banana-2.1";
export const GEMINI_IMAGE_EDIT_MODEL_LABEL = "Nano Banana 2.1";

/**
 * Video editing. About $0.10 per second of 720p output.
 * https://aistudio.google.com/docs/omni
 */
export const GEMINI_VIDEO_EDIT_MODEL = "gemini-omni-1.2-flash";
export const GEMINI_VIDEO_EDIT_MODEL_LABEL = "Omni Flash 1.2";

/** Omni Flash 1.2 edits or generates clips up to 15 seconds. */
export const GEMINI_VIDEO_EDIT_MAX_SECONDS = 15;

export const GEMINI_IMAGE_EDIT_COST_HINT =
	"Image edits use AI image generation, about $0.05 per image.";
export const GEMINI_VIDEO_EDIT_COST_HINT =
	"Video edits apply AI repainting on up to 15 s of the clip, about $0.10 per second.";

/**
 * Options for prompt routing:
 * - auto: Smart routing (default)
 * - transform: Routes video transformation to backend directly
 * - faceswap: Starts face swap pipeline
 */
export const GEMINI_ROUTE_MODES = [
	{
		id: "auto",
		label: "Auto (AI Agent)",
		description: "AI analyzes your prompt to choose video generation, editing, or face swap",
	},
	{
		id: "veo",
		label: "AI Video Generation",
		description: "Generate cinematic AI video footage from text",
	},
	{
		id: "transform",
		label: "Video Transform",
		description: "Direct video processing (trim, speed, filters)",
	},
	{
		id: "faceswap",
		label: "Face Swap",
		description: "Starts face swap pipeline",
	},
	{
		id: "caption",
		label: "Auto Caption",
		description: "Transcribes audio and creates editable caption layer on timeline",
	},
	{
		id: "music",
		label: "AI Music",
		description: "Generates background soundtrack and beats",
	},
	{
		id: "sound_effects",
		label: "Sound Effects (Openverse)",
		description: "Searches Openverse API for sound effects and adds them to your video timeline",
	},
	{
		id: "remove_audio",
		label: "Mute / Remove Audio",
		description: "Strips or mutes audio track from video clips cleanly",
	},
] as const;

export type GeminiRouteMode = (typeof GEMINI_ROUTE_MODES)[number]["id"];
export const DEFAULT_GEMINI_ROUTE_MODE: GeminiRouteMode = "auto";
export const GEMINI_PROPERTY_EDIT_HINT =
	"Gemini changes this element's properties, such as text, color, size and position.";

/**
 * AI Chat Sidebar width constraints:
 * - Default width: 40% of viewport width (big layout for rich media and chat).
 * - Minimum width: 280px (keeps controls, models, meter, and prompt usable).
 * - Maximum width: 40% of viewport width (strictly enforced).
 */
export const DEFAULT_GEMINI_SIDEBAR_WIDTH_RATIO = 0.4;
export const MAX_GEMINI_SIDEBAR_WIDTH_RATIO = 0.4;
export const MIN_GEMINI_SIDEBAR_WIDTH = 280;

/**
 * Calculates the default sidebar width for a given window width (40% of viewport).
 */
export function getDefaultSidebarWidth(
	windowWidth: number = typeof window !== "undefined" ? window.innerWidth : 1440,
): number {
	const safeWindowWidth = Math.max(1, windowWidth);
	return Math.max(
		MIN_GEMINI_SIDEBAR_WIDTH,
		Math.floor(safeWindowWidth * DEFAULT_GEMINI_SIDEBAR_WIDTH_RATIO),
	);
}

export const DEFAULT_GEMINI_SIDEBAR_WIDTH = getDefaultSidebarWidth(1440); // 576px (40% on 1440px desktop)

/**
 * Clamps a proposed sidebar width so it never exceeds 40% of window width
 * and stays above the minimum usable width.
 */
export function clampSidebarWidth(
	width: number,
	windowWidth: number = typeof window !== "undefined" ? window.innerWidth : 1440,
): number {
	const safeWindowWidth = Math.max(1, windowWidth);
	const maxAllowed = Math.floor(safeWindowWidth * MAX_GEMINI_SIDEBAR_WIDTH_RATIO);
	const minAllowed = Math.min(MIN_GEMINI_SIDEBAR_WIDTH, maxAllowed);
	return Math.min(Math.max(Math.round(width), minAllowed), maxAllowed);
}

