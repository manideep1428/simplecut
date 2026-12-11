const THUMBNAIL_MAX_WIDTH = 1280;
const THUMBNAIL_MAX_HEIGHT = 720;
const DARK_CHANNEL_THRESHOLD = 14;
const SAMPLE_SIZE = 24;

export function thumbnailSize({
	width,
	height,
}: {
	width: number;
	height: number;
}): { width: number; height: number } {
	const aspectRatio = width / height;
	let targetWidth = width;
	let targetHeight = height;

	if (targetWidth > THUMBNAIL_MAX_WIDTH) {
		targetWidth = THUMBNAIL_MAX_WIDTH;
		targetHeight = Math.round(targetWidth / aspectRatio);
	}
	if (targetHeight > THUMBNAIL_MAX_HEIGHT) {
		targetHeight = THUMBNAIL_MAX_HEIGHT;
		targetWidth = Math.round(targetHeight * aspectRatio);
	}

	return { width: targetWidth, height: targetHeight };
}

/** Returns true if every sampled pixel on the canvas is nearly pure black. */
export function isCanvasBlankOrDark({
	canvas,
}: {
	canvas: HTMLCanvasElement;
}): boolean {
	if (typeof document === "undefined" || canvas.width <= 0 || canvas.height <= 0) {
		return true;
	}

	const probe = document.createElement("canvas");
	probe.width = Math.min(SAMPLE_SIZE, canvas.width);
	probe.height = Math.min(SAMPLE_SIZE, canvas.height);
	const ctx = probe.getContext("2d", { willReadFrequently: true });
	if (!ctx) return false;

	ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
	const { data } = ctx.getImageData(0, 0, probe.width, probe.height);
	for (let i = 0; i < data.length; i += 4) {
		const alpha = data[i + 3];
		if (alpha === 0) continue;
		if (
			data[i] > DARK_CHANNEL_THRESHOLD ||
			data[i + 1] > DARK_CHANNEL_THRESHOLD ||
			data[i + 2] > DARK_CHANNEL_THRESHOLD
		) {
			return false;
		}
	}
	return true;
}

export function renderCheckedThumbnailDataUrl({
	width,
	height,
	draw,
	quality = 0.8,
}: {
	width: number;
	height: number;
	draw: ({
		context,
		width,
		height,
	}: {
		context: CanvasRenderingContext2D;
		width: number;
		height: number;
	}) => void;
	quality?: number;
}): { dataUrl: string; isDark: boolean } {
	const size = thumbnailSize({ width, height });
	const canvas = document.createElement("canvas");
	canvas.width = size.width;
	canvas.height = size.height;
	const context = canvas.getContext("2d");

	if (!context) {
		throw new Error("Could not get canvas context");
	}

	draw({ context, width: size.width, height: size.height });
	return {
		dataUrl: canvas.toDataURL("image/jpeg", quality),
		isDark: isCanvasBlankOrDark({ canvas }),
	};
}

export function renderThumbnailDataUrl({
	width,
	height,
	draw,
}: {
	width: number;
	height: number;
	draw: ({
		context,
		width,
		height,
	}: {
		context: CanvasRenderingContext2D;
		width: number;
		height: number;
	}) => void;
}): string {
	return renderCheckedThumbnailDataUrl({ width, height, draw }).dataUrl;
}
