import type { TCanvasSize } from "@/project/types";

export const DEFAULT_CANVAS_PRESETS: TCanvasSize[] = [
	{ width: 1920, height: 1080 },
	{ width: 1080, height: 1920 },
	{ width: 1080, height: 1080 },
	{ width: 1440, height: 1080 },
];

export const PREVIEW_ASPECT_RATIO_PRESETS: Array<{
	label: "9:16" | "16:9" | "1:1" | "4:3";
	canvasSize: TCanvasSize;
}> = [
	{ label: "9:16", canvasSize: { width: 1080, height: 1920 } },
	{ label: "16:9", canvasSize: { width: 1920, height: 1080 } },
	{ label: "1:1", canvasSize: { width: 1080, height: 1080 } },
	{ label: "4:3", canvasSize: { width: 1440, height: 1080 } },
];

export const DEFAULT_CANVAS_SIZE: TCanvasSize = { width: 1920, height: 1080 };
