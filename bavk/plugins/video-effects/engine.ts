/**
 * Runs the vendored claude-video-effects engine (engine/scripts/fx.py and words.py).
 *
 * Needs ffmpeg and ffprobe on PATH and a Python environment with numpy, opencv-python, pillow
 * and mediapipe. `ensureEffectsEngine()` creates that environment in engine/.venv the first time
 * (1 to 3 minutes). Run `bun run effects:setup` to do it ahead of time.
 * Set VIDEO_EFFECTS_PYTHON to use an existing Python that already has those packages.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { BUNDLED_TEXT_ASSETS } from "../../bundled-assets";
import {
  getE2BConfig,
  quoteSandboxArg,
  runMediaTaskInE2B,
  type E2BStagedFile,
} from "../e2b-sandbox";

const moduleDir = typeof import.meta.dir === "string" ? import.meta.dir : "";
export const ENGINE_DIR = moduleDir ? join(moduleDir, "engine") : "/workspace/engine";
const FX_SCRIPT = moduleDir ? join(ENGINE_DIR, "scripts", "fx.py") : "";
const WORDS_SCRIPT = moduleDir ? join(ENGINE_DIR, "scripts", "words.py") : "";
const REQUIREMENTS = moduleDir ? join(ENGINE_DIR, "requirements.txt") : "";
const VENV_DIR = moduleDir ? join(ENGINE_DIR, ".venv") : "";
const VENV_PYTHON =
  process.platform === "win32" ? join(VENV_DIR, "Scripts", "python.exe") : join(VENV_DIR, "bin", "python");

/** Setup, transcription and rendering can each take minutes on a CPU. */
const PROCESS_TIMEOUT_MS = 20 * 60 * 1000;
const IMPORT_CHECK = "import mediapipe, cv2, PIL, numpy";

/** The 42 effects registered in fx.py, plus the named look `glitter-spotlight`. */
export const EFFECT_NAMES = [
  "noise", "lineup", "locked-on", "orbit", "lean-in", "backdrop-word", "spotlight", "the-bill", "moody",
  "swipe", "todo", "comment-box", "tap", "pause-point", "uninstall", "reel-frame", "shortcut-rain",
  "reject-stamp", "countdown-flip", "rabbit-hole", "cover-star", "scribble", "glass-widgets", "red-collage",
  "split-headline", "pastel-word", "check-pills", "timeline", "headline-box", "profile-wall", "tier-list",
  "broll-split", "phone-fan", "dot-reveal", "headline-wall", "checklist", "liquid-glass-graph",
  "carousel-spin", "match-cut", "apple-toggles", "led-sign", "slow-push", "glitter-spotlight",
] as const;

/** Copied from ALIASES and LOOK_NAMES in fx.py, so bad names are rejected before Python starts. */
const EFFECT_ALIASES: Record<string, string> = {
  "the-noise": "noise", "the-lineup": "lineup", bill: "the-bill", "to-do": "todo", "the-todo": "todo",
  "the-to-do": "todo", "the-tap": "tap", follow: "tap", comment: "comment-box", pause: "pause-point",
  "pause-and-point": "pause-point", backdrop: "backdrop-word", stamp: "reject-stamp", countdown: "countdown-flip",
  cover: "cover-star", rain: "shortcut-rain", glass: "glass-widgets", widgets: "glass-widgets",
  collage: "red-collage", split: "split-headline", pastel: "pastel-word", pills: "check-pills",
  "auto-edit": "timeline", headline: "headline-box", wall: "profile-wall", tiers: "tier-list", tier: "tier-list",
  broll: "broll-split", "b-roll": "broll-split", fan: "phone-fan", dots: "dot-reveal", headlines: "headline-wall",
  tasks: "checklist", "liquid-glass": "liquid-glass-graph", "glass-graph": "liquid-glass-graph",
  carousel: "carousel-spin", match: "match-cut", toggles: "apple-toggles", led: "led-sign", push: "slow-push",
  "push-in": "slow-push", glitter: "glitter-spotlight",
};

/** Returns the canonical effect name, or null if fx.py doesn't know it. */
export function resolveEffectName(name: string): string | null {
  const key = name.trim().toLowerCase().replace(/^\/+/, "");
  const resolved = EFFECT_ALIASES[key] ?? key;
  return (EFFECT_NAMES as readonly string[]).includes(resolved) ? resolved : null;
}

export interface ProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(cmd: string[], timeoutMs = PROCESS_TIMEOUT_MS): Promise<ProcessResult> {
  const bun = (globalThis as { Bun?: { spawn?: typeof Bun.spawn } }).Bun;
  if (typeof bun?.spawn !== "function") {
    return { code: -1, stdout: "", stderr: "Local subprocess execution is disabled in Cloudflare Workers." };
  }
  try {
    const proc = bun.spawn(cmd, {
      cwd: ENGINE_DIR,
      stdout: "pipe",
      stderr: "pipe",
      // UTF-8 so non-English text in plans and transcripts survives on Windows.
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      timeout: timeoutMs,
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, stdout, stderr };
  } catch (err: any) {
    return { code: -1, stdout: "", stderr: err?.message || String(err) };
  }
}

/** Last few lines of a process's output, for error messages. */
export function tail(text: string, lines = 6): string {
  return text.trim().split(/\r?\n/).slice(-lines).join("\n");
}

async function hasPackages(python: string): Promise<boolean> {
  return existsSync(python) && (await run([python, "-c", IMPORT_CHECK], 120_000)).code === 0;
}

async function findSystemPython(): Promise<string[] | null> {
  const candidates = [["py", "-3.12"], ["py", "-3.11"], ["python3.12"], ["python3"], ["python"]];
  for (const cmd of candidates) {
    const check = await run([...cmd, "-c", "import sys; sys.exit(0 if sys.version_info[:2] >= (3, 10) else 1)"], 30_000);
    if (check.code === 0) return cmd;
  }
  return null;
}

async function setUpEngine(log: (line: string) => void): Promise<string> {
  const override = process.env.VIDEO_EFFECTS_PYTHON;
  if (override) {
    if (await hasPackages(override)) return override;
    throw new Error(`VIDEO_EFFECTS_PYTHON (${override}) can't import ${IMPORT_CHECK.replace("import ", "")}.`);
  }
  const bunWhich = (globalThis as { Bun?: { which?: (bin: string) => string | null } }).Bun?.which;
  if (!bunWhich || !bunWhich("ffmpeg") || !bunWhich("ffprobe")) {
    throw new Error("ffmpeg and ffprobe must be on PATH (Windows: winget install ffmpeg, Mac: brew install ffmpeg).");
  }
  if (await hasPackages(VENV_PYTHON)) return VENV_PYTHON;

  log("Setting up the video effects engine (one time, 1 to 3 minutes)...");
  const uv = bunWhich("uv");
  const steps: string[][] = [];
  if (uv) {
    // uv can fetch Python 3.12 even when only a newer Python is installed.
    steps.push([uv, "venv", "-q", "--allow-existing", "-p", "3.12", VENV_DIR]);
    steps.push([uv, "pip", "install", "-q", "-p", VENV_PYTHON, "-r", REQUIREMENTS]);
  } else {
    const python = await findSystemPython();
    if (!python) throw new Error("Python 3.10 or newer (or uv) is required for video effects.");
    steps.push([...python, "-m", "venv", VENV_DIR]);
    steps.push([VENV_PYTHON, "-m", "pip", "install", "-q", "-r", REQUIREMENTS]);
  }
  for (const step of steps) {
    const result = await run(step);
    if (result.code !== 0) throw new Error(`Setup step failed (${step.slice(0, 3).join(" ")}): ${tail(result.stderr || result.stdout)}`);
  }
  if (!(await hasPackages(VENV_PYTHON))) throw new Error(`Setup finished but ${IMPORT_CHECK} still fails.`);
  log("Video effects engine is ready.");
  return VENV_PYTHON;
}

let enginePromise: Promise<string> | null = null;

/** Returns the Python executable to run the engine with, setting it up on first use. */
export function ensureEffectsEngine(log: (line: string) => void = console.log): Promise<string> {
  if (!enginePromise) {
    enginePromise = setUpEngine(log).catch((err) => {
      enginePromise = null; // let the next request retry
      throw err;
    });
  }
  return enginePromise;
}

export interface SpokenWord {
  w: string;
  s: number;
  e: number;
}

const SANDBOX_PYTHON = "/workspace/venv/bin/python";
const SETUP_SANDBOX_PYTHON = "[ -x /workspace/venv/bin/python ] || python3 -m venv --system-site-packages /workspace/venv || " +
  "(sudo -n apt-get update -qq && sudo -n apt-get install -y -qq --no-install-recommends python3-venv " +
  "&& python3 -m venv --clear --system-site-packages /workspace/venv)";

/** Transcribes speech in E2B and caches the returned word timings next to the clip. */
export async function getSpokenWords(videoPath: string): Promise<SpokenWord[]> {
  const cache = videoPath.replace(/\.[^./\\]+$/, "") + ".words.json";
  if (!existsSync(cache) || statSync(cache).mtimeMs < statSync(videoPath).mtimeMs) {
    const model = quoteSandboxArg(process.env.WHISPER_MODEL || "base");
    const result = await runMediaTaskInE2B({
      inputs: [
        { localPath: videoPath, remotePath: "/workspace/in/source.mp4" },
        WORDS_SCRIPT && existsSync(WORDS_SCRIPT)
          ? { localPath: WORDS_SCRIPT, remotePath: "/workspace/scripts/words.py" }
          : { content: BUNDLED_TEXT_ASSETS["video-effects/engine/scripts/words.py"] ?? "", remotePath: "/workspace/scripts/words.py" },
      ],
      commands: [
        SETUP_SANDBOX_PYTHON,
        SANDBOX_PYTHON + " -c 'import faster_whisper' 2>/dev/null || " + SANDBOX_PYTHON + " -m pip install -q --no-input faster-whisper 'av<19'",
        "HF_HOME=/workspace/.cache/huggingface WHISPER_MODEL=" + model + " " + SANDBOX_PYTHON + " /workspace/scripts/words.py /workspace/in/source.mp4",
      ],
      outputRemotePath: "/workspace/in/source.words.json",
      outputLocalPath: cache,
    });
    if (!result.success) throw new Error(result.error || "No speech timings were returned.");
  }
  return JSON.parse(readFileSync(cache, "utf-8")) as SpokenWord[];
}

/** First time `phrase` is spoken (case and punctuation ignored), or null. */
export function findPhrase(words: SpokenWord[], phrase: string): { start: number; end: number } | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const target = phrase.split(/\s+/).map(norm).filter(Boolean);
  const spoken = words.map((w) => norm(w.w));
  if (target.length === 0) return null;
  for (let i = 0; i + target.length <= spoken.length; i++) {
    if (target.every((t, j) => spoken[i + j] === t)) {
      return { start: words[i]!.s, end: words[i + target.length - 1]!.e };
    }
  }
  return null;
}

/** Renders `plan` onto `input` with fx.py. Width is the short side of the output (1080 or 2160). */
export async function renderEffects(
  planPath: string,
  input: string,
  output: string,
  width: 1080 | 2160
): Promise<ProcessResult> {
  const { defaultTemplate } = getE2BConfig();
  const template = process.env.E2B_EFFECTS_TEMPLATE?.trim() ||
    (defaultTemplate === "base" ? "desktop" : defaultTemplate);
  const remoteInput = "/workspace/in/input.mp4";
  const remotePlan = `/workspace/in/plan.json`;
  const remoteOutput = `/workspace/out/rendered.mp4`;

  const staged: E2BStagedFile[] = [
    { localPath: input, remotePath: remoteInput },
    { localPath: planPath, remotePath: remotePlan },
    FX_SCRIPT && existsSync(FX_SCRIPT)
      ? { localPath: FX_SCRIPT, remotePath: "/workspace/engine/scripts/fx.py" }
      : { content: BUNDLED_TEXT_ASSETS["video-effects/engine/scripts/fx.py"] ?? "", remotePath: "/workspace/engine/scripts/fx.py" },
    REQUIREMENTS && existsSync(REQUIREMENTS)
      ? { localPath: REQUIREMENTS, remotePath: "/workspace/engine/requirements.txt" }
      : { content: BUNDLED_TEXT_ASSETS["video-effects/engine/requirements.txt"] ?? "", remotePath: "/workspace/engine/requirements.txt" },
  ];

  const modelsDir = join(ENGINE_DIR, "models");
  if (existsSync(modelsDir)) {
    for (const file of readdirSync(modelsDir)) {
      if (/\.(tflite|onnx|md)$/i.test(file)) {
        staged.push({
          localPath: join(modelsDir, file),
          remotePath: `/workspace/engine/models/${file}`,
        });
      }
    }
  }

  const fontsDir = join(ENGINE_DIR, "fonts");
  if (existsSync(fontsDir)) {
    for (const file of readdirSync(fontsDir)) {
      if (/\.ttf$/i.test(file)) {
        staged.push({
          localPath: join(fontsDir, file),
          remotePath: `/workspace/engine/fonts/${file}`,
        });
      }
    }
  }

  const setupCmd = `${SANDBOX_PYTHON} -c 'import mediapipe, cv2, PIL, numpy' 2>/dev/null || ` +
    `${SANDBOX_PYTHON} -m pip install -q --no-input -r /workspace/engine/requirements.txt`;
  const setupGraphics =
    `python3 -c 'from ctypes import CDLL; CDLL("libEGL.so.1"); CDLL("libGLESv2.so.2")' 2>/dev/null || ` +
    "(sudo -n apt-get update -qq && sudo -n apt-get install -y -qq --no-install-recommends libegl1 libgles2)";
  const renderCmd = `MALLOC_ARENA_MAX=2 OPENBLAS_NUM_THREADS=1 ${SANDBOX_PYTHON} /workspace/engine/scripts/fx.py --plan ${remotePlan} ${remoteInput} ${remoteOutput} --width ${width}`;

  const result = await runMediaTaskInE2B({
    template,
    inputs: staged,
    requiresFfmpeg: true,
    commands: [setupGraphics, SETUP_SANDBOX_PYTHON, setupCmd, renderCmd],
    outputRemotePath: remoteOutput,
    outputLocalPath: output,
    cwd: "/workspace/engine",
  });

  return {
    code: result.success ? 0 : 1,
    stdout: result.stdout ?? "",
    stderr: result.errorCode === "command_failed" ? (result.stderr || result.error || "") : (result.error || ""),
  };
}
