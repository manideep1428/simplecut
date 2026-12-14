import { resolveMediaSource } from "@/lib/bavk-client";
import type { SceneTracks } from "@/timeline";
import { isCanvasBlankOrDark, renderCheckedThumbnailDataUrl } from "./thumbnail";

const VIDEO_EXT_PATTERN = /\.(mp4|mov|webm|mkv|avi|m4v|3gp|wmv|flv|mpeg|mpg)(\?|#|$)/i;
const VIDEO_CAPTURE_TIMEOUT_MS = 10_000;

export interface BackendMediaCandidate {
	mediaId?: string;
	mediaType?: string;
	filename?: string;
	title?: string;
	mimeType?: string;
	cdnUrl?: string;
	proxyUrl?: string;
	proxy720Url?: string;
	originalUrl?: string;
	streamUrl?: string;
}

export interface TimelineVisualWindow {
	type: "video" | "image";
	startTime: number;
	duration: number;
}

/**
 * Pick candidate seek timestamps (in seconds) within a video clip:
 * attempt 0 targets the first frame, later attempts pick a non-black sample or
 * random frame inside the first 75% of the video so fade-ins never yield a
 * solid-black banner.
 */
export function pickVideoThumbnailTime({
	duration,
	attempt,
	randomFn = Math.random,
}: {
	duration: number;
	attempt: number;
	randomFn?: () => number;
}): number {
	if (!Number.isFinite(duration) || duration <= 0.05) {
		return 0;
	}
	const safeMax = Math.max(0, duration - 0.05);
	if (attempt <= 0) {
		return 0;
	}
	if (attempt === 1) {
		return Math.min(safeMax, Math.min(1, duration * 0.25));
	}
	if (attempt === 2) {
		const ratio = 0.1 + Math.max(0, Math.min(1, randomFn())) * 0.65;
		return Math.min(safeMax, duration * ratio);
	}
	return Math.min(safeMax, duration * 0.5);
}

/** Returns the earliest video (preferred) or image element window on the timeline. */
export function getFirstVisualElementWindow({
	tracks,
}: {
	tracks: SceneTracks | null | undefined;
}): TimelineVisualWindow | null {
	if (!tracks) return null;

	const visualCandidates: TimelineVisualWindow[] = [];
	const allTracks = [tracks.main, ...(tracks.overlay ?? [])];

	for (const track of allTracks) {
		for (const el of track.elements) {
			if (el.type === "video" || el.type === "image") {
				visualCandidates.push({
					type: el.type,
					startTime: Math.max(0, Number(el.startTime)),
					duration: Math.max(0, Number(el.duration)),
				});
			}
		}
	}

	if (visualCandidates.length === 0) return null;

	// Sort chronologically; prefer video over image at the same startTime.
	visualCandidates.sort((a, b) => {
		if (a.startTime !== b.startTime) return a.startTime - b.startTime;
		if (a.type !== b.type) return a.type === "video" ? -1 : 1;
		return 0;
	});

	return visualCandidates[0];
}

function isVideoRecord(record: BackendMediaCandidate): boolean {
	if (record.mediaType === "video") return true;
	if (record.mimeType?.startsWith("video/")) return true;
	return [
		record.filename,
		record.title,
		record.proxyUrl,
		record.proxy720Url,
		record.cdnUrl,
		record.originalUrl,
	].some((value) => typeof value === "string" && VIDEO_EXT_PATTERN.test(value));
}

/** Prioritize lightweight CORS-friendly MP4 URLs from a project's media list. */
export function getFirstVideoUrlCandidates({
	records,
}: {
	records: BackendMediaCandidate[];
}): string[] {
	const videoRecords = records.filter(isVideoRecord);
	const rawUrls: string[] = [];

	for (const rec of videoRecords) {
		for (const candidate of [
			rec.proxyUrl,
			rec.proxy720Url,
			rec.cdnUrl,
			rec.originalUrl,
			rec.streamUrl,
		]) {
			if (typeof candidate === "string" && candidate.trim().length > 0) {
				rawUrls.push(candidate.trim());
			}
		}
	}

	const unique = [...new Set(rawUrls)];
	// Prefer URLs ending with a known video extension first so Bunny Pull Zone
	// serves Access-Control-Allow-Origin: * cleanly for canvas readback.
	return unique.sort((a, b) => {
		const aHasExt = VIDEO_EXT_PATTERN.test(a) ? 0 : 1;
		const bHasExt = VIDEO_EXT_PATTERN.test(b) ? 0 : 1;
		return aHasExt - bHasExt;
	});
}

/** Check whether an existing thumbnail URL is missing or decodes to solid black. */
export async function isBlankThumbnailDataUrl(
	dataUrl: string | undefined,
): Promise<boolean> {
	if (!dataUrl || !dataUrl.trim()) return true;
	if (typeof document === "undefined" || typeof Image === "undefined") {
		return false;
	}

	return new Promise<boolean>((resolve) => {
		const img = new Image();
		if (!dataUrl.startsWith("data:")) {
			img.crossOrigin = "anonymous";
		}
		img.onload = () => {
			if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
				resolve(true);
				return;
			}
			try {
				const canvas = document.createElement("canvas");
				canvas.width = Math.min(64, img.naturalWidth);
				canvas.height = Math.min(64, img.naturalHeight);
				const ctx = canvas.getContext("2d");
				if (!ctx) {
					resolve(false);
					return;
				}
				ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
				resolve(isCanvasBlankOrDark({ canvas }));
			} catch {
				// Tainted external image: assume it's a valid visual rather than blank.
				resolve(false);
			}
		};
		img.onerror = () => resolve(true);
		img.src = dataUrl;
	});
}

function seekVideoElement(video: HTMLVideoElement, time: number): Promise<void> {
	return new Promise((resolve, reject) => {
		const clamped = Number.isFinite(video.duration) && video.duration > 0
			? Math.max(0, Math.min(time, Math.max(0, video.duration - 0.05)))
			: 0;
		if (Math.abs(video.currentTime - clamped) < 0.02 && video.readyState >= 2) {
			resolve();
			return;
		}
		const onSeeked = () => {
			cleanup();
			resolve();
		};
		const onError = () => {
			cleanup();
			reject(new Error("Video seek failed"));
		};
		const cleanup = () => {
			video.removeEventListener("seeked", onSeeked);
			video.removeEventListener("error", onError);
		};
		video.addEventListener("seeked", onSeeked, { once: true });
		video.addEventListener("error", onError, { once: true });
		video.currentTime = clamped;
	});
}

/**
 * Decode a video URL in a hidden `<video crossOrigin="anonymous">` element and
 * extract the first frame (or a non-black sampled/random frame if frame 0 is black).
 */
export async function captureVideoFrameFromUrl({
	videoUrl,
}: {
	videoUrl: string;
}): Promise<{ dataUrl: string | null; corsBlocked: boolean }> {
	if (typeof document === "undefined" || !videoUrl) {
		return { dataUrl: null, corsBlocked: false };
	}

	const video = document.createElement("video");
	video.crossOrigin = "anonymous";
	video.preload = "auto";
	video.muted = true;
	video.playsInline = true;

	let release: (() => void) | undefined;
	let timeoutId: ReturnType<typeof setTimeout> | null = null;
	try {
		const source = await resolveMediaSource(videoUrl);
		release = source.release;
		await new Promise<void>((resolve, reject) => {
			timeoutId = setTimeout(
				() => reject(new Error("Timed out loading video frame")),
				VIDEO_CAPTURE_TIMEOUT_MS,
			);
			video.addEventListener("loadeddata", () => resolve(), { once: true });
			video.addEventListener(
				"error",
				() => reject(new Error("Failed to load video URL")),
				{ once: true },
			);
			video.src = source.src;
		});

		const width = video.videoWidth || 640;
		const height = video.videoHeight || 360;
		const duration = Number.isFinite(video.duration) ? video.duration : 0;

		let fallbackDataUrl: string | null = null;
		for (let attempt = 0; attempt < 3; attempt++) {
			if (attempt > 0 && duration <= 0.15) break;
			if (attempt > 0) {
				const targetTime = pickVideoThumbnailTime({ duration, attempt });
				await seekVideoElement(video, targetTime);
			}
			const rendered = renderCheckedThumbnailDataUrl({
				width,
				height,
				draw: ({ context, width: targetW, height: targetH }) => {
					context.drawImage(video, 0, 0, targetW, targetH);
				},
			});
			fallbackDataUrl ??= rendered.dataUrl;
			if (!rendered.isDark) {
				return { dataUrl: rendered.dataUrl, corsBlocked: false };
			}
		}

		return { dataUrl: fallbackDataUrl, corsBlocked: false };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		const corsBlocked =
			err instanceof DOMException && err.name === "SecurityError" ||
			/tainted|SecurityError|cross-origin/i.test(message);
		return { dataUrl: null, corsBlocked };
	} finally {
		if (timeoutId) clearTimeout(timeoutId);
		video.pause();
		video.removeAttribute("src");
		release?.();
		video.load();
	}
}
