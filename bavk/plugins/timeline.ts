import { z } from "zod";

const id = z.string().min(1).max(160);
export const timelineSchema = z.object({
  sceneId: id,
  clips: z.array(z.object({
    trackId: id,
    elementId: id,
    mediaId: id.optional(),
    type: z.enum(["video", "image", "audio"]),
    startSeconds: z.number().nonnegative(),
    durationSeconds: z.number().positive(),
    selected: z.boolean(),
    atPlayhead: z.boolean(),
    canMix: z.boolean(),
  })).max(64),
});

export type EditTimeline = z.infer<typeof timelineSchema>;
type Clip = EditTimeline["clips"][number];

// Only the server resolves indices to stable editor IDs. Do not ask the model
// to generate track IDs, element IDs, property paths, or arbitrary commands.
export function describeTimeline(timeline: EditTimeline): string {
  const clips = timeline.clips.map(({ trackId, elementId, mediaId, ...clip }, index) => ({
    clipIndex: index + 1, ...clip,
  }));
  return "Timeline clips for animate_clip_zoom and mix_clip_audio. Omit clipIndex for the selection. " +
    "Use a listed index only for an explicit target. Tool times are relative to that clip's start. " +
    "Ask which clip to select if ambiguous.\n" + JSON.stringify(clips);
}

export const rangeFields = {
  clipIndex: z.number().int().min(1).max(64).optional(),
  startSeconds: z.number().nonnegative().optional(),
  durationSeconds: z.number().min(0.05).optional(),
};

export const rangeParameters = {
  clipIndex: { type: "INTEGER", description: "One-based index from the timeline list. Omit for the selected clip." },
  startSeconds: { type: "NUMBER", description: "Seconds from the beginning of the target clip." },
  durationSeconds: { type: "NUMBER", description: "Length of this edit in seconds, at least 0.05." },
};

export function selectClip(
  timeline: EditTimeline | undefined,
  clipIndex: number | undefined,
  compatible: (clip: Clip) => boolean,
) {
  if (!timeline) return;
  const choices = timeline.clips.filter((clip, i) =>
    compatible(clip) && (clipIndex === undefined || i + 1 === clipIndex));
  const selected = choices.filter(clip => clip.selected);
  const current = choices.filter(clip => clip.atPlayhead);
  const candidates = selected.length ? selected : current.length ? current : choices;
  if (candidates.length !== 1 || !candidates[0]) return;
  const { selected: _selected, atPlayhead: _atPlayhead, ...target } = candidates[0];
  return { sceneId: timeline.sceneId, ...target };
}

export function editRange(clipDuration: number, start: number, duration: number) {
  const end = start + duration;
  if (start < 0 || duration < 0.05 || end > clipDuration + 1e-6) return;
  return { start, end: Math.min(end, clipDuration) };
}

export function toolError(error: string) {
  // These tools only prepare keyframes. No editor mutation has occurred yet.
  return { success: false, error, retryable: true };
}
