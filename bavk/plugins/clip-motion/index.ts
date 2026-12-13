import { z } from "zod";
import { join } from "node:path";
import { BUNDLED_PLUGIN_SKILLS } from "../../bundled-assets";
import { definePlugin } from "../../agent-plugins";
import type { AgentTool } from "../../gemini-agent-workflow";
import { editRange, rangeFields, rangeParameters, selectClip, toolError } from "../timeline";

const zoom = z.object({
  ...rangeFields,
  motion: z.enum(["push_in", "pull_out", "punch_in"]),
  factor: z.number().min(1.01).max(3).optional(),
});

export const zoomTool: AgentTool = {
  name: "animate_clip_zoom",
  description: "Create editable scale keyframes on a timeline video or image. Push in, pull out or briefly punch in and return.",
  parameters: {
    type: "OBJECT",
    required: ["motion"],
    properties: {
      ...rangeParameters,
      motion: { type: "STRING", enum: zoom.shape.motion.options },
      factor: { type: "NUMBER", description: "Relative peak scale, 1.01 to 3. Use 1.12 for a subtle zoom." },
    },
  },
  async execute(args, context) {
    const parsed = zoom.safeParse(args);
    if (!parsed.success) return toolError("Check the zoom direction, scale factor, and timing.");
    const { clipIndex, motion, startSeconds = 0, durationSeconds, factor } = parsed.data;
    const target = selectClip(context.timeline, clipIndex, clip => clip.type !== "audio");
    if (!target) return toolError("Select one video or image on the timeline to zoom.");
    const punch = motion === "punch_in";
    const remaining = target.durationSeconds - startSeconds;
    const range = editRange(target.durationSeconds, startSeconds,
      durationSeconds ?? (punch ? Math.min(0.8, remaining) : remaining));
    if (!range) return toolError("The zoom must fit inside the selected clip.");
    const { start, end } = range;
    const peak = factor ?? (punch ? 1.25 : 1.12);
    const ramp = Math.min(0.15, (end - start) / 4);
    const points = punch ? [
      { seconds: start, value: 1 }, { seconds: start + ramp, value: peak },
      { seconds: end - ramp, value: peak }, { seconds: end, value: 1 },
    ] : [
      { seconds: start, value: motion === "push_in" ? 1 : peak },
      { seconds: end, value: motion === "push_in" ? peak : 1 },
    ];
    return { success: true, version: 1, target, points, message: "Prepared editable zoom keyframes." };
  },
};

export default definePlugin({
  name: "clip-motion",
  version: "1.0.0",
  description: "Non-destructive zooms and emphasis on timeline clips.",
  tools: [zoomTool],
  skillsDir: import.meta.dir ? join(import.meta.dir, "skills") : undefined,
  bundledSkills: BUNDLED_PLUGIN_SKILLS["clip-motion"],
});
