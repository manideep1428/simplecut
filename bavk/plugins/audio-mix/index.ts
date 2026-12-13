import { z } from "zod";
import { join } from "node:path";
import { BUNDLED_PLUGIN_SKILLS } from "../../bundled-assets";
import { definePlugin } from "../../agent-plugins";
import type { AgentTool } from "../../gemini-agent-workflow";
import { editRange, rangeFields, rangeParameters, selectClip, toolError } from "../timeline";

const mix = z.object({
  ...rangeFields,
  operation: z.enum(["fade_in", "fade_out", "duck"]),
  source: z.enum(["audio", "video"]).optional(),
  reductionDb: z.number().min(1).max(48).optional(),
});

export const mixTool: AgentTool = {
  name: "mix_clip_audio",
  description: "Fade existing audio in or out, or duck it for a specified interval and restore it. Creates editable volume keyframes.",
  parameters: {
    type: "OBJECT",
    required: ["operation"],
    properties: {
      ...rangeParameters,
      operation: { type: "STRING", enum: mix.shape.operation.options },
      source: { type: "STRING", enum: ["audio", "video"], description: "Use audio for a separate music track or video for its embedded audio." },
      reductionDb: { type: "NUMBER", description: "Positive reduction for ducking only, 1 to 48 dB. Default 12." },
    },
  },
  async execute(args, context) {
    const parsed = mix.safeParse(args);
    if (!parsed.success) return toolError("Check the audio source, level, and timing.");
    const { clipIndex, operation, source, startSeconds, durationSeconds, reductionDb } = parsed.data;
    const duck = operation === "duck";
    if (duck && (startSeconds === undefined || durationSeconds === undefined)) {
      return toolError("Specify the start and duration of the interval to duck.");
    }
    const target = selectClip(context.timeline, clipIndex,
      clip => clip.type !== "image" && (!source || clip.type === source));
    if (!target || !target.canMix) return toolError("Select one unmuted audio or video clip to mix.");
    const duration = durationSeconds ?? Math.min(1, target.durationSeconds - (startSeconds ?? 0));
    const from = startSeconds ?? (operation === "fade_out" ? target.durationSeconds - duration : 0);
    const range = editRange(target.durationSeconds, from, duration);
    if (!range) return toolError("The audio edit must fit inside the selected clip.");
    const { start, end } = range;
    const ramp = Math.min(0.2, (end - start) / 4);
    const dip = -(reductionDb ?? 12);
    // Deltas in decibels relative to the clip's existing volume. -60 is the editor floor.
    const points = duck ? [
      { seconds: start, value: 0 }, { seconds: start + ramp, value: dip },
      { seconds: end - ramp, value: dip }, { seconds: end, value: 0 },
    ] : [
      { seconds: start, value: operation === "fade_in" ? -60 : 0 },
      { seconds: end, value: operation === "fade_in" ? 0 : -60 },
    ];
    return { success: true, version: 1, target, points, message: "Prepared editable volume keyframes." };
  },
};

export default definePlugin({
  name: "audio-mix",
  version: "1.0.0",
  description: "Non-destructive fades and timed ducking for existing timeline audio.",
  tools: [mixTool],
  skillsDir: import.meta.dir ? join(import.meta.dir, "skills") : undefined,
  bundledSkills: BUNDLED_PLUGIN_SKILLS["audio-mix"],
});
