import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { DecisionError } from "../../gemini-decision";
import { definePlugin } from "../../agent-plugins";
import { BUNDLED_PLUGIN_SKILLS, BUNDLED_TEXT_ASSETS } from "../../bundled-assets";
import type { AgentTool } from "../../gemini-agent-workflow";
import { runSkillWorkspace } from "../e2b-sandbox/skill-workspace";
import { shortVisual, hasSubject, shortTranscript } from "../2d-animations/scene";

const scene = z.object({
  start: z.number().min(0).max(180),
  title: z.string().trim().min(1).max(36),
  caption: z.string().trim().max(72),
  motif: z.enum(["sunrise", "city", "climb", "orbit", "idea", "speaker"]),
  palette: z.enum(["paper", "midnight", "coral"]),
}).strict();
const scenes = z.array(scene).min(1).max(48);
const draft = z.object({ scenes }).strict();
const visual = scene.omit({ start: true });
const inspection = z.object({
  duration: z.number().positive(),
  pauses: z.array(z.number().nonnegative()).max(1000),
});

// Aim for five seconds per beat. Bounded offsets keep even a long stretch
// without pauses in range, and prevent drift from accumulating across cuts.
export function speechWindows(seconds: number, pauses: number[]) {
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 180) throw new Error("Unsupported narration duration.");
  const count = Math.max(1, Math.round(seconds / 5));
  const spacing = seconds / count;
  const radius = Math.min(1.6, (spacing - 2) / 2);
  const starts = Array.from({ length: count }, (_, i) => {
    if (!i) return 0;
    const center = spacing * i;
    const nearby = pauses.filter(p => Math.abs(p - center) <= radius);
    const cut = nearby.sort((a, b) => Math.abs(a - center) - Math.abs(b - center))[0] ?? center;
    return Math.round(cut * 1000) / 1000;
  });
  return starts.map((start, i) => ({ start, end: starts[i + 1] ?? seconds }));
}

function reviewSchema(count: number, short: boolean) {
  const number = z.number().int().min(1).max(count);
  const change = short ? shortVisual.extend({ number }).refine(hasSubject) : visual.extend({ number });
  return z.object({
    approved: z.boolean(), feedback: z.string().trim().min(1).max(500),
    changes: z.array(change).max(count),
  }).strict().refine(({ approved, changes }) =>
    approved === (changes.length === 0) && new Set(changes.map(c => c.number)).size === changes.length);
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
const REUSED = "Reused from the last attempt";

const cue = z.object({ start: z.number(), text: z.string() });
const timedLine = z.object({ start: z.number(), end: z.number(), text: z.string(), cues: z.array(cue).optional() });
type TimedLine = z.infer<typeof timedLine>;

// A checkpoint is our own earlier output, but check it before trusting it in place of a stage.
function savedTranscript(value: unknown, count: number, short: boolean): TimedLine[] | undefined {
  const line = short ? timedLine.required({ cues: true }) : timedLine;
  const parsed = z.array(line).length(count).safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function savedPlan(value: unknown, windows: { start: number }[], short: boolean, seconds: number) {
  const parsed = z.object({
    scenes: z.array(short ? shortVisual.extend({ start: z.number() }).refine(hasSubject) : scene).length(windows.length),
  }).strict().safeParse(value);
  if (!parsed.success || parsed.data.scenes.some((item, i) => item.start !== windows[i]!.start)) return undefined;
  if (short) return parsed.data;
  try {
    return validateStoryboard(parsed.data, seconds);
  } catch {
    return undefined;
  }
}
const python = "if [ -x /workspace/html-venv/bin/python ]; then PY=/workspace/html-venv/bin/python; else PY=python3; fi; ";
const shortPython = "if [ -x /workspace/venv/bin/python ]; then PY=/workspace/venv/bin/python; else PY=python3; fi; ";
const shortSetup = shortPython + '"$PY" -c "import skia, numpy, PIL" || ' +
  '("$PY" -m pip install -q --target /workspace/in/packages --only-binary=:all: skia-python==138.0 Pillow numpy && ' +
  'PYTHONPATH=/workspace/in/packages "$PY" -c "import skia, numpy, PIL")';

export function narrationTool(format: "landscape" | "short"): AgentTool<{ brief: string }> {
  const short = format === "short";
  const runScript = short
    ? shortPython + 'PYTHONPATH=/workspace/in/packages "$PY" /workspace/in/short.py '
    : python + '"$PY" /workspace/in/render.py ';
  return {
    name: short ? "render_2d_short" : "render_narrated_animation",
    description: short
      ? "2D Animations. Render a verified 1080×1920 vertical cartoon Short with timed captions and original narration (1–180 seconds)."
      : "Make a finished landscape 2D animated MP4 from a voice recording. Inspects speech, draws and reviews the storyboard, then renders and checks picture and sound in one E2B workspace. Supports 1–180 seconds.",
    requiresMedia: "audio",
    parameters: {
      type: "OBJECT",
      properties: { brief: { type: "string", description: "Creative direction for the animation. No paths or commands." } },
      required: ["brief"],
    },
    async execute(args, ctx) {
      const skill = ctx.skills?.find(s => short
        ? s.name === "2d-animations" && s.source === "plugin:2d-animations"
        : s.name === "narrated-animation" && s.source === "plugin:story-animation");
      const script = BUNDLED_TEXT_ASSETS["story-animation/render.py"];
      const decide = ctx.decide;
      if (!skill?.references?.[short ? "story-format.md" : "storyboard.md"] || !script || !decide) {
        throw new Error("Animation instructions, renderer or visual review are unavailable.");
      }
      if (!ctx.targetAudioPath || !existsSync(ctx.targetAudioPath)) throw new Error("Attach the narration first.");
      const brief = z.string().trim().min(1).max(2000).parse(args.brief);
      const videoFilename = "animation_" + ctx.recordId + ".mp4";
      const localPath = join(ctx.videoDir, videoFilename);
      const progress = (step: string, current: number, detail?: string) => {
        ctx.abortSignal?.throwIfAborted();
        ctx.onProgress?.({ step, current, total: 8, ...(detail ? { detail } : {}) });
      };
      const saved: Record<string, unknown> = await ctx.checkpoint?.load() ?? {};
      let verified: { duration: number; scenes: number; bytes: number } | undefined;
      let decisionFailure: DecisionError | undefined;
      let stage = short ? "preparing the 2D animation engine" : "inspecting the recording";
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
          // The 2D engine (short.py) imports its inspect and verify steps from render.py.
          { content: script, remotePath: remote + "render.py" },
          ...(short ? Object.entries(BUNDLED_TEXT_ASSETS).filter(([key]) => key.startsWith("2d-animations/"))
            .map(([key, asset]) => ({
              content: key.endsWith(".ttf") ? Buffer.from(asset, "base64") : asset,
              remotePath: remote + key.slice("2d-animations/".length),
            })) : []),
        ],
        commands: short ? [shortSetup] : [], requiresFfmpeg: true, signal: ctx.abortSignal,
        timeoutMs: 900000,
        outputs: [{ remotePath: output, localPath }],
        async interact({ files, commands }) {
          async function run(action: "inspect" | "preview" | "render" | "verify") {
            ctx.abortSignal?.throwIfAborted();
            const response = await commands.run(runScript + action, { timeoutMs: 840000, requestTimeoutMs: 850000 });
            if (response.exitCode !== 0) throw new Error("Animation " + action + " failed.");
            return response.stdout.trim();
          }
          try {
            stage = "inspecting the recording";
            const { duration: seconds, pauses } = inspection.parse(JSON.parse(await run("inspect")));
            if (seconds < 1 || seconds > 180) {
              stage = "checking duration. Use a recording between 1 and 180 seconds";
              throw new Error("Unsupported narration duration.");
            }

            const windows = speechWindows(seconds, pauses);
            const count = windows.length;
            // Saved stages apply only to a recording with the same speech timing.
            const resumed: Record<string, unknown> = JSON.stringify(saved.windows) === JSON.stringify(windows) ? saved : {};
            stage = "transcribing the recording";
            const reusedTranscript = savedTranscript(resumed.transcript, count, short);
            progress("Transcribing " + count + " timed sections of speech", 2, reusedTranscript && REUSED);
            const transcript: TimedLine[] = reusedTranscript ?? (short ? await shortTranscript(decide, windows) : await decide({
              stage: "transcript",
              task: "Transcribe the attached recording in its original language. Return lines, an array of exactly " +
                count + " strings, one per time range in order. Use an empty string for silence. No labels or timestamps in the strings. " +
                "The following ranges are in seconds. " + JSON.stringify(windows),
              schema: z.object({
                lines: z.array(z.string().trim().max(800)).length(count).refine(items => items.some(Boolean)),
              }).strict(),
            }).then(({ lines }) => windows.map((window, i) => ({ ...window, text: lines[i]! }))));
            await files.write(remote + "transcript.json", JSON.stringify(transcript));

            stage = "timing the storyboard";
            const info = "Creative direction and timed transcript (seconds) " + JSON.stringify({
              brief, transcript: transcript.map(({ start, end, text }) => ({ start, end, text })),
            });
            const limits = short ? " Follow story-format.md. Use a pose, prop or shapes for every scene. Use #RRGGBB colors." :
              " Use titles of 1–36 characters and captions of at most 72 characters. Use the speaker's language.";
            const reusedPlan = reusedTranscript && savedPlan(resumed.plan, windows, short, seconds);
            progress("Matching illustrations to " + seconds.toFixed(1) + " seconds of speech", 3, reusedPlan ? REUSED : undefined);
            let plan: { scenes: Array<Record<string, unknown> & { start: number }> };
            if (reusedPlan) {
              plan = reusedPlan;
            } else {
              const design = await decide({
                stage: "storyboard",
                task: info + ". Create exactly " + count + " illustrated scenes, one for each transcript entry in order. " +
                  "Only supply visuals. The server assigns the times." + limits,
                schema: z.object({ scenes: z.array(short ? shortVisual.refine(hasSubject) : visual).length(count) }).strict(),
              });
              plan = {
                scenes: design.scenes.map((item, i) => ({ ...item, start: windows[i]!.start })),
              };
              if (!short) validateStoryboard(plan, seconds);
              await ctx.checkpoint?.save({ windows, transcript, plan, approved: false });
            }

            stage = "reviewing scene previews";
            if (reusedPlan && resumed.approved === true) {
              progress("Reviewing the illustrated storyboard", 4, REUSED);
              await files.write(remote + "story.json", JSON.stringify(plan));
            } else for (let pass = 0; pass < 3; pass++) {
              progress(pass ? "Checking revised scenes" : "Reviewing the illustrated storyboard", 4 + pass);
              await files.write(remote + "story.json", JSON.stringify(plan));
              await run("preview");
              const preview = await files.read("/workspace/out/preview.png", { format: "bytes" });
              if (preview.length < 100 || preview.length > 4_000_000 || Buffer.from(preview.subarray(1, 4)).toString() !== "PNG") {
                throw new Error("Invalid scene preview.");
              }
              const verdict = await decide({
                stage: "review",
                task: info + ". Inspect the contact sheet in reading order against the transcript and plan. " +
                  "Approve with empty changes if ready. Otherwise return only the corrected visuals in changes, " +
                  "each with a unique scene number (1 to " + count + "). Give brief feedback up to 500 characters." +
                  limits + " Current plan " + JSON.stringify(plan),
                schema: reviewSchema(count, short), preview,
              });
              if (verdict.approved) {
                await ctx.checkpoint?.save({ windows, transcript, plan, approved: true });
                break;
              }
              if (pass === 2) {
                // A retry draws a new storyboard instead of reviewing the rejected one again.
                await ctx.checkpoint?.save({ plan: undefined, approved: false });
                throw new DecisionError("The storyboard still failed visual review after two revisions.");
              }
              for (const { number, ...item } of verdict.changes) {
                const index = number - 1;
                plan.scenes[index] = { ...item, start: plan.scenes[index]!.start };
              }
              if (!short) validateStoryboard(plan, seconds);
            }
            stage = "rendering the video";
            progress("Rendering the approved storyboard with the original voice", 7);
            await run("render");
            stage = "checking the rendered picture and audio";
            progress("Verifying the video, audio and timing", 8);
            const report = z.object({
              duration: z.number().positive(), video: z.literal("h264"), audio: z.literal("aac"),
              width: z.literal(short ? 1080 : 1280), height: z.literal(short ? 1920 : 720), bytes: z.number().int().positive().max(32 * 1024 * 1024),
            }).parse(JSON.parse(await run("verify")));
            if (Math.abs(report.duration - seconds) > 0.2) throw new Error("Narration timing mismatch.");
            verified = { duration: report.duration, scenes: plan.scenes.length, bytes: report.bytes };
            stage = "retrieving the finished video";
          } catch (error) {
            ctx.abortSignal?.throwIfAborted();
            if (error instanceof DecisionError) decisionFailure = error;
            const reason = error instanceof z.ZodError ? "invalid_" + error.issues[0]?.code :
              error instanceof DecisionError ? error.message :
              error instanceof SyntaxError ? "invalid_renderer_json" : "renderer_error";
            console.warn("[NarratedAnimation]", { recordId: ctx.recordId, stage, reason });
            throw error;
          }
        },
      });
      if (decisionFailure) throw decisionFailure;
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
        message: "Rendered and verified a " + verified.duration.toFixed(1) + (short ? "s vertical 2D Short with " : "s animated video with ") +
          verified.scenes + (verified.scenes === 1 ? " scene" : " scenes") + " and your original narration.",
      };
    },
  };
}

const dir = typeof import.meta.dir === "string" ? join(import.meta.dir, "skills") : "";
export default definePlugin({
  name: "story-animation", version: "1.0.0",
  description: "Illustrate a recording as a finished animated explainer.",
  rules: "Use the actual narration for timing. Inspect the contact sheet before rendering. A storyboard or preview alone is never a finished film.",
  tools: [narrationTool("landscape")], ...(dir && existsSync(dir) ? { skillsDir: dir } : {}),
  bundledSkills: BUNDLED_PLUGIN_SKILLS["story-animation"],
});
