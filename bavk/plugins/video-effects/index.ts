/**
 * Video effects plugin: the 42 face-tracking effects from claude-video-effects, as a Gemini tool
 * (`video_effects`) plus the `video-effects` skill that tells Gemini how to fill in the plan.
 */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { BUNDLED_PLUGIN_SKILLS } from "../../bundled-assets";
import { getFileSize } from "../../runtime-io";
import { definePlugin } from "../../agent-plugins";
import type { AgentTool, WorkflowContext } from "../../gemini-agent-workflow";
import {
  EFFECT_NAMES,
  findPhrase,
  getSpokenWords,
  renderEffects,
  resolveEffectName,
  tail,
  type SpokenWord,
} from "./engine";

const MAX_EFFECTS = 12;
const MAX_VALUE_LENGTH = 300;
/** Window used when an effect is anchored to a spoken word and has no end or duration. */
const DEFAULT_WORD_WINDOW_SECONDS = 2.5;
/** Window used when an effect has a start but no end or duration. */
const DEFAULT_WINDOW_SECONDS = 3;
/** fx.py clamps `end` to the clip length, so this means "until the end of the clip". */
const WHOLE_CLIP_END = 1_000_000;
const STEP_KEYS = new Set(["fx", "start", "end", "atWord", "duration", "text", "options"]);
/** `images` is a folder path on the server; callers must not be able to point it at arbitrary files. */
const BLOCKED_OPTIONS = new Set(["images", "fx", "start", "end"]);
const OPTION_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export interface EffectStep {
  fx: string;
  /** Seconds from the start of the video. */
  start?: number;
  /** Seconds from the start of the video. */
  end?: number;
  /** Spoken word or phrase; the effect starts when it is first said. */
  atWord?: string;
  /** Seconds. Used when `end` is missing. */
  duration?: number;
  text?: string;
  /** Effect options as ["key=value", ...] or { key: value }. Unknown top-level keys also count as options. */
  options?: string[] | Record<string, string | number | boolean>;
  [option: string]: unknown;
}

export interface VideoEffectsArgs {
  prompt: string;
  effects: EffectStep[];
  quality?: "1080p" | "4k";
}

export interface VideoEffectsResult {
  success: boolean;
  tool: "video_effects";
  videoFilename?: string;
  videoUrl?: string;
  downloadUrl?: string;
  /** The plan passed to fx.py, with spoken-word timings resolved to seconds. */
  plan: { effects: Record<string, string | number>[] };
  quality: "1080p" | "4k";
  message: string;
  error?: string;
  /** "bad_request": fix the input. "engine_error": setup or rendering failed on the server. */
  errorCode?: "bad_request" | "engine_error";
  logs: string[];
}

interface PendingStep {
  index: number;
  fx: string;
  start?: number;
  end?: number;
  atWord?: string;
  duration?: number;
  options: Record<string, string>;
}

function toNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Validates one step and gathers its options. Timing from `atWord` is resolved later. */
function normalizeStep(raw: unknown, index: number, errors: string[], log: (line: string) => void): PendingStep | null {
  const label = `Effect ${index + 1}`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.push(`${label}: must be an object with an "fx" name.`);
    return null;
  }
  const step = raw as EffectStep;
  const fx = typeof step.fx === "string" ? resolveEffectName(step.fx) : null;
  if (!fx) {
    errors.push(`${label}: unknown effect "${String(step.fx)}". Known effects: ${EFFECT_NAMES.join(", ")}.`);
    return null;
  }

  const options: Record<string, string> = {};
  const addOption = (key: string, value: unknown) => {
    if (BLOCKED_OPTIONS.has(key)) {
      log(`${label} (${fx}): ignored the "${key}" option; it isn't supported here.`);
      return;
    }
    if (!OPTION_KEY_PATTERN.test(key)) {
      errors.push(`${label} (${fx}): invalid option name "${key}".`);
      return;
    }
    if (value === undefined || value === null) return;
    const text = String(value);
    if (text.length > MAX_VALUE_LENGTH) {
      errors.push(`${label} (${fx}): option "${key}" is longer than ${MAX_VALUE_LENGTH} characters.`);
      return;
    }
    options[key] = text;
  };

  for (const [key, value] of Object.entries(step)) {
    if (!STEP_KEYS.has(key)) addOption(key, value);
  }
  if (Array.isArray(step.options)) {
    for (const entry of step.options) {
      const match = /^\s*([^=\s]+)\s*=(.*)$/.exec(String(entry));
      if (match) addOption(match[1]!, match[2]!.trim());
      else errors.push(`${label} (${fx}): option "${String(entry)}" should look like key=value.`);
    }
  } else if (step.options && typeof step.options === "object") {
    for (const [key, value] of Object.entries(step.options)) addOption(key, value);
  }
  if (step.text !== undefined && step.text !== null && step.text !== "") addOption("text", step.text);

  const start = toNumber(step.start);
  const end = toNumber(step.end);
  const duration = toNumber(step.duration);
  for (const [name, value] of [["start", start], ["end", end], ["duration", duration]] as const) {
    if (value !== undefined && (Number.isNaN(value) || value < 0)) errors.push(`${label} (${fx}): "${name}" must be a number of seconds >= 0.`);
  }
  const atWord = typeof step.atWord === "string" && step.atWord.trim() ? step.atWord.trim() : undefined;

  return { index, fx, start, end, atWord, duration, options };
}

/** Turns a validated step into the plan entry fx.py expects ({ fx, start, end, ...options }). */
function toPlanEntry(step: PendingStep, words: SpokenWord[] | null, errors: string[]): Record<string, string | number> | null {
  const label = `Effect ${step.index + 1} (${step.fx})`;
  let start = step.start;
  let end = step.end;

  if (step.atWord) {
    const hit = words ? findPhrase(words, step.atWord) : null;
    if (!hit) {
      errors.push(`${label}: couldn't find "${step.atWord}" in the speech. Give the time in seconds instead.`);
      return null;
    }
    start = hit.start;
    end ??= start + (step.duration ?? DEFAULT_WORD_WINDOW_SECONDS);
  } else if (start === undefined) {
    start = 0;
    end ??= step.duration !== undefined ? step.duration : WHOLE_CLIP_END;
  } else {
    end ??= start + (step.duration ?? DEFAULT_WINDOW_SECONDS);
  }

  if (end <= start) {
    errors.push(`${label}: "end" (${end}s) must be after "start" (${start}s).`);
    return null;
  }
  return { fx: step.fx, start: round(start), end: end >= WHOLE_CLIP_END ? WHOLE_CLIP_END : round(end), ...step.options };
}

export const videoEffectsTool: AgentTool<VideoEffectsArgs, VideoEffectsResult> = {
  name: "video_effects",
  requiresMedia: "video",
  description:
    "Adds face-tracking visual effects to the selected talking-head video (42 effects such as orbit, spotlight, glass-widgets, led-sign, comment-box, slow-push) and renders a new MP4 that keeps the original audio. Activate the video-effects skill first for the effect list and options.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: { type: "string", description: "The user's request." },
      effects: {
        type: "array",
        description: "Effects in the order they are applied. Put camera effects (locked-on, lean-in, spotlight, slow-push) first when they overlap others.",
        items: {
          type: "object",
          properties: {
            fx: { type: "string", description: "Effect name.", enum: [...EFFECT_NAMES] },
            start: { type: "number", description: "Start time in seconds. Leave out to start at 0 or when using atWord." },
            end: { type: "number", description: "End time in seconds. Leave out to use duration, or to run to the end of the clip." },
            atWord: { type: "string", description: "Word or short phrase from the speech; the effect starts when it is first said. Use instead of start when the user says 'when I say ...'." },
            duration: { type: "number", description: "Length in seconds when end is not given. 1.5 to 4 looks best." },
            text: { type: "string", description: "Main text of the effect (word, title, or lines joined with |)." },
            options: {
              type: "array",
              description: 'Other options from the skill table, each as "key=value", e.g. "zoom=1.3", "color=#FF453A", "look=sparkle".',
              items: { type: "string" },
            },
          },
          required: ["fx"],
        },
      },
      quality: { type: "string", description: "Output resolution. 1080p unless the user asks for 4K (much slower).", enum: ["1080p", "4k"] },
    },
    required: ["prompt", "effects"],
  },
  execute: async (args: VideoEffectsArgs, context: WorkflowContext): Promise<VideoEffectsResult> => {
    const logs: string[] = [];
    const log = (line: string) => logs.push(`[${new Date().toISOString()}] ${line}`);
    const quality = args.quality === "4k" ? "4k" : "1080p";
    const fail = (errorCode: "bad_request" | "engine_error", error: string, plan: Record<string, string | number>[] = []): VideoEffectsResult => {
      log(error);
      return { success: false, tool: "video_effects", plan: { effects: plan }, quality, message: error, error, errorCode, logs };
    };

    const rawSteps: unknown[] = Array.isArray(args.effects) ? args.effects : [];
    if (rawSteps.length === 0) return fail("bad_request", 'Add at least one effect, e.g. [{"fx": "orbit", "start": 3, "end": 6}].');
    if (rawSteps.length > MAX_EFFECTS) return fail("bad_request", `At most ${MAX_EFFECTS} effects per render.`);

    const errors: string[] = [];
    const steps = rawSteps.map((raw, i) => normalizeStep(raw, i, errors, log));
    if (errors.length > 0) return fail("bad_request", errors.join(" "));

    const input = context.targetVideoPath;
    if (!input || !existsSync(input)) {
      return fail("bad_request", "Video effects need a video: upload one or pass the videoFilename of an uploaded video.");
    }

    let words: SpokenWord[] | null = null;
    if (steps.some((s) => s?.atWord)) {
      log("Finding word timings in the speech (the first run downloads a speech model)...");
      try {
        words = await getSpokenWords(input);
        log(`Found ${words.length} spoken words.`);
      } catch (err: any) {
        return fail("engine_error", err?.message || String(err));
      }
    }

    const plan = steps.map((s) => (s ? toPlanEntry(s, words, errors) : null)).filter((e): e is Record<string, string | number> => e !== null);
    if (errors.length > 0) return fail("bad_request", errors.join(" "), plan);

    const recordId = context.recordId || randomUUID().slice(0, 10);
    const videoFilename = `effects_${recordId}.mp4`;
    const output = join(context.videoDir, videoFilename);
    const planPath = join(tmpdir(), `bavk_effects_${recordId}_${randomUUID().slice(0, 6)}.json`);
    writeFileSync(planPath, JSON.stringify({ effects: plan }, null, 2), "utf-8");

    log(`Rendering ${plan.length} effect(s) at ${quality}: ${plan.map((e) => `${e.fx} ${e.start}-${e.end}s`).join(", ")}`);
    let result;
    try {
      result = await renderEffects(planPath, input, output, quality === "4k" ? 2160 : 1080);
    } finally {
      rmSync(planPath, { force: true });
    }
    if (result.code !== 0 || !existsSync(output)) {
      return fail("engine_error", `Rendering failed (exit code ${result.code}): ${tail(result.stderr || result.stdout)}`, plan);
    }
    log(`Rendered ${videoFilename} (${getFileSize(output)} bytes).`);

    return {
      success: true,
      tool: "video_effects",
      videoFilename,
      videoUrl: `/api/stream/video/${videoFilename}`,
      downloadUrl: `/api/download/video/${videoFilename}`,
      plan: { effects: plan },
      quality,
      message: `Added ${plan.length} effect(s): ${plan.map((e) => e.fx).join(", ")}. Watch it before posting: effects are drafts.`,
      logs,
    };
  },
};

const localSkillsDir = typeof import.meta.dir === "string" ? join(import.meta.dir, "skills") : "";

export default definePlugin({
  name: "video-effects",
  version: "1.0.0",
  description: "42 face-tracking video effects (claude-video-effects by Vibha Ramprakash, MIT) as a Gemini tool and skill.",
  tools: [videoEffectsTool],
  ...(localSkillsDir && existsSync(localSkillsDir) ? { skillsDir: localSkillsDir } : {}),
  bundledSkills: BUNDLED_PLUGIN_SKILLS["video-effects"],
});
