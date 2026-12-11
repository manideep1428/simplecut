import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from "mediabunny";
import { getElementLocalTime, resolveAnimationPathValueAtTime } from "@/animation";
import { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { getElementParams, readElementParamValue } from "@/params/registry";
import {
	type ElementBounds,
	type ElementWithBounds,
	getCornerPosition,
	getVisibleElementsWithBounds,
} from "@/preview/element-bounds";
import { getHitElements } from "@/preview/hit-test";
import { getSourceTimeAtClipTime } from "@/retime";
import type { TimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import {
	type MediaTime,
	TICKS_PER_SECOND,
	mediaTimeToSeconds,
	roundFrameTime,
	roundMediaTime,
} from "@/wasm";
import { GEMINI_VIDEO_EDIT_MAX_SECONDS } from "../constants";
import { formatClock } from "../media";
import {
	GEMINI_EDIT_ELEMENT_TYPES,
	type GeminiEditArea,
	type GeminiEditElementType,
	type GeminiEditProperty,
} from "../protocol";
import type {
	GeminiCanvasPick,
	GeminiEditTarget,
	GeminiEditVideoRange,
} from "./types";

export type { GeminiCanvasPick };

/** Longest side of the frames sent to the planner. */
const FRAME_MAX_SIDE = 1536;
const CONTEXT_MAX_SIDE = 1280;
const THUMBNAIL_MAX_SIDE = 200;
/** Footage larger than this is scaled down before it goes to Gemini. */
export const GEMINI_EDIT_VIDEO_MAX_SIDE = 1920;
const MARK_COLOR = "#ff1f1f";
const OUTLINE_COLOR = "#3b82f6";
/** A box is drawn around an element when this share of the element is inside… */
const BOXED_ELEMENT_SHARE = 0.6;
/** …and the element fills at least this share of the box. */
const BOXED_FILL_SHARE = 0.25;
/** A box marks an area of an element when this share of the box lies on it. */
const BOX_ON_ELEMENT_SHARE = 0.6;

const ELEMENT_TYPE_LABELS: Record<GeminiEditElementType, string> = {
	video: "Video",
	image: "Image",
	text: "Text",
	sticker: "Sticker",
	graphic: "Graphic",
};

const EDITABLE_TYPES: ReadonlySet<string> = new Set(GEMINI_EDIT_ELEMENT_TYPES);

export function isEditableElementType(
	type: string,
): type is GeminiEditElementType {
	return EDITABLE_TYPES.has(type);
}

/** For example "Video · Interview take 2". */
export function getElementLabel({
	element,
}: {
	element: TimelineElement;
}): string {
	const type = isEditableElementType(element.type)
		? ELEMENT_TYPE_LABELS[element.type]
		: element.type;
	return `${type} · ${element.name}`;
}

/** Elements on screen at the playhead that Gemini can edit, topmost last. */
export function getEditableElementsAtPlayhead(): ElementWithBounds[] {
	const editor = EditorCore.getInstance();
	const scene = editor.scenes.getActiveSceneOrNull();
	const project = editor.project.getActiveOrNull();
	if (!scene || !project) return [];

	return getVisibleElementsWithBounds({
		tracks: scene.tracks,
		currentTime: editor.playback.getCurrentTime(),
		canvasSize: project.settings.canvasSize,
		mediaAssets: editor.media.getAssets(),
	}).filter((entry) => isEditableElementType(entry.element.type));
}

type AxisBox = { left: number; top: number; right: number; bottom: number };

function getAreaOf({ box }: { box: AxisBox }): number {
	return Math.max(1, (box.right - box.left) * (box.bottom - box.top));
}

function getOverlapArea({ a, b }: { a: AxisBox; b: AxisBox }): number {
	return (
		Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
		Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
	);
}

/**
 * Editable elements under a pick, best match first, then the others it
 * touches, topmost first, so the person can switch when elements overlap.
 *
 * A click takes the topmost element under it. A box takes, in order: an
 * element it was drawn around (mostly inside the box and filling a good part
 * of it), the topmost element under its center that holds most of the box
 * (an area inside a picture), the topmost element under its center, and the
 * element it overlaps most.
 */
export function rankPickedElements({
	elements,
	pick,
}: {
	elements: ElementWithBounds[];
	pick: Exclude<GeminiCanvasPick, { kind: "whole" }>;
}): ElementWithBounds[] {
	const center =
		pick.kind === "point"
			? pick
			: { x: pick.x + pick.width / 2, y: pick.y + pick.height / 2 };
	const hits = getHitElements({
		canvasX: center.x,
		canvasY: center.y,
		elementsWithBounds: elements,
	});
	if (pick.kind === "point") return hits;

	const box = {
		left: pick.x,
		top: pick.y,
		right: pick.x + pick.width,
		bottom: pick.y + pick.height,
	};
	const boxArea = getAreaOf({ box });
	// `elements` is in drawing order, so reversed it is topmost first.
	const measured = [...elements].reverse().map((entry) => {
		const bounds = getAxisAlignedBox({ bounds: entry.bounds });
		const overlap = getOverlapArea({ a: bounds, b: box });
		return {
			entry,
			overlap,
			elementShare: overlap / getAreaOf({ box: bounds }),
			boxShare: overlap / boxArea,
		};
	});
	const boxShareOf = (entry: ElementWithBounds) =>
		measured.find((item) => item.entry === entry)?.boxShare ?? 0;

	const best =
		measured.find(
			(item) =>
				item.elementShare >= BOXED_ELEMENT_SHARE && item.boxShare >= BOXED_FILL_SHARE,
		)?.entry ??
		hits.find((hit) => boxShareOf(hit) >= BOX_ON_ELEMENT_SHARE) ??
		hits[0] ??
		measured
			.filter((item) => item.overlap > 0)
			.reduce<(typeof measured)[number] | null>(
				(most, item) => (!most || item.overlap > most.overlap ? item : most),
				null,
			)?.entry;
	if (!best) return [];

	return [
		best,
		...measured
			.filter((item) => item.entry !== best && item.overlap > 0)
			.map((item) => item.entry),
	];
}

/** The editable element a click or box picks, or null when there is none. */
export function findPickedElement({
	elements,
	pick,
}: {
	elements: ElementWithBounds[];
	pick: Exclude<GeminiCanvasPick, { kind: "whole" }>;
}): ElementWithBounds | null {
	return rankPickedElements({ elements, pick })[0] ?? null;
}

function getCorners({ bounds }: { bounds: ElementBounds }) {
	return (["top-left", "top-right", "bottom-right", "bottom-left"] as const).map(
		(corner) => getCornerPosition({ bounds, corner }),
	);
}

function getAxisAlignedBox({ bounds }: { bounds: ElementBounds }): AxisBox {
	const corners = getCorners({ bounds });
	const xs = corners.map((corner) => corner.x);
	const ys = corners.map((corner) => corner.y);
	return {
		left: Math.min(...xs),
		top: Math.min(...ys),
		right: Math.max(...xs),
		bottom: Math.max(...ys),
	};
}

/** Canvas point → 0..1 position inside the element, undoing its rotation. */
function toElementPoint({
	bounds,
	x,
	y,
}: {
	bounds: ElementBounds;
	x: number;
	y: number;
}): { u: number; v: number } {
	const angle = (-bounds.rotation * Math.PI) / 180;
	const dx = x - bounds.cx;
	const dy = y - bounds.cy;
	const localX = dx * Math.cos(angle) - dy * Math.sin(angle);
	const localY = dx * Math.sin(angle) + dy * Math.cos(angle);
	const clamp = (value: number) => Math.min(1, Math.max(0, value));
	return {
		u: clamp(localX / Math.max(1, bounds.width) + 0.5),
		v: clamp(localY / Math.max(1, bounds.height) + 0.5),
	};
}

export function toElementArea({
	bounds,
	pick,
}: {
	bounds: ElementBounds;
	pick: GeminiCanvasPick;
}): GeminiEditArea {
	if (pick.kind === "whole") return { kind: "whole" };
	if (pick.kind === "point") {
		const { u, v } = toElementPoint({ bounds, x: pick.x, y: pick.y });
		return { kind: "point", x: u, y: v };
	}

	const corners = [
		{ x: pick.x, y: pick.y },
		{ x: pick.x + pick.width, y: pick.y },
		{ x: pick.x, y: pick.y + pick.height },
		{ x: pick.x + pick.width, y: pick.y + pick.height },
	].map((corner) => toElementPoint({ bounds, ...corner }));
	const left = Math.min(...corners.map((corner) => corner.u));
	const right = Math.max(...corners.map((corner) => corner.u));
	const top = Math.min(...corners.map((corner) => corner.v));
	const bottom = Math.max(...corners.map((corner) => corner.v));

	if (right - left >= 0.95 && bottom - top >= 0.95) return { kind: "whole" };
	if (right - left < 0.01 || bottom - top < 0.01) {
		return { kind: "point", x: (left + right) / 2, y: (top + bottom) / 2 };
	}
	return { kind: "box", x: left, y: top, width: right - left, height: bottom - top };
}

function describeArea({
	area,
	elementType,
}: {
	area: GeminiEditArea;
	elementType: GeminiEditElementType;
}): string {
	if (area.kind === "point") return "Point";
	if (area.kind === "box") return "Area";
	return elementType === "video" ? "Whole frame" : "Whole";
}

export function formatTimelineRange({
	start,
	end,
}: {
	start: MediaTime;
	end: MediaTime;
}): string {
	return `${formatClock({ seconds: mediaTimeToSeconds({ time: start }) })}–${formatClock({ seconds: mediaTimeToSeconds({ time: end }) })}`;
}

/** Element timing and media; media edits only apply while this is unchanged. */
export function getElementFingerprint({
	element,
}: {
	element: TimelineElement;
}): string {
	return JSON.stringify({
		startTime: element.startTime,
		duration: element.duration,
		trimStart: element.trimStart,
		trimEnd: element.trimEnd,
		mediaId: "mediaId" in element ? element.mediaId : null,
		rate: element.type === "video" ? (element.retime?.rate ?? 1) : 1,
	});
}

function getFrameTicks(): number {
	const fps = EditorCore.getInstance().project.getActive().settings.fps;
	return (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
}

function roundToFrame({ time }: { time: number }): MediaTime {
	const fps = EditorCore.getInstance().project.getActive().settings.fps;
	return roundFrameTime({ time: roundMediaTime({ time }), fps });
}

/**
 * The segment of a clip Omni Flash edits: up to 10 s of source, centered on
 * `time` unless `start` is given, kept inside the clip.
 */
export function getVideoEditRange({
	element,
	time,
	start,
	sourceSize,
}: {
	element: Extract<TimelineElement, { type: "video" }>;
	time: MediaTime;
	start?: MediaTime;
	sourceSize?: { width: number; height: number };
}): GeminiEditVideoRange {
	const clipStart = element.startTime;
	const clipEnd = roundMediaTime({ time: element.startTime + element.duration });
	const rate = getSourceTimeAtClipTime({ clipTime: 1, retime: element.retime });
	const frameTicks = getFrameTicks();
	// Whole frames that fit in 10 s of source at this clip's speed.
	const maxLength = roundMediaTime({
		time:
			Math.floor((GEMINI_VIDEO_EDIT_MAX_SECONDS * TICKS_PER_SECOND) / rate / frameTicks) *
			frameTicks,
	});
	const length = Math.min(element.duration, maxLength);
	const requestedStart = start ?? time - length / 2;
	const latestStart = clipEnd - length;
	const clampedStart = Math.min(Math.max(requestedStart, clipStart), latestStart);
	let rangeStart: number = clipStart;
	// Splits land on frames, but never leave less than a frame of the clip
	// before or after the segment.
	if (length < element.duration && clampedStart > clipStart) {
		rangeStart = roundToFrame({ time: clampedStart });
		const leftAfter = clipEnd - (rangeStart + length);
		if (rangeStart - clipStart < frameTicks) {
			rangeStart = clipStart;
		} else if (leftAfter > 0 && leftAfter < frameTicks) {
			rangeStart = roundMediaTime({ time: rangeStart + frameTicks });
		}
	}
	const rangeEnd = roundMediaTime({
		time: Math.min(clipEnd, rangeStart + length),
	});

	return {
		clipStart,
		clipEnd,
		start: roundMediaTime({ time: rangeStart }),
		end: rangeEnd,
		maxLength,
		isCut: length < element.duration,
		isDownscaled:
			sourceSize !== undefined &&
			Math.max(sourceSize.width, sourceSize.height) > GEMINI_EDIT_VIDEO_MAX_SIDE,
	};
}

/** Source seconds of a timeline time inside a video clip. */
export function getSourceSecondsAt({
	element,
	time,
}: {
	element: TimelineElement;
	time: number;
}): number {
	const retime = element.type === "video" ? element.retime : undefined;
	return mediaTimeToSeconds({
		time: roundMediaTime({
			time:
				element.trimStart +
				getSourceTimeAtClipTime({ clipTime: time - element.startTime, retime }),
		}),
	});
}

function resolveParamValue({
	element,
	key,
	localTime,
	base,
}: {
	element: TimelineElement;
	key: string;
	localTime: number;
	base: number | string | boolean;
}): number | string | boolean {
	return resolveAnimationPathValueAtTime({
		animations: element.animations,
		propertyPath: key,
		localTime,
		fallbackValue: base,
	});
}

function captureProperties({
	element,
	localTime,
}: {
	element: TimelineElement;
	localTime: number;
}): GeminiEditProperty[] {
	return getElementParams({ element }).map((param) => {
		const base = readElementParamValue({ element, param }) ?? param.default;
		const property: GeminiEditProperty = {
			key: param.key,
			label: param.label,
			type: param.type,
			value: resolveParamValue({ element, key: param.key, localTime, base }),
		};
		if (param.type === "number") {
			property.min = param.min;
			if (param.max !== undefined) property.max = param.max;
		}
		if (param.type === "select") {
			property.options = param.options.map((option) => option.value);
		}
		return property;
	});
}

function createCanvas({ width, height }: { width: number; height: number }) {
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(width));
	canvas.height = Math.max(1, Math.round(height));
	const context = canvas.getContext("2d");
	if (!context) throw new Error("The browser couldn't create a canvas.");
	return { canvas, context };
}

function fitSize({
	width,
	height,
	maxSide,
}: {
	width: number;
	height: number;
	maxSide: number;
}): { width: number; height: number; scale: number } {
	const scale = Math.min(1, maxSide / Math.max(width, height));
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
		scale,
	};
}

export async function canvasToBlob({
	canvas,
	type,
	quality,
}: {
	canvas: HTMLCanvasElement;
	type: string;
	quality?: number;
}): Promise<Blob> {
	const blob = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob(resolve, type, quality),
	);
	if (!blob) throw new Error("Couldn't encode the picture.");
	return blob;
}

function blobToDataUrl({ blob }: { blob: Blob }): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error ?? new Error("Couldn't read the picture."));
		reader.readAsDataURL(blob);
	});
}

async function toBase64Jpeg({ canvas }: { canvas: HTMLCanvasElement }): Promise<string> {
	const blob = await canvasToBlob({ canvas, type: "image/jpeg", quality: 0.85 });
	const dataUrl = await blobToDataUrl({ blob });
	return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

async function toThumbnail({
	source,
	crop,
}: {
	source: HTMLCanvasElement;
	crop?: { left: number; top: number; width: number; height: number };
}): Promise<string> {
	const region = crop ?? { left: 0, top: 0, width: source.width, height: source.height };
	const size = fitSize({ ...region, maxSide: THUMBNAIL_MAX_SIDE });
	const { canvas, context } = createCanvas(size);
	context.drawImage(
		source,
		region.left,
		region.top,
		region.width,
		region.height,
		0,
		0,
		size.width,
		size.height,
	);
	const blob = await canvasToBlob({ canvas, type: "image/jpeg", quality: 0.8 });
	return blobToDataUrl({ blob });
}

/** Red circle around a point or rectangle around a box, in canvas pixels. */
function drawMark({
	context,
	mark,
	size,
}: {
	context: CanvasRenderingContext2D;
	mark: Exclude<GeminiCanvasPick, { kind: "whole" }>;
	size: { width: number; height: number };
}) {
	const longSide = Math.max(size.width, size.height);
	context.save();
	context.strokeStyle = MARK_COLOR;
	context.lineWidth = Math.max(3, longSide * 0.005);
	context.shadowColor = "rgba(0, 0, 0, 0.6)";
	context.shadowBlur = context.lineWidth;
	context.beginPath();
	if (mark.kind === "point") {
		const radius = Math.max(12, Math.min(size.width, size.height) * 0.05);
		context.arc(mark.x, mark.y, radius, 0, Math.PI * 2);
	} else {
		context.rect(mark.x, mark.y, mark.width, mark.height);
	}
	context.stroke();
	context.restore();
}

function areaToPixels({
	area,
	width,
	height,
}: {
	area: GeminiEditArea;
	width: number;
	height: number;
}): Exclude<GeminiCanvasPick, { kind: "whole" }> | null {
	if (area.kind === "point") return { kind: "point", x: area.x * width, y: area.y * height };
	if (area.kind === "box") {
		return {
			kind: "box",
			x: area.x * width,
			y: area.y * height,
			width: area.width * width,
			height: area.height * height,
		};
	}
	return null;
}

async function loadImageElement({ blob }: { blob: Blob }): Promise<HTMLImageElement> {
	const url = URL.createObjectURL(blob);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return image;
	} finally {
		// Decoded images keep their pixels after the URL is released.
		URL.revokeObjectURL(url);
	}
}

/** The source image with the picked area marked. */
async function captureImageFrame({
	asset,
	area,
}: {
	asset: MediaAsset;
	area: GeminiEditArea;
}): Promise<{ canvas: HTMLCanvasElement; sourceSize: { width: number; height: number } }> {
	const image = await loadImageElement({ blob: asset.file });
	const sourceSize = {
		width: image.naturalWidth || asset.width || 1024,
		height: image.naturalHeight || asset.height || 1024,
	};
	const size = fitSize({ ...sourceSize, maxSide: FRAME_MAX_SIDE });
	const { canvas, context } = createCanvas(size);
	context.drawImage(image, 0, 0, size.width, size.height);
	const mark = areaToPixels({ area, ...size });
	if (mark) drawMark({ context, mark, size });
	return { canvas, sourceSize };
}

/** The clip's own frame at a source time, with the picked area marked. */
async function captureVideoFrame({
	asset,
	seconds,
	area,
}: {
	asset: MediaAsset;
	seconds: number;
	area: GeminiEditArea;
}): Promise<{ canvas: HTMLCanvasElement; sourceSize: { width: number; height: number } }> {
	const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error("The clip has no video track.");
		if (!(await track.canDecode())) {
			throw new Error("This browser can't decode the clip. Convert it to H.264 MP4 first.");
		}

		const sample = await new VideoSampleSink(track).getSample(seconds);
		if (!sample) throw new Error("Couldn't read the frame at the playhead.");
		try {
			const sourceSize = { width: sample.displayWidth, height: sample.displayHeight };
			const size = fitSize({ ...sourceSize, maxSide: FRAME_MAX_SIDE });
			const { canvas, context } = createCanvas(size);
			sample.draw(context, 0, 0, size.width, size.height);
			const mark = areaToPixels({ area, ...size });
			if (mark) drawMark({ context, mark, size });
			return { canvas, sourceSize };
		} finally {
			sample.close();
		}
	} finally {
		input.dispose();
	}
}

/** The editor frame at the playhead with the element outlined. */
async function captureCanvasFrame({
	bounds,
	pick,
}: {
	bounds: ElementBounds;
	pick: GeminiCanvasPick | null;
}): Promise<HTMLCanvasElement | null> {
	const editor = EditorCore.getInstance();
	const snapshot = await editor.renderer.createSnapshot();
	if (!snapshot.success) return null;

	const bitmap = await createImageBitmap(snapshot.blob);
	try {
		const size = fitSize({ width: bitmap.width, height: bitmap.height, maxSide: CONTEXT_MAX_SIDE });
		const { canvas, context } = createCanvas(size);
		context.drawImage(bitmap, 0, 0, size.width, size.height);
		context.scale(size.scale, size.scale);

		const corners = getCorners({ bounds });
		context.save();
		context.strokeStyle = OUTLINE_COLOR;
		context.lineWidth = Math.max(3, Math.max(bitmap.width, bitmap.height) * 0.004);
		context.beginPath();
		corners.forEach((corner, index) =>
			index === 0 ? context.moveTo(corner.x, corner.y) : context.lineTo(corner.x, corner.y),
		);
		context.closePath();
		context.stroke();
		context.restore();

		if (pick && pick.kind !== "whole") {
			drawMark({ context, mark: pick, size: { width: bitmap.width, height: bitmap.height } });
		}
		return canvas;
	} finally {
		bitmap.close();
	}
}

/**
 * Moves the playhead onto the element if it's elsewhere, so a whole-element
 * pick (from the timeline menu) shows a frame of it.
 */
export function seekIntoElement({
	trackId,
	elementId,
}: {
	trackId: string;
	elementId: string;
}): void {
	const editor = EditorCore.getInstance();
	const [entry] = editor.timeline.getElementsWithTracks({
		elements: [{ trackId, elementId }],
	});
	if (!entry) return;
	const { element } = entry;
	const time = editor.playback.getCurrentTime();
	if (time >= element.startTime && time < element.startTime + element.duration) return;
	editor.playback.pause();
	editor.playback.seek({
		time: roundToFrame({ time: element.startTime + element.duration / 2 }),
	});
}

/**
 * Captures everything Gemini needs about a picked element at the playhead:
 * the area in its own coordinates, marked frames, its properties and, for
 * long videos, the 10 s segment to edit.
 */
export async function captureEditTarget({
	trackId,
	elementId,
	pick,
	area: areaOverride,
	videoStart,
}: {
	trackId: string;
	elementId: string;
	pick: GeminiCanvasPick;
	/** Reuses an area picked earlier instead of converting `pick`. */
	area?: GeminiEditArea;
	/** Start of the video segment; centered on the playhead when omitted. */
	videoStart?: MediaTime;
}): Promise<GeminiEditTarget> {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActive();
	const time = editor.playback.getCurrentTime();
	const entry = getEditableElementsAtPlayhead().find(
		(candidate) => candidate.trackId === trackId && candidate.elementId === elementId,
	);
	if (!entry) {
		throw new Error("Move the playhead over a visible element to edit it.");
	}

	const { element, bounds } = entry;
	if (!isEditableElementType(element.type)) {
		throw new Error("Gemini can edit video, image, text, sticker and graphic elements.");
	}

	const area = areaOverride ?? toElementArea({ bounds, pick });
	const localTime = getElementLocalTime({
		timelineTime: time,
		elementStartTime: element.startTime,
		elementDuration: element.duration,
	});
	const asset =
		element.type === "video" || element.type === "image"
			? editor.media.getAssets().find((candidate) => candidate.id === element.mediaId)
			: undefined;
	if ((element.type === "video" || element.type === "image") && !asset) {
		throw new Error("The media for this clip is missing.");
	}

	let marked: { canvas: HTMLCanvasElement; sourceSize: { width: number; height: number } } | null =
		null;
	if (element.type === "image" && asset) {
		marked = await captureImageFrame({ asset, area });
	} else if (element.type === "video" && asset) {
		marked = await captureVideoFrame({
			asset,
			seconds: getSourceSecondsAt({ element, time }),
			area,
		});
	}

	const hasOwnPicture = marked !== null;
	const context = await captureCanvasFrame({
		bounds,
		pick: hasOwnPicture ? null : pick,
	}).catch(() => null);

	let thumbnail: string | undefined;
	if (marked) {
		thumbnail = await toThumbnail({ source: marked.canvas });
	} else if (context) {
		const box = getAxisAlignedBox({ bounds });
		const scale = context.width / project.settings.canvasSize.width;
		const padding = 24;
		const left = Math.max(0, (box.left - padding) * scale);
		const top = Math.max(0, (box.top - padding) * scale);
		const right = Math.min(context.width, (box.right + padding) * scale);
		const bottom = Math.min(context.height, (box.bottom + padding) * scale);
		if (right - left > 2 && bottom - top > 2) {
			thumbnail = await toThumbnail({
				source: context,
				crop: { left, top, width: right - left, height: bottom - top },
			});
		}
	}

	const video =
		element.type === "video"
			? getVideoEditRange({
					element,
					time,
					start: videoStart,
					sourceSize: marked?.sourceSize,
				})
			: undefined;

	return {
		id: generateUUID(),
		trackId,
		elementId,
		elementType: element.type,
		elementName: element.name,
		mediaId: asset?.id,
		time,
		area,
		markedFrame: marked ? await toBase64Jpeg({ canvas: marked.canvas }) : undefined,
		contextFrame: context ? await toBase64Jpeg({ canvas: context }) : undefined,
		thumbnail,
		properties: captureProperties({ element, localTime }),
		canvas: { ...project.settings.canvasSize },
		sourceSize: marked?.sourceSize,
		video,
		fingerprint: getElementFingerprint({ element }),
		label: getElementLabel({ element }),
		areaLabel: describeArea({ area, elementType: element.type }),
	};
}
