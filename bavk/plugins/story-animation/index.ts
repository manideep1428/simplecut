import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { definePlugin } from "../../agent-plugins";
import { BUNDLED_PLUGIN_SKILLS, BUNDLED_TEXT_ASSETS } from "../../bundled-assets";
import type { AgentTool } from "../../gemini-agent-workflow";
import { runSkillWorkspace } from "../e2b-sandbox/skill-workspace";

const scene = z.object({
  start: z.number().min(0).max(180),
  title: z.string().trim().min(1).max(36),
  caption: z.string().trim().max(72),
  motif: z.enum(["sunrise", "city", "climb", "orbit", "idea", "speaker"]),
  palette: z.enum(["paper", "midnight", "coral"]),
}).strict();
const scenes = z.array(scene).min(1).max(48);
const draft = z.object({ scenes }).strict();
const review = z.object({
  approved: z.boolean(), feedback: z.string().min(1).max(500),
  replacement: z.array(scene).max(48),
}).strict();

function schemaFor(model: z.ZodType) {
  const { $schema, ...schema } = z.toJSONSchema(model, { target: "draft-7" });
  return schema;
}

export function validateStoryboard(input: unknown, duration: number) {
  const plan = draft.parse(input);
  if (plan.scenes[0]!.start !== 0) throw new Error("Start the first scene at zero.");
  for (const [i, item] of plan.scenes.entries()) {
    const length = (plan.scenes[i + 1]?.start ?? duration) - item.start;
    if (length < 0.599 || length > 12.001) throw new Error("Scene " + (i + 1) + " needs a duration between 0.6 and 12 seconds.");
  }
  return plan;
}

const remote = "/workspace/in/";
const output = "/workspace/out/story.mp4";
const python = "if [ -x /workspace/html-venv/bin/python ]; then PY=/workspace/html-venv/bin/python; else PY=python3; fi; ";
const runScript = python + '"$PY" /workspace/in/render.py ';
const tool: AgentTool<{ brief: string }> = {
  name: "render_narrated_animation",
  description: "Make a finished 2D animated MP4 from a voice recording. Inspects speech, draws and reviews the storyboard, then renders and checks picture and sound in one E2B workspace. Supports 1–180 seconds.",
  requiresMedia: "audio",
  parameters: {
    type: "OBJECT",
    properties: { brief: { type: "string", description: "Creative direction for the animation. No paths or commands." } },
    required: ["brief"],
  },
  async execute(args, ctx) {
    const skill = ctx.skills?.find(s => s.name === "narrated-animation" && s.source === "plugin:story-animation");
    const script = BUNDLED_TEXT_ASSETS["story-animation/render.py"];
    const decide = ctx.decide;
    if (!skill?.references?.["storyboard.md"] || !script || !decide) {
      throw new Error("Animation instructions, renderer or visual review are unavailable.");
    }
    if (!ctx.targetAudioPath || !existsSync(ctx.targetAudioPath)) throw new Error("Attach the narration first.");
    const brief = z.string().trim().min(1).max(2000).parse(args.brief);
    const videoFilename = "animation_" + ctx.recordId + ".mp4";
    const localPath = join(ctx.videoDir, videoFilename);
    const progress = (step: string, current: number) => {
      ctx.abortSignal?.throwIfAborted();
      ctx.onProgress?.({ step, current, total: 6 });
    };
    let verified: { duration: number; scenes: number; bytes: number } | undefined;
    let stage = "inspecting the recording";
    progress("Checking the narration", 1);
    // envd versions before 0.5.7 cannot stage a ReadStream. Keep this small
    // enough to leave headroom for the Worker, contact sheet and encoded MP4.
    if (statSync(ctx.targetAudioPath).size > 18 * 1024 * 1024) {
      throw new Error("Use an MP3 under 18 MB for a narrated animation.");
    }
    const result = await runSkillWorkspace({
      skill,
      inputs: [
        { content: await readFile(ctx.targetAudioPath), remotePath: remote + "voice" },
        { content: script, remotePath: remote + "render.py" },
      ],
      commands: [], requiresFfmpeg: true, signal: ctx.abortSignal,
      timeoutMs: 900000,
      outputs: [{ remotePath: output, localPath }],
      async interact({ files, commands }) {
        async function run(action: "inspect" | "preview" | "render" | "verify") {
          ctx.abortSignal?.throwIfAborted();
          const response = await commands.run(runScript + action, { timeoutMs: 840000, requestTimeoutMs: 850000 });
          if (response.exitCode !== 0) throw new Error("Animation " + action + " failed.");
          return response.stdout.trim();
        }
        const seconds = Number(await run("inspect"));
        if (!Number.isFinite(seconds) || seconds < 1 || seconds > 180) {
          stage = "checking duration. Use a recording between 1 and 180 seconds";
          throw new Error("Unsupported narration duration.");
        }
        const info = "Duration " + seconds + " seconds. Creative direction " + JSON.stringify(brief);
        stage = "timing the storyboard";
        progress("Matching scenes to " + seconds.toFixed(1) + " seconds of speech", 2);
        const makePlan = async (correction = "") => validateStoryboard(await decide({
          task: info + ". Listen to the attached audio. Write the complete illustrated storyboard. " + correction,
          schema: schemaFor(draft),
        }), seconds);
        let plan;
        try {
          plan = await makePlan();
        } catch (error) {
          ctx.abortSignal?.throwIfAborted();
          if (!(error instanceof z.ZodError) && !(error instanceof Error && /^(Scene |Start the first)/.test(error.message))) throw error;
          plan = await makePlan("Correct the sequence and cover the exact duration. " + error.message.slice(0, 300));
        }
        stage = "reviewing scene previews";
        for (let pass = 0; pass < 2; pass++) {
          progress(pass ? "Checking revised scenes" : "Reviewing the illustrated storyboard", 3 + pass);
          await files.write(remote + "story.json", JSON.stringify(plan));
          await run("preview");
          const preview = await files.read("/workspace/out/preview.png", { format: "bytes" });
          if (preview.length < 100 || preview.length > 4_000_000 || Buffer.from(preview.subarray(1, 4)).toString() !== "PNG") {
            throw new Error("Invalid scene preview.");
          }
          const verdict = review.parse(await decide({
            task: info + ". Inspect this contact sheet against the narration and storyboard. Return approved=true and an empty replacement only if ready. Otherwise give feedback and all corrected scenes. " + JSON.stringify(plan),
            schema: schemaFor(review), preview,
          }));
          if (verdict.approved && !verdict.replacement.length) break;
          if (pass) throw new Error("Revised storyboard did not pass review.");
          plan = validateStoryboard({ scenes: verdict.replacement }, seconds);
        }
        stage = "rendering the video";
        progress("Rendering the approved storyboard with the original voice", 5);
        await run("render");
        stage = "checking the rendered picture and audio";
        progress("Verifying the video, audio and timing", 6);
        const report = z.object({
          duration: z.number().positive(), video: z.literal("h264"), audio: z.literal("aac"),
          width: z.literal(1280), height: z.literal(720), bytes: z.number().int().positive().max(32 * 1024 * 1024),
        }).parse(JSON.parse(await run("verify")));
        if (Math.abs(report.duration - seconds) > 0.2) throw new Error("Narration timing mismatch.");
        verified = { duration: report.duration, scenes: plan.scenes.length, bytes: report.bytes };
        stage = "retrieving the finished video";
      },
    });
    if (result.errorCode === "missing_api_key") throw new Error("The animation service is not configured on this server.");
    if (!result.success && /certificate/i.test(result.error ?? "")) {
      throw new Error("Animation stopped because the rendering service certificate could not be verified.");
    }
    if (!result.success || !verified || !existsSync(localPath) || statSync(localPath).size !== verified.bytes) {
      throw new Error("Animation failed while " + stage + ". No verified video was returned.");
    }
    return {
      success: true, videoFilename, durationSeconds: verified.duration, sceneCount: verified.scenes,
      streamUrl: "/api/stream/video/" + videoFilename,
      message: "Rendered and verified a " + verified.duration.toFixed(1) + "s animated video with " +
        verified.scenes + (verified.scenes === 1 ? " scene" : " scenes") + " and your original narration.",
    };
  },
};

const dir = typeof import.meta.dir === "string" ? join(import.meta.dir, "skills") : "";
export default definePlugin({
  name: "story-animation", version: "1.0.0",
  description: "Illustrate a recording as a finished animated explainer.",
  rules: "Use the actual narration for timing. Inspect the contact sheet before rendering. A storyboard or preview alone is never a finished film.",
  tools: [tool], ...(dir && existsSync(dir) ? { skillsDir: dir } : {}),
  bundledSkills: BUNDLED_PLUGIN_SKILLS["story-animation"],
});
