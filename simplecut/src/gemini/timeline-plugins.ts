import { z } from "zod";
import type { EditorCore } from "@/core";
import { resolveNumberAtTime } from "@/animation/values";
import { clampDb } from "@/timeline/audio-state";
import { VOLUME_DB_MIN } from "@/timeline/audio-constants";
import type { ElementRef, TimelineElement, TimelineTrack } from "@/timeline/types";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";

const targetSchema = z.object({
	sceneId: z.string().min(1),
	trackId: z.string().min(1),
	elementId: z.string().min(1),
	mediaId: z.string().min(1).optional(),
	type: z.enum(["image", "video", "audio"]),
	startSeconds: z.number().nonnegative(),
	durationSeconds: z.number().positive(),
});

type Clip = Omit<z.infer<typeof targetSchema>, "sceneId"> & {
	selected: boolean;
	atPlayhead: boolean;
	canMix: boolean;
};

export interface EditTimeline {
	sceneId: string;
	clips: Clip[];
}

function canMix(track: TimelineTrack, element: TimelineElement, hasAudio?: boolean) {
	return (element.type === "audio" ||
		(element.type === "video" && element.isSourceAudioEnabled !== false && hasAudio !== false)) &&
		"muted" in track && !track.muted && element.params.muted !== true;
}

// Capture at send time. Selection and playback may change while a job runs.
export function captureEditTimeline(
	editor: EditorCore,
	picked?: ElementRef | null,
): EditTimeline | undefined {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return;
	const playhead = editor.playback.getCurrentTime();
	const selection = picked ? [picked] : editor.selection.getSelectedElements();
	const audio = new Map(editor.media.getAssets().map(asset => [asset.id, asset.hasAudio]));
	const clips: Clip[] = [];
	for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
		if (track.type !== "video" && track.type !== "audio") continue;
		for (const el of track.elements) {
			if (el.duration <= 0) continue;
			clips.push({
				trackId: track.id,
				elementId: el.id,
				mediaId: "mediaId" in el ? el.mediaId : undefined,
				type: el.type,
				startSeconds: mediaTimeToSeconds({ time: el.startTime }),
				durationSeconds: mediaTimeToSeconds({ time: el.duration }),
				selected: selection.some(ref => ref.trackId === track.id && ref.elementId === el.id),
				atPlayhead: el.startTime <= playhead && playhead < el.startTime + el.duration,
				canMix: canMix(track, el, el.type === "video" ? audio.get(el.mediaId) : undefined),
			});
		}
	}
	// Bound the prompt size without silently truncating an ambiguous selection.
	const visible = clips.length <= 64 ? clips : clips.filter(clip => clip.selected || clip.atPlayhead);
	if (!visible.length || visible.length > 64) return;
	return { sceneId: scene.id, clips: visible };
}

const planSchema = z.object({
	success: z.literal(true),
	version: z.literal(1),
	target: targetSchema,
	points: z.array(z.object({
		seconds: z.number().nonnegative(),
		value: z.number(),
	})).min(2).max(4),
});

export type TimelinePluginTool = "animate_clip_zoom" | "mix_clip_audio";

export function applyTimelinePlugin(
	editor: EditorCore,
	tool: TimelinePluginTool,
	result: unknown,
) {
	const parsed = planSchema.safeParse(result);
	if (!parsed.success) throw new Error("The server returned invalid clip keyframes.");
	const { target, points } = parsed.data;
	if (editor.scenes.getActiveSceneOrNull()?.id !== target.sceneId) {
		if (editor.scenes.getScenes().some(scene => scene.id === target.sceneId)) return false;
		throw new Error("The scene was deleted before the clip edit could be applied.");
	}
	const item = editor.timeline.getElementsWithTracks({ elements: [target] })[0];
	const zoom = tool === "animate_clip_zoom";
	const asset = editor.media.getAssets().find(asset => asset.id === target.mediaId);
	if (!item || item.element.type !== target.type ||
		(target.mediaId && (!("mediaId" in item.element) || item.element.mediaId !== target.mediaId)) ||
		mediaTimeToSeconds({ time: item.element.duration }) !== target.durationSeconds ||
		mediaTimeToSeconds({ time: item.element.startTime }) !== target.startSeconds ||
		(zoom ? target.type === "audio" : !canMix(item.track, item.element, asset?.hasAudio))) {
		throw new Error("The clip changed while the edit was running. Select it and try again.");
	}

	const { element } = item;
	let lastTime = -1;
	const samples = points.map(({ seconds, value }) => {
		if (seconds > target.durationSeconds ||
			(zoom ? value < 1 || value > 3 : value < VOLUME_DB_MIN || value > 0)) {
			throw new Error("The keyframes are outside the clip or level limits.");
		}
		const time = mediaTimeFromSeconds({ seconds });
		if (time <= lastTime) throw new Error("The clip keyframes are out of order.");
		lastTime = time;
		return { time, value };
	});

	// Only these native channels are writable. One batch is one undo step.
	const paths = zoom ? (["transform.scaleX", "transform.scaleY"] as const) : (["volume"] as const);
	const keyframes = paths.flatMap(propertyPath => {
		const base = element.params[propertyPath];
		return samples.map(({ time, value }) => {
			const current = resolveNumberAtTime({
				baseValue: typeof base === "number" ? base : zoom ? 1 : 0,
				animations: element.animations,
				propertyPath,
				localTime: time,
			});
			return {
				trackId: target.trackId,
				elementId: target.elementId,
				propertyPath,
				time,
				value: zoom ? current * value : value === VOLUME_DB_MIN ? VOLUME_DB_MIN : clampDb(current + value),
				interpolation: "linear" as const,
			};
		});
	});
	editor.timeline.upsertKeyframes({ keyframes });
	return true;
}
