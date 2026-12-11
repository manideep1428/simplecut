import {
	ALL_FORMATS,
	BlobSource,
	BufferTarget,
	Conversion,
	type ConversionVideoOptions,
	Input,
	Mp4OutputFormat,
	Output,
} from "mediabunny";
import type { MediaAsset } from "@/media/types";
import {
	type GeminiImageMimeType,
	isGeminiImageMimeType,
} from "../media";
import { canvasToBlob, GEMINI_EDIT_VIDEO_MAX_SIDE } from "./capture";

/** Nano Banana outputs at most 4K, so larger pictures are scaled down first. */
const IMAGE_MAX_SIDE = 4096;
/** Results this close to the original shape are left as they are. */
const ASPECT_TOLERANCE = 0.02;

export interface PreparedSource {
	blob: Blob;
	mimeType: GeminiImageMimeType | "video/mp4";
	width: number;
	height: number;
	durationSeconds?: number;
	/** What was changed to fit Gemini's limits, for the person. */
	notes: string[];
}

function even({ value }: { value: number }): number {
	return Math.max(2, Math.round(value / 2) * 2);
}

function sizeLabel({ width, height }: { width: number; height: number }): string {
	return `${width}×${height}`;
}

async function loadImage({ blob }: { blob: Blob }): Promise<HTMLImageElement> {
	const url = URL.createObjectURL(blob);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return image;
	} finally {
		URL.revokeObjectURL(url);
	}
}

function drawToCanvas({
	source,
	width,
	height,
	crop,
}: {
	source: CanvasImageSource;
	width: number;
	height: number;
	crop?: { left: number; top: number; width: number; height: number };
}): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("The browser couldn't create a canvas.");
	if (crop) {
		context.drawImage(source, crop.left, crop.top, crop.width, crop.height, 0, 0, width, height);
	} else {
		context.drawImage(source, 0, 0, width, height);
	}
	return canvas;
}

/**
 * The image to send for repainting. Pictures over 4096 px or in formats
 * Gemini doesn't read are redrawn as PNG.
 */
export async function prepareImageSource({
	asset,
}: {
	asset: MediaAsset;
}): Promise<PreparedSource> {
	const type = asset.file.type === "image/jpg" ? "image/jpeg" : asset.file.type;
	const image = await loadImage({ blob: asset.file });
	const width = image.naturalWidth || asset.width || 1024;
	const height = image.naturalHeight || asset.height || 1024;
	const longSide = Math.max(width, height);

	if (isGeminiImageMimeType(type) && longSide <= IMAGE_MAX_SIDE) {
		return { blob: asset.file, mimeType: type, width, height, notes: [] };
	}

	const scale = Math.min(1, IMAGE_MAX_SIDE / longSide);
	const outWidth = Math.max(1, Math.round(width * scale));
	const outHeight = Math.max(1, Math.round(height * scale));
	const canvas = drawToCanvas({ source: image, width: outWidth, height: outHeight });
	const blob = await canvasToBlob({ canvas, type: "image/png" });

	return {
		blob,
		mimeType: "image/png",
		width: outWidth,
		height: outHeight,
		notes: [
			scale < 1
				? `Scaled down from ${sizeLabel({ width, height })} to ${sizeLabel({ width: outWidth, height: outHeight })} for Gemini.`
				: "Converted to PNG for Gemini.",
		],
	};
}

function describeDiscardedTracks({
	conversion,
}: {
	conversion: Conversion;
}): string {
	const reasons = new Set(conversion.discardedTracks.map((track) => track.reason));
	if (reasons.has("undecodable_source_codec")) {
		return "This browser can't decode the clip. Convert it to H.264 MP4 first.";
	}
	if (reasons.has("no_encodable_target_codec")) {
		return "This browser can't encode MP4 video, so the clip can't be cut for Gemini. Try Chrome.";
	}
	return "The clip couldn't be cut for Gemini.";
}

async function runConversion({
	file,
	trim,
	video,
	signal,
	onProgress,
}: {
	file: Blob;
	trim?: { start: number; end: number };
	video: ConversionVideoOptions;
	signal: AbortSignal;
	onProgress: (progress: number) => void;
}): Promise<Blob> {
	const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
	const target = new BufferTarget();
	const output = new Output({ format: new Mp4OutputFormat(), target });

	try {
		const conversion = await Conversion.init({
			input,
			output,
			tracks: "primary",
			trim,
			video,
			showWarnings: false,
		});
		if (!conversion.isValid) {
			throw new Error(describeDiscardedTracks({ conversion }));
		}

		conversion.onProgress = (progress) => onProgress(progress);
		const cancel = () => void conversion.cancel();
		signal.addEventListener("abort", cancel, { once: true });
		try {
			await conversion.execute();
		} finally {
			signal.removeEventListener("abort", cancel);
		}
		signal.throwIfAborted();

		if (!target.buffer) throw new Error("The cut clip came out empty.");
		return new Blob([target.buffer], { type: "video/mp4" });
	} finally {
		input.dispose();
	}
}

/**
 * Cuts the segment Omni Flash will edit out of a clip, as MP4. Footage over
 * 1920 px is scaled down, since Omni works at 720p or 1080p anyway.
 */
export async function cutVideoSegment({
	asset,
	startSeconds,
	endSeconds,
	signal,
	onProgress,
}: {
	asset: MediaAsset;
	startSeconds: number;
	endSeconds: number;
	signal: AbortSignal;
	onProgress: (progress: number) => void;
}): Promise<PreparedSource> {
	const probe = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS });
	let width: number;
	let height: number;
	try {
		const track = await probe.getPrimaryVideoTrack();
		if (!track) throw new Error("The clip has no video track.");
		width = await track.getDisplayWidth();
		height = await track.getDisplayHeight();
	} finally {
		probe.dispose();
	}

	const scale = Math.min(1, GEMINI_EDIT_VIDEO_MAX_SIDE / Math.max(width, height));
	const outWidth = scale < 1 ? even({ value: width * scale }) : width;
	const outHeight = scale < 1 ? even({ value: height * scale }) : height;
	const blob = await runConversion({
		file: asset.file,
		trim: { start: startSeconds, end: endSeconds },
		video: scale < 1 ? { width: outWidth, height: outHeight, fit: "fill" } : {},
		signal,
		onProgress,
	});

	const notes: string[] = [];
	if (scale < 1) {
		notes.push(
			`Scaled down from ${sizeLabel({ width, height })} to ${sizeLabel({ width: outWidth, height: outHeight })} for Gemini.`,
		);
	}

	return {
		blob,
		mimeType: "video/mp4",
		width: outWidth,
		height: outHeight,
		durationSeconds: endSeconds - startSeconds,
		notes,
	};
}

/** Center crop that turns `width`×`height` into the `aspect` (w/h) shape. */
function getCoverCrop({
	width,
	height,
	aspect,
}: {
	width: number;
	height: number;
	aspect: number;
}): { left: number; top: number; width: number; height: number } | null {
	const current = width / height;
	if (Math.abs(current - aspect) / aspect <= ASPECT_TOLERANCE) return null;
	if (current > aspect) {
		const cropWidth = Math.round(height * aspect);
		return { left: Math.round((width - cropWidth) / 2), top: 0, width: cropWidth, height };
	}
	const cropHeight = Math.round(width / aspect);
	return { left: 0, top: Math.round((height - cropHeight) / 2), width, height: cropHeight };
}

/**
 * Crops an edited image back to the original's shape, so it fills the same
 * box on the canvas.
 */
export async function fitImageToAspect({
	blob,
	aspect,
}: {
	blob: Blob;
	aspect: number;
}): Promise<{ blob: Blob; cropped: boolean }> {
	const image = await loadImage({ blob });
	const crop = getCoverCrop({
		width: image.naturalWidth,
		height: image.naturalHeight,
		aspect,
	});
	if (!crop) return { blob, cropped: false };

	const canvas = drawToCanvas({ source: image, width: crop.width, height: crop.height, crop });
	const type = blob.type === "image/jpeg" ? "image/jpeg" : "image/png";
	return {
		blob: await canvasToBlob({ canvas, type, quality: 0.95 }),
		cropped: true,
	};
}

/**
 * Crops an edited video back to the original's shape. Omni Flash only
 * returns 16:9 or 9:16, so other shapes need this to line up again.
 */
export async function fitVideoToAspect({
	blob,
	aspect,
	signal,
	onProgress,
}: {
	blob: Blob;
	aspect: number;
	signal: AbortSignal;
	onProgress: (progress: number) => void;
}): Promise<{ blob: Blob; cropped: boolean }> {
	const probe = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
	let width: number;
	let height: number;
	try {
		const track = await probe.getPrimaryVideoTrack();
		if (!track) throw new Error("Gemini's video has no picture.");
		width = await track.getDisplayWidth();
		height = await track.getDisplayHeight();
	} finally {
		probe.dispose();
	}

	const crop = getCoverCrop({ width, height, aspect });
	if (!crop) return { blob, cropped: false };

	const cropped = await runConversion({
		file: blob,
		video: {
			crop,
			width: even({ value: crop.width }),
			height: even({ value: crop.height }),
			fit: "fill",
		},
		signal,
		onProgress,
	});
	return { blob: cropped, cropped: true };
}
