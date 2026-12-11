import type { TimelineTrack } from "@/timeline/types";
import type { SubtitleCue } from "./types";

export function isCaptionOrSubtitleTrack(
	track: TimelineTrack,
	captionsTrackId?: string,
): boolean {
	if (track.type !== "text") return false;
	if (captionsTrackId && track.id === captionsTrackId) return true;
	if (track.name === "Captions" || track.name === "Subtitles") return true;
	if (
		track.elements.some(
			(el) => el.type === "text" && Boolean(el.captionChunkId),
		)
	) {
		return true;
	}
	return (
		track.elements.length > 0 &&
		track.elements.every(
			(el) => el.type === "text" && /^Caption \d+$/.test(el.name),
		)
	);
}

export function normalizeSubtitleCues(captions: SubtitleCue[]): SubtitleCue[] {
	const cleaned = captions
		.map((c) => ({
			...c,
			startTime: Math.max(0, Number.isFinite(c.startTime) ? c.startTime : 0),
			duration: Math.max(0.15, Number.isFinite(c.duration) ? c.duration : 2),
			text: (c.text || "").trim(),
		}))
		.filter((c) => c.text.length > 0)
		.sort((a, b) => a.startTime - b.startTime);

	for (let i = 0; i < cleaned.length - 1; i++) {
		const curr = cleaned[i]!;
		const next = cleaned[i + 1]!;
		const currEnd = curr.startTime + curr.duration;
		if (currEnd > next.startTime) {
			const available = next.startTime - curr.startTime;
			if (available >= 0.15) {
				curr.duration = available;
			} else {
				curr.duration = 0.15;
				next.startTime = curr.startTime + 0.15;
			}
		}
	}

	return cleaned;
}
