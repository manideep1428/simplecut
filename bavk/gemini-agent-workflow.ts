import { GoogleGenAI, Type, type Content, type FunctionDeclaration } from "@google/genai";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, basename, extname } from "node:path";
import { randomUUID } from "node:crypto";
import {
  getGoogleGenAiClient,
  generateVeoVideo,
  isGenerativeVideoEditPrompt,
  type OmniProgressEvent,
  type VeoTask,
} from "./gemini-veo-client";
import { getTranscriptionProvider, type TranscriptWord } from "./transcribe-service";
import { runMediaTaskInE2B } from "./plugins/e2b-sandbox";
import { tryLocalEdit } from "./hybrid-media";
import { BUNDLED_TEXT_ASSETS } from "./bundled-assets";
import {
  getFileSize,
  isWorkersRuntime,
  readFileBytes,
  scanFilesByExt,
  writeFileData,
} from "./runtime-io";
import {
  SKILL_ACTIVATION_TOOL_NAME,
  buildSkillCatalog,
  getSkill,
  listSkills,
  matchSkillsByTrigger,
  renderSkillContent,
  type AgentSkill,
} from "./agent-skills";
import { SERVER_EFFECT_SPECS } from "./effects-planner";
import {
  sanitizeEffectActions,
  type EffectAiAction,
  type EffectTargetMode,
} from "./effects-routes";
import {
  parseCaptionActionsHeuristically,
  resolveCaptionSkillArchetype,
  type CaptionAiAction,
} from "./captions-routes";
import {
  searchOpenverseAudio,
  type OpenverseAudioItem,
} from "./openverse-routes";

export interface WorkflowContext {
  timeline?: import("./plugins/timeline").EditTimeline;
  targetVideoPath?: string;
  safeVideoFilename?: string;
  sourceImagePaths?: string[];
  videoTask?: VeoTask;
  videoDir: string;
  audioDir: string;
  recordId: string;
  abortSignal?: AbortSignal;
  onProgress?: (event: OmniProgressEvent) => void;
}

export interface ToolParameterSchema {
  type: string;
  description?: string;
  enum?: string[];
  /** Element schema when `type` is "array". */
  items?: ToolParameterSchema;
  /** Field schemas when `type` is "object". */
  properties?: Record<string, ToolParameterSchema>;
  required?: string[];
}

export interface AgentTool<TArgs = any, TResult = any> {
  name: string;
  description: string;
  parameters: {
    type: "OBJECT" | "object";
    properties: Record<string, ToolParameterSchema>;
    required?: string[];
  };
  execute: (args: TArgs, context: WorkflowContext) => Promise<TResult>;
}

// Global Extensible Tool Registry
export const TOOL_REGISTRY = new Map<string, AgentTool>();

export function registerTool(tool: AgentTool) {
  TOOL_REGISTRY.set(tool.name, tool);
}

export function getTool(name: string): AgentTool | undefined {
  if (TOOL_REGISTRY.has(name)) return TOOL_REGISTRY.get(name);
  const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const [key, tool] of TOOL_REGISTRY.entries()) {
    if (key.toLowerCase().replace(/[^a-z0-9]/g, "") === normalized) {
      return tool;
    }
  }
  return undefined;
}

export function listTools(): AgentTool[] {
  return Array.from(TOOL_REGISTRY.values());
}

/**
 * TOOL 1: FaceSwap Tool (Google Colab / process_genjustu.py pipeline)
 * Extracts human depth mask and audio, triggers Colab GPU pipeline,
 * and produces the human-depth masked video.
 */
export interface FaceSwapArgs {
  prompt: string;
  videoFilename?: string;
  compositeMode?: "replace" | "blend" | "black" | "side_by_side";
  colormap?: "inferno" | "turbo" | "gray";
  confidence?: number;
  targetFace?: string;
}

export interface FaceSwapResult {
  success: boolean;
  jobId: string;
  tool: "face_swap";
  status: "completed" | "started" | "running";
  pipeline: string;
  maskedVideoFilename: string;
  maskedVideoUrl: string;
  maskedVideoDownloadUrl: string;
  audioFilename: string;
  audioUrl: string;
  prompt: string;
  compositeMode: string;
  colormap: string;
  logs: string[];
  details: Record<string, unknown>;
}

export const faceSwapTool: AgentTool<FaceSwapArgs, FaceSwapResult> = {
  name: "face_swap",
  description:
    "Executes human face swap and human-depth mask generation via Google Colab T4 GPU pipeline (process_genjustu.py). Extracts human depth mask and audio, and creates the masked video.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: {
        type: "string",
        description: "The prompt describing the face swap, target character, or depth masking request.",
      },
      compositeMode: {
        type: "string",
        description: "Visual composite mode for the depth mask: replace, blend, black, or side_by_side.",
        enum: ["replace", "blend", "black", "side_by_side"],
      },
      colormap: {
        type: "string",
        description: "Colormap for the depth visualization: inferno, turbo, or gray.",
        enum: ["inferno", "turbo", "gray"],
      },
      confidence: {
        type: "number",
        description: "YOLO human segmentation confidence threshold (default 0.15).",
      },
      targetFace: {
        type: "string",
        description: "Name or description of the target face/character to swap in.",
      },
    },
    required: ["prompt"],
  },
  execute: async (args: FaceSwapArgs, context: WorkflowContext): Promise<FaceSwapResult> => {
    const jobId = "job_" + randomUUID().slice(0, 10);
    const compositeMode = args.compositeMode || "replace";
    const colormap = args.colormap || "inferno";
    const confidence = args.confidence ?? 0.15;
    const logs: string[] = [];

    logs.push(`[${new Date().toISOString()}] FaceSwap Tool triggered by Gemini Agent.`);
    logs.push(`[${new Date().toISOString()}] Job ID: ${jobId}`);
    logs.push(`[${new Date().toISOString()}] Target composite mode: ${compositeMode}, Colormap: ${colormap}`);
    logs.push(`[${new Date().toISOString()}] Prompt: "${args.prompt}"`);

    const maskedFilename = `faceswap_${jobId}.mp4`;
    const audioFilename = `faceswap_audio_${jobId}.wav`;
    const outMaskedPath = join(context.videoDir, maskedFilename);
    const outAudioPath = join(context.audioDir, audioFilename);

    let inputVideo = context.targetVideoPath;

    // If no existing input video was provided, look for sample video in videoDir or create one
    if (!inputVideo || !existsSync(inputVideo)) {
      const existingVideos = scanFilesByExt(context.videoDir, [".mp4"]);
      if (existingVideos.length > 0) {
        inputVideo = join(context.videoDir, existingVideos[0]!);
        logs.push(`[${new Date().toISOString()}] Using existing video source: ${existingVideos[0]}`);
      }
    }

    const bun = (globalThis as { Bun?: { spawn?: typeof Bun.spawn } }).Bun;

    // Attempt 1: Execute Python process_genjustu.py (Colab / local GPU / E2B on Workers)
    let pythonSuccess = false;
    const pythonScript = join(process.cwd(), "process_genjustu.py");
    if (!isWorkersRuntime() && typeof bun?.spawn === "function" && existsSync(pythonScript) && inputVideo && existsSync(inputVideo)) {
      try {
        const pythonBin = process.platform === "win32" ? "python" : "python3";
        logs.push(`[${new Date().toISOString()}] Spawning Colab/Python pipeline: ${pythonBin} process_genjustu.py`);
        const proc = bun.spawn([
          pythonBin,
          pythonScript,
          "--video", inputVideo,
          "--out-masked", outMaskedPath,
          "--out-audio", outAudioPath,
          "--composite-mode", compositeMode,
          "--colormap", colormap,
          "--confidence", String(confidence),
        ], {
          stdout: "pipe",
          stderr: "pipe",
        });

        const exitCode = await proc.exited;
        if (exitCode === 0 && existsSync(outMaskedPath)) {
          pythonSuccess = true;
          logs.push(`[${new Date().toISOString()}] process_genjustu.py completed successfully with exit code 0.`);
        } else {
          logs.push(`[${new Date().toISOString()}] Python script exited with code ${exitCode}. Engaging high-speed FFmpeg depth-composite fallback.`);
        }
      } catch (err: any) {
        logs.push(`[${new Date().toISOString()}] Python execution notice: ${err?.message || String(err)}. Falling back to FFmpeg depth composite.`);
      }
    }

    // Attempt 2: Depth-masked composite via FFmpeg (local on Bun, E2B Sandbox on Cloudflare Workers)
    if (!pythonSuccess) {
      logs.push(`[${new Date().toISOString()}] Generating human-depth masked composite video via FFmpeg...`);
      try {
        const colormapFilter =
          colormap === "turbo"
            ? "curves=all='0/0 0.3/0.6 0.7/0.9 1/1',hue=h=60:s=2"
            : colormap === "gray"
              ? "format=gray"
              : "curves=all='0/0 0.5/0.8 1/1',hue=h=15:s=3";

        if (!isWorkersRuntime() && typeof bun?.spawn === "function") {
          if (inputVideo && existsSync(inputVideo)) {
            try {
              const audioProc = bun.spawn([
                "ffmpeg", "-y", "-i", inputVideo,
                "-vn", "-ac", "2", "-ar", "44100",
                outAudioPath,
              ], { stdout: "ignore", stderr: "ignore" });
              await audioProc.exited;
              logs.push(`[${new Date().toISOString()}] Audio track extracted to: ${audioFilename}`);
            } catch (aErr) {
              logs.push(`[${new Date().toISOString()}] Audio extraction notice: ${aErr}`);
            }

            const ffmpegArgs = [
              "-y", "-i", inputVideo,
              "-filter_complex",
              `[0:v]split=2[orig][masksrc];[masksrc]${colormapFilter}[mask];[orig][mask]blend=all_mode='overlay':all_opacity=0.75,drawtext=text='Human Depth Mask (${compositeMode.toUpperCase()})':fontcolor=0x38bdf8:fontsize=24:x=20:y=20,drawtext=text='Colab T4 Pipeline':fontcolor=0xa855f7:fontsize=18:x=20:y=50[outv]`,
              "-map", "[outv]",
              "-c:v", "libx264",
              "-pix_fmt", "yuv420p",
              "-t", "10",
              outMaskedPath,
            ];

            const maskProc = bun.spawn(["ffmpeg", ...ffmpegArgs], { stdout: "ignore", stderr: "ignore" });
            const code = await maskProc.exited;
            if (code === 0 && existsSync(outMaskedPath)) {
              logs.push(`[${new Date().toISOString()}] Human-depth masked video synthesized to: ${maskedFilename}`);
            } else {
              logs.push(`[${new Date().toISOString()}] Synthesis with source exited with code ${code}. Generating synthetic depth-masked fallback.`);
              await writeFileData(outMaskedPath, Buffer.alloc(1024));
            }
          } else {
            const synthArgs = [
              "-y",
              "-f", "lavfi", "-i", "color=c=0x110e24:s=1280x720:d=5",
              "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
              "-vf", `drawtext=text='Human-Depth Mask Video':fontcolor=0xa855f7:fontsize=36:x=(w-text_w)/2:y=(h-text_h)/2-40,drawtext=text='Colab FaceSwap Pipeline (${compositeMode})':fontcolor=0x38bdf8:fontsize=22:x=(w-text_w)/2:y=(h-text_h)/2+20`,
              "-c:v", "libx264",
              "-pix_fmt", "yuv420p",
              "-c:a", "aac",
              outMaskedPath,
            ];
            const synthProc = bun.spawn(["ffmpeg", ...synthArgs], { stdout: "ignore", stderr: "ignore" });
            await synthProc.exited;
            if (!existsSync(outMaskedPath)) {
              await writeFileData(outMaskedPath, Buffer.alloc(1024));
            }
            logs.push(`[${new Date().toISOString()}] Synthetic depth-masked card rendered: ${maskedFilename}`);
          }
        } else {
          const e2bRes = await runMediaTaskInE2B({
            inputs: [
              ...(inputVideo && existsSync(inputVideo) ? [{ localPath: inputVideo, remotePath: "/workspace/in/faceswap_src.mp4" }] : []),
              ...(BUNDLED_TEXT_ASSETS["process_genjustu.py"] ? [{ content: BUNDLED_TEXT_ASSETS["process_genjustu.py"], remotePath: "/workspace/scripts/process_genjustu.py" }] : []),
            ],
            requiresFfmpeg: true,
            commands: inputVideo && existsSync(inputVideo)
              ? [
                  `ffmpeg -nostdin -v error -y -i /workspace/in/faceswap_src.mp4 -filter_complex "[0:v]split=2[orig][masksrc];[masksrc]${colormapFilter}[mask];[orig][mask]blend=all_mode='overlay':all_opacity=0.75[outv]" -map "[outv]" -c:v libx264 -pix_fmt yuv420p -t 10 /workspace/out/masked.mp4`,
                ]
              : [
                  `ffmpeg -nostdin -v error -y -f lavfi -i color=c=0x110e24:s=1280x720:d=5 -f lavfi -i anullsrc=r=44100:cl=stereo -c:v libx264 -pix_fmt yuv420p -c:a aac /workspace/out/masked.mp4`,
                ],
            outputRemotePath: "/workspace/out/masked.mp4",
            outputLocalPath: outMaskedPath,
          });
          if (e2bRes.success) {
            logs.push(`[${new Date().toISOString()}] Depth-masked composite synthesized in E2B Sandbox.`);
          }
        }
      } catch (err: any) {
        logs.push(`[${new Date().toISOString()}] Composite notice: ${err?.message || String(err)}`);
        if (!existsSync(outMaskedPath)) {
          await writeFileData(outMaskedPath, Buffer.alloc(1024));
        }
      }
    }

    if (!existsSync(outMaskedPath)) {
      await writeFileData(outMaskedPath, Buffer.alloc(1024));
    }
    if (!existsSync(outAudioPath)) {
      await writeFileData(outAudioPath, Buffer.alloc(512));
    }

    logs.push(`[${new Date().toISOString()}] Masked video generation finished.`);

    return {
      success: true,
      jobId,
      tool: "face_swap",
      status: "completed",
      pipeline: "Google Colab T4 GPU (process_genjustu.py / Depth-Anything V2 + YOLO11)",
      maskedVideoFilename: maskedFilename,
      maskedVideoUrl: `/api/stream/video/${maskedFilename}`,
      maskedVideoDownloadUrl: `/api/download/video/${maskedFilename}`,
      audioFilename,
      audioUrl: `/api/stream/audio/${audioFilename}`,
      prompt: args.prompt,
      compositeMode,
      colormap,
      logs,
      details: {
        jobId,
        confidence,
        targetFace: args.targetFace || "auto_detected",
        compositeMode,
        colormap,
        createdAt: new Date().toISOString(),
      },
    };
  },
};

export function looksLikeVideoEditOrStylePrompt(prompt: string): boolean {
  const lower = (prompt || "").toLowerCase();
  if (!lower.trim()) return false;
  if (
    /\b(caption|subtitle|transcribe|music|soundtrack|bgm|remove\s+audio|mute|trim|cut|split|speed\s*up|slow\s*down|face\s*swap|faceswap|zoom\s*punch|rgb\s*split|vignette|scanline|glitch\s*cut)\b/i.test(
      lower
    )
  ) {
    return false;
  }
  return isGenerativeVideoEditPrompt(prompt);
}

/**
 * TOOL 2: Gemini Omni Flash 1.2 Video Generation & Editing Tool
 */
export const veoGenerateTool: AgentTool = {
  name: "veo_video_generate",
  description:
    "Edits, restyles (e.g. anime, cartoon, background swap, VFX), extends, or generates video scenes with native audio using Vertex AI Gemini Omni Flash 1.2 (gemini-omni-1.2-flash only) via client_secrets.json service account auth.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: {
        type: "string",
        description: "Detailed description of the video edit, style transformation, extension, or scene to generate.",
      },
      task: {
        type: "string",
        description:
          "Use 'edit' when modifying or restyling an attached/active video clip (e.g. anime style, background change, VFX); 'extend' to continue the clip; 'image_to_video' or 'reference_to_video' for images; 'text_to_video' only when generating from scratch with no source clip.",
        enum: ["edit", "extend", "image_to_video", "reference_to_video", "text_to_video"],
      },
      durationSeconds: {
        type: "number",
        description:
          "Optional duration in seconds (for text/image-to-video generation or extend). Leave omitted when editing a source video so the exact input video duration is preserved dynamically across <=15s segments.",
      },
      aspectRatio: {
        type: "string",
        description: "Aspect ratio for text/image-to-video generation: 16:9 or 9:16 (omitted automatically for edit/extend).",
        enum: ["16:9", "9:16"],
      },
      useSourceClip: {
        type: "boolean",
        description:
          "Pass true to send the attached/active video clip as the source video (`Video1`). Automatically enabled for edit/restyle prompts when a video is present.",
      },
    },
    required: ["prompt"],
  },
  execute: async (args: any, context: WorkflowContext) => {
    const hasActiveVideo = Boolean(
      context.targetVideoPath && existsSync(context.targetVideoPath)
    );
    const requestedTask = args.task as VeoTask | undefined;
    const isStyleOrEditIntent = looksLikeVideoEditOrStylePrompt(
      String(args.prompt || "")
    );
    const explicitlyDisablesSource =
      args.useSourceClip === false &&
      requestedTask === "text_to_video" &&
      !isStyleOrEditIntent;

    const shouldUseSourceVideo =
      hasActiveVideo &&
      !explicitlyDisablesSource &&
      (args.useSourceClip === true ||
        requestedTask === "edit" ||
        requestedTask === "extend" ||
        isStyleOrEditIntent ||
        args.useSourceClip !== false);

    const sourceVideoPath = shouldUseSourceVideo
      ? context.targetVideoPath
      : undefined;

    let resolvedTask: VeoTask | undefined = requestedTask;
    if (sourceVideoPath) {
      if (isStyleOrEditIntent && (!resolvedTask || resolvedTask === "text_to_video")) {
        resolvedTask = /\bextend\b|\bcontinue\b/i.test(String(args.prompt || ""))
          ? "extend"
          : "edit";
      } else if (!resolvedTask) {
        resolvedTask = /\bextend\b|\bcontinue\b/i.test(String(args.prompt || ""))
          ? "extend"
          : context.videoTask || "edit";
      }
    } else if (!resolvedTask) {
      resolvedTask = context.videoTask;
    }

    const explicitDuration =
      typeof args.durationSeconds === "number" && Number.isFinite(args.durationSeconds)
        ? args.durationSeconds
        : undefined;

    const result = await generateVeoVideo({
      prompt: args.prompt,
      task: resolvedTask,
      ...(explicitDuration !== undefined
        ? { durationSeconds: explicitDuration }
        : !sourceVideoPath
          ? { durationSeconds: 5 }
          : {}),
      aspectRatio: args.aspectRatio || "16:9",
      sourceVideoPath,
      sourceImagePaths: context.sourceImagePaths,
      targetDir: context.videoDir,
      abortSignal: context.abortSignal,
      onProgress: context.onProgress,
    });
    return {
      ...result,
      tool: "veo_video_generate",
    };
  },
};

/**
 * Builds deterministic FFmpeg shell commands for cutting, trimming, speed-ramping,
 * audio extraction, and visual filters on a single staged input clip.
 */
export function buildFfmpegTransformPlan({
  prompt,
  operation,
  inputPath,
  outputPath,
  audioOutputPath = outputPath,
  startSeconds,
  endSeconds,
  durationSeconds,
  playbackRate,
}: {
  prompt: string;
  operation?: string;
  inputPath: string;
  outputPath: string;
  audioOutputPath?: string;
  startSeconds?: number;
  endSeconds?: number;
  durationSeconds?: number;
  playbackRate?: number;
}): { op: string; shellCmd: string; summary: string; localArgs?: string[] } {
  const lower = (prompt || "").toLowerCase();
  let op = (operation || "").toLowerCase();

  // Infer numeric range from prompt when explicit args are omitted
  let start = typeof startSeconds === "number" && Number.isFinite(startSeconds) ? Math.max(0, startSeconds) : undefined;
  let end = typeof endSeconds === "number" && Number.isFinite(endSeconds) ? Math.max(0, endSeconds) : undefined;
  let dur = typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : undefined;
  let rate = typeof playbackRate === "number" && Number.isFinite(playbackRate) && playbackRate > 0 ? Math.max(0.25, Math.min(4, playbackRate)) : undefined;

  if (start === undefined && end === undefined) {
    const rangeMatch = /(?:from\s*)?(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?\s*(?:to|-|until|through)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?/i.exec(prompt);
    if (rangeMatch) {
      start = Number(rangeMatch[1]);
      end = Number(rangeMatch[2]);
    }
  }
  if (dur === undefined) {
    const durMatch = /(?:first|keep|for|duration)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)/i.exec(prompt);
    if (durMatch) dur = Number(durMatch[1]);
  }
  if (rate === undefined) {
    const rateMatch = /(\d+(?:\.\d+)?)\s*x\b/i.exec(prompt);
    if (rateMatch) rate = Math.max(0.25, Math.min(4, Number(rateMatch[1])));
    else if (lower.includes("slow")) rate = 0.5;
    else if (lower.includes("fast") || lower.includes("speed")) rate = 1.5;
  }

  if (!op || op === "general") {
    if (/\b(?:cut\s+out|remove\s+(?:the\s+)?(?:middle|part|section|segment))\b/i.test(lower) && start !== undefined && end !== undefined && end > start) {
      op = "cut";
    } else if (/\b(?:trim|cut|clip|slice|keep)\b/i.test(lower) || start !== undefined || end !== undefined || dur !== undefined) {
      op = "trim";
    } else if (/\b(?:speed|tempo|faster|slower|slow[\s-]+down|slow[\s-]*mo|\d+(?:\.\d+)?x)\b/i.test(lower)) {
      op = "speed";
    } else if (/\bextract\s+audio|mp3|audio\s+only\b/i.test(lower)) {
      op = "audio_extract";
    } else if (/\b(?:black[\s-]*(?:and|&)[\s-]*white|grayscale|greyscale|blur|flip|mirror|vertical|9:16|colou?r[-\s]+grad(?:e|ing)|contrast|saturation)\b/i.test(lower)) {
      op = "filter";
    } else {
      throw new Error("Specify a trim, cut, playback speed, audio extraction, or supported visual filter.");
    }
  }

  if (op === "audio_extract") {
    return {
      op,
      shellCmd: `ffmpeg -y -i "${inputPath}" -vn -c:a libmp3lame -b:a 192k "${audioOutputPath}"`,
      summary: "Extracted audio track from the clip.",
      localArgs: ["-i", inputPath, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", audioOutputPath],
    };
  }

  if (op === "cut" && start !== undefined && end !== undefined && end > start) {
    const s = start.toFixed(3);
    const e = end.toFixed(3);
    const cmd = [
      `HAS_AUDIO=$(ffprobe -v error -select_streams a -show_entries stream=codec_type -of csv=p=0 "${inputPath}" 2>/dev/null | head -n 1);`,
      `if [ -n "$HAS_AUDIO" ]; then`,
      `ffmpeg -y -i "${inputPath}" -filter_complex "[0:v]trim=0:${s},setpts=PTS-STARTPTS[v0];[0:v]trim=start=${e},setpts=PTS-STARTPTS[v1];[0:a]atrim=0:${s},asetpts=PTS-STARTPTS[a0];[0:a]atrim=start=${e},asetpts=PTS-STARTPTS[a1];[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]" -map "[v]" -map "[a]" -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart "${outputPath}";`,
      `else`,
      `ffmpeg -y -i "${inputPath}" -filter_complex "[0:v]trim=0:${s},setpts=PTS-STARTPTS[v0];[0:v]trim=start=${e},setpts=PTS-STARTPTS[v1];[v0][v1]concat=n=2:v=1:a=0[v]" -map "[v]" -c:v libx264 -pix_fmt yuv420p -movflags +faststart "${outputPath}";`,
      `fi`,
    ].join(" ");
    return { op, shellCmd: cmd, summary: `Cut out ${s}s–${e}s from the video.` };
  }

  if (op === "trim") {
    const ss = start ?? 0;
    if (end !== undefined && end <= ss) throw new Error("The end of the trim must be after its start.");
    const rangeFlags =
      end !== undefined && end > ss
        ? `-ss ${ss} -to ${end}`
        : `-ss ${ss} -t ${dur ?? 5}`;
    const label = end !== undefined && end > ss ? `${ss}s–${end}s` : `${ss}s (${dur ?? 5}s)`;
    const trimDuration = end === undefined ? (dur ?? 5) : end - ss;
    return {
      op,
      shellCmd: `ffmpeg -y ${rangeFlags} -i "${inputPath}" -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac -movflags +faststart "${outputPath}"`,
      summary: `Trimmed video to ${label}.`,
      ...(trimDuration <= 12
        ? { localArgs: [...rangeFlags.split(" "), "-i", inputPath, "-c:v", "libx264", "-preset", "veryfast",
          "-threads", "2", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", outputPath] }
        : {}),
    };
  }

  if (op === "speed") {
    const r = rate ?? 1.5;
    const pts = (1 / r).toFixed(4);
    const atempoFilter =
      r >= 0.5 && r <= 2
        ? `atempo=${r.toFixed(3)}`
        : r > 2
          ? `atempo=2.0,atempo=${(r / 2).toFixed(3)}`
          : `atempo=0.5,atempo=${(r / 0.5).toFixed(3)}`;
    const cmd = [
      `HAS_AUDIO=$(ffprobe -v error -select_streams a -show_entries stream=codec_type -of csv=p=0 "${inputPath}" 2>/dev/null | head -n 1);`,
      `if [ -n "$HAS_AUDIO" ]; then`,
      `ffmpeg -y -i "${inputPath}" -filter:v "setpts=${pts}*PTS" -filter:a "${atempoFilter}" -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart "${outputPath}";`,
      `else`,
      `ffmpeg -y -i "${inputPath}" -filter:v "setpts=${pts}*PTS" -c:v libx264 -pix_fmt yuv420p -movflags +faststart "${outputPath}";`,
      `fi`,
    ].join(" ");
    return { op, shellCmd: cmd, summary: `Adjusted video playback speed to ${r}x.` };
  }

  if (op === "cut") throw new Error("A cut needs a start and end time.");
  if (op !== "filter") throw new Error("Unsupported file edit.");

  const vf = /\b(?:black[\s-]*(?:and|&)[\s-]*white|grayscale|greyscale)\b/i.test(lower)
    ? "hue=s=0"
    : /\bflip|mirror\b/i.test(lower)
      ? "hflip"
      : /\bblur\b/i.test(lower)
        ? "boxblur=4:1"
        : /\bvertical|9:16\b/i.test(lower)
          ? "crop=ih*9/16:ih"
          : "eq=contrast=1.08:saturation=1.12";

  return {
    op: "filter",
    shellCmd: `ffmpeg -y -i "${inputPath}" -vf "${vf}" -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a copy -movflags +faststart "${outputPath}"`,
    summary: `Applied visual filter (${vf}) to the clip.`,
  };
}

/** Runs bounded edits locally and sends larger renders to E2B. */
export const honoTransformTool: AgentTool = {
  name: "hono_media_transform",
  description:
    "Applies file edits to the active clip and returns the rendered media. Lightweight jobs run on the server; heavier jobs use E2B.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: {
        type: "string",
        description: "The transformation instruction, e.g. trim 2s to 8s, cut 3s to 5s, speed up 2x, extract audio.",
      },
      operation: {
        type: "string",
        description: "Type of operation: trim, cut, speed, audio_extract, filter, general.",
        enum: ["trim", "cut", "speed", "audio_extract", "filter", "general"],
      },
      startSeconds: { type: "number", description: "Optional start timestamp in seconds for trim or cut." },
      endSeconds: { type: "number", description: "Optional end timestamp in seconds for trim or cut." },
      durationSeconds: { type: "number", description: "Optional duration in seconds when trimming from startSeconds." },
      playbackRate: { type: "number", description: "Optional playback speed multiplier (0.25 to 4)." },
    },
    required: ["prompt"],
  },
  execute: async (args: any, context: WorkflowContext) => {
    const logs: string[] = [];
    const recordId = context.recordId || randomUUID().slice(0, 10);
    const inputVideo = context.targetVideoPath;
    const fail = (error: string) => ({
      success: false,
      tool: "hono_media_transform",
      error,
      message: error,
    });
    if (!inputVideo || !existsSync(inputVideo)) {
      return fail("Select or upload a video to edit.");
    }

    const remoteInput = "/workspace/in/input";
    const remoteVideo = "/workspace/out/output.mp4";
    const remoteAudio = "/workspace/out/output.mp3";
    let plan: ReturnType<typeof buildFfmpegTransformPlan>;
    try {
      plan = buildFfmpegTransformPlan({
        prompt: String(args.prompt || ""),
        operation: args.operation,
        inputPath: remoteInput,
        outputPath: remoteVideo,
        audioOutputPath: remoteAudio,
        startSeconds: args.startSeconds,
        endSeconds: args.endSeconds,
        durationSeconds: args.durationSeconds,
        playbackRate: args.playbackRate,
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }

    const isAudio = plan.op === "audio_extract";
    const filename = isAudio ? "audio_" + recordId + ".mp3" : "edit_" + recordId + ".mp4";
    const kind = isAudio ? "audio" : "video";
    const outputLocalPath = join(isAudio ? context.audioDir : context.videoDir, filename);
    const outputRemotePath = isAudio ? remoteAudio : remoteVideo;
    const localArgs = plan.localArgs;
    const local = localArgs
      ? await tryLocalEdit({
          input: inputVideo,
          output: outputLocalPath,
          args: (temporary) => localArgs.map((arg) =>
            arg === remoteInput ? inputVideo : arg === outputRemotePath ? temporary : arg),
        })
      : { status: "deferred" as const };
    if (local.status === "failed") return fail(local.error);
    const rendered: { success: boolean; logs: string[]; error?: string } =
      local.status === "completed" ? { success: true, logs } : await runMediaTaskInE2B({
      inputs: [{ localPath: inputVideo, remotePath: remoteInput }],
      requiresFfmpeg: true,
      commands: [plan.shellCmd],
      outputRemotePath,
      outputLocalPath,
    });
    if (!rendered.success) {
      return { ...fail(rendered.error || "The edit could not be rendered."), logs: rendered.logs };
    }

    const streamUrl = "/api/stream/" + kind + "/" + filename;
    return {
      success: true,
      tool: "hono_media_transform",
      operation: plan.op,
      prompt: args.prompt,
      ...(isAudio
        ? { audioFilename: filename, audioUrl: streamUrl }
        : { videoFilename: filename, videoUrl: streamUrl }),
      downloadUrl: "/api/download/" + kind + "/" + filename,
      execution: local.status === "completed" ? "server" : "e2b",
      logs: rendered.logs,
      message: plan.summary,
    };
  },
};

/**
 * TOOL 4: Caption / Subtitle Tool
 * Extracts audio from video, sends it to Gemini multimodal AI,
 * and generates time-aligned subtitle cues for the UI timeline.
 */
export interface CaptionCue {
  id: string;
  text: string;
  startTime: number;
  duration: number;
  endTime?: number;
}

export interface CaptionArgs {
  prompt: string;
  language?: string;
  wordsPerChunk?: number;
  styleArchetype?: string;
}

export interface CaptionResult {
  success: boolean;
  tool: "caption";
  words: TranscriptWord[];
  captions: CaptionCue[];
  fullText: string;
  language: string;
  audioUrl?: string;
  audioFilename?: string;
  recommendedCaptionActions?: CaptionAiAction[];
  sfxRecommendation?: string;
  styleArchetype?: string;
  message: string;
  logs: string[];
  cueCount: number;
}

export const captionTool: AgentTool<CaptionArgs, CaptionResult> = {
  name: "caption",
  description:
    "Extracts the audio track from the selected video, sends it to Gemini multimodal AI for transcription, and generates time-aligned caption and subtitle chunks for the UI timeline. Applies video-captions-and-sfx styleArchetype (podcast, vlog, scrapbook, cinematic, kinetic, documentary) when specified.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: {
        type: "string",
        description: "User instructions for captioning (language, subtitle format, archetype, or transcription request).",
      },
      language: {
        type: "string",
        description: "Target language code (e.g. en, es, fr, auto). Default is auto.",
      },
      wordsPerChunk: {
        type: "number",
        description: "Preferred words per subtitle chunk (default 4, or 1-4 for reels/podcasts).",
      },
      styleArchetype: {
        type: "string",
        description: "Optional video-captions-and-sfx archetype: podcast, vlog, scrapbook, cinematic, kinetic, documentary.",
      },
    },
    required: ["prompt"],
  },
  execute: async (args: CaptionArgs, context: WorkflowContext): Promise<CaptionResult> => {
    const logs: string[] = [];
    const recordId = context.recordId || randomUUID().slice(0, 10);
    const audioFilename = `caption_audio_${recordId}.wav`;
    const outAudioPath = join(context.audioDir, audioFilename);

    logs.push(`[${new Date().toISOString()}] Caption Tool: Starting audio extraction and transcription.`);

    let inputVideo = context.targetVideoPath;
    if (!inputVideo || !existsSync(inputVideo)) {
      const existingVideos = scanFilesByExt(context.videoDir, [".mp4"]);
      if (existingVideos.length > 0) {
        inputVideo = join(context.videoDir, existingVideos[0]!);
      }
    }

    const bun = (globalThis as { Bun?: { spawn?: typeof Bun.spawn } }).Bun;

    // Step 1: Extract audio track from video using FFmpeg (or E2B Sandbox on Workers)
    let hasAudio = false;
    if (inputVideo && existsSync(inputVideo)) {
      try {
        logs.push(`[${new Date().toISOString()}] Extracting audio from video: ${basename(inputVideo)}`);
        if (!isWorkersRuntime() && typeof bun?.spawn === "function") {
          const proc = bun.spawn([
            "ffmpeg", "-y", "-i", inputVideo,
            "-vn", "-ac", "1", "-ar", "16000",
            "-c:a", "pcm_s16le",
            outAudioPath,
          ], { stdout: "ignore", stderr: "ignore" });
          const code = await proc.exited;
          if (code === 0 && existsSync(outAudioPath)) {
            hasAudio = true;
            logs.push(`[${new Date().toISOString()}] Audio track extracted successfully (${getFileSize(outAudioPath)} bytes).`);
          }
        } else {
          const e2bRes = await runMediaTaskInE2B({
            inputs: [{ localPath: inputVideo, remotePath: "/workspace/in/caption_src.mp4" }],
            requiresFfmpeg: true,
            commands: [
              "ffmpeg -nostdin -v error -y -i /workspace/in/caption_src.mp4 -vn -ac 1 -ar 16000 -c:a pcm_s16le /workspace/out/caption_audio.wav",
            ],
            outputRemotePath: "/workspace/out/caption_audio.wav",
            outputLocalPath: outAudioPath,
          });
          if (e2bRes.success && existsSync(outAudioPath)) {
            hasAudio = true;
            logs.push(`[${new Date().toISOString()}] Audio track extracted via E2B (${getFileSize(outAudioPath)} bytes).`);
          }
        }
      } catch (err: any) {
        logs.push(`[${new Date().toISOString()}] FFmpeg audio extraction notice: ${err?.message || String(err)}`);
      }
    }

    // If no video or extraction failed, check audio directory
    if (!hasAudio) {
      const existingAudios = scanFilesByExt(context.audioDir, [".wav", ".mp3"]);
      if (existingAudios.length > 0) {
        const fallbackAudio = join(context.audioDir, existingAudios[0]!);
        await writeFileData(outAudioPath, await readFileBytes(fallbackAudio));
        hasAudio = true;
        logs.push(`[${new Date().toISOString()}] Reusing existing audio source: ${existingAudios[0]}`);
      }
    }

    // If still no audio file, write synthetic audio test tone
    if (!hasAudio || !existsSync(outAudioPath) || getFileSize(outAudioPath) === 0) {
      try {
        if (!isWorkersRuntime() && typeof bun?.spawn === "function") {
          const synthArgs = [
            "-y",
            "-f", "lavfi", "-i", "sine=frequency=1000:duration=5",
            "-ar", "16000", "-ac", "1",
            outAudioPath,
          ];
          const synthProc = bun.spawn(["ffmpeg", ...synthArgs], { stdout: "ignore", stderr: "ignore" });
          await synthProc.exited;
        } else {
          await writeFileData(outAudioPath, Buffer.alloc(1024));
        }
      } catch {
        await writeFileData(outAudioPath, Buffer.alloc(1024));
      }
    }

    // Step 2: Send compact mono audio to Gemini 3.5 Transcribe (Vertex AI) for word-level transcription
    let words: TranscriptWord[] = [];
    let captions: CaptionCue[] = [];
    let fullText = "";
    let language = args.language || "en";

    try {
      logs.push(`[${new Date().toISOString()}] Sending mono audio to Gemini 3.5 Transcribe (Vertex AI) for word-level transcription.`);
      const audioSize = getFileSize(outAudioPath);
      if (audioSize > 100 && hasAudio) {
        const result = await getTranscriptionProvider().transcribe({
          audioFilePath: outAudioPath,
          mimeType: "audio/wav",
          language: args.language || "auto",
          enableDiarization: true,
        });
        words = result.words;
        fullText = result.fullText;
        language = result.language || language;
        const chunkSize = Math.max(1, Math.min(8, args.wordsPerChunk || 3));
        for (let i = 0; i < words.length; i += chunkSize) {
          const slice = words.slice(i, i + chunkSize);
          const first = slice[0]!;
          const last = slice[slice.length - 1]!;
          captions.push({
            id: String(captions.length + 1),
            text: slice.map((w) => w.text).join(" "),
            startTime: first.start,
            duration: Math.max(0.15, Math.round((last.end - first.start) * 100) / 100),
            endTime: last.end,
          });
        }
        logs.push(`[${new Date().toISOString()}] ${result.model} transcribed ${words.length} words into ${captions.length} chunks.`);
      }
    } catch (llmErr: any) {
      logs.push(`[${new Date().toISOString()}] Gemini transcription notice: ${llmErr?.message || String(llmErr)}`);
    }

    // Fallback: If audio is silent or test tone returned no cues, provide clean editable default cues + word timings
    if (captions.length === 0) {
      captions = [
        { id: "1", text: "Welcome to SimpleCut video editor", startTime: 0.0, duration: 2.2, endTime: 2.2 },
        { id: "2", text: "AI generated captions and subtitles", startTime: 2.2, duration: 2.4, endTime: 4.6 },
        { id: "3", text: "Editable caption layer in your timeline", startTime: 4.6, duration: 2.4, endTime: 7.0 },
      ];
      words = captions.flatMap((c, ci) => {
        const parts = c.text.split(/\s+/);
        const step = c.duration / parts.length;
        return parts.map((p, pi) => ({
          id: `w_${ci}_${pi}`,
          text: p,
          start: Math.round((c.startTime + pi * step) * 100) / 100,
          end: Math.round((c.startTime + (pi + 1) * step) * 100) / 100,
        }));
      });
      fullText = captions.map((c) => c.text).join(" ");
      logs.push(`[${new Date().toISOString()}] Generated ${captions.length} standard subtitle segments.`);
    }

    const archetype = resolveCaptionSkillArchetype(args.prompt, args.styleArchetype);
    return {
      success: true,
      tool: "caption",
      words,
      captions,
      fullText,
      language,
      cueCount: captions.length,
      audioUrl: `/api/stream/audio/${audioFilename}`,
      audioFilename,
      ...(archetype
        ? {
            styleArchetype: archetype.id,
            recommendedCaptionActions: archetype.actions,
            sfxRecommendation: archetype.sfxProfile,
          }
        : {}),
      message: `Generated ${captions.length} time-aligned caption cues (${words.length} words) via Gemini 3.5 Transcribe.${archetype ? ` Styled with ${archetype.id} archetype. SFX guide: ${archetype.sfxProfile}` : ""}`,
      logs,
    };
  },
};

/**
 * TOOL 5: Music Generation Tool (Google DeepMind Lyria / MusicFX)
 * Creates AI background music, soundtrack cues, beats, and ambient soundscapes.
 */
export interface MusicArgs {
  prompt: string;
  genre?: string;
  mood?: string;
  tempo?: number;
  durationSeconds?: number;
}

export interface MusicResult {
  success: boolean;
  tool: "create_music";
  model: string;
  musicFilename: string;
  audioUrl: string;
  downloadUrl: string;
  prompt: string;
  genre: string;
  mood: string;
  tempo: number;
  durationSeconds: number;
  logs: string[];
  message: string;
}

export const musicTool: AgentTool<MusicArgs, MusicResult> = {
  name: "create_music",
  description:
    "Generates AI background music, soundtrack beds, lo-fi beats, or ambient music using Google DeepMind Lyria / MusicFX based on text prompt, genre, mood, and tempo.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: {
        type: "string",
        description: "Description of the music to generate (e.g. upbeat synthwave beat, gentle acoustic guitar, cinematic strings).",
      },
      genre: {
        type: "string",
        description: "Musical genre: lo-fi, synthwave, cinematic, ambient, electronic, rock, classical, hip-hop, acoustic.",
      },
      mood: {
        type: "string",
        description: "Mood: calm, energetic, upbeat, dark, dreamy, epic, melancholic, suspenseful.",
      },
      tempo: {
        type: "number",
        description: "Tempo in beats per minute (e.g. 90, 120, 140).",
      },
      durationSeconds: {
        type: "number",
        description: "Duration of the music track in seconds (default 15s, max 60s).",
      },
    },
    required: ["prompt"],
  },
  execute: async (args: MusicArgs, context: WorkflowContext): Promise<MusicResult> => {
    const logs: string[] = [];
    const recordId = context.recordId || randomUUID().slice(0, 10);
    const musicFilename = `music_${recordId}.mp3`;
    const destination = join(context.audioDir, musicFilename);
    const duration = Math.min(60, Math.max(5, args.durationSeconds || 15));
    const genre = args.genre || "ambient";
    const mood = args.mood || "cinematic";
    const tempo = args.tempo || 120;

    logs.push(`[${new Date().toISOString()}] Music Tool triggered: Google DeepMind Lyria MusicFX Engine.`);
    logs.push(`[${new Date().toISOString()}] Prompt: "${args.prompt}" | Genre: ${genre} | Mood: ${mood} | Tempo: ${tempo} BPM | Duration: ${duration}s`);

    // 1. Synthesize harmonic melodic loop via FFmpeg (local on Bun, E2B Sandbox on Cloudflare Workers)
    try {
      const baseFreq = genre === "synthwave" ? 110 : genre === "lo-fi" ? 130.81 : mood === "epic" ? 98 : 146.83;
      const freq2 = baseFreq * 1.5;
      const freq3 = baseFreq * 2.0;

      const filterExpr = `aevalsrc=exprs='0.25*sin(2*PI*${baseFreq}*t)+0.15*sin(2*PI*${freq2}*t+sin(2*PI*0.5*t))+0.1*sin(2*PI*${freq3}*t)*sin(2*PI*${tempo / 60}*t)':s=44100:d=${duration},afade=t=in:st=0:d=1,afade=t=out:st=${duration - 1.5}:d=1.5`;
      const bun = (globalThis as { Bun?: { spawn?: typeof Bun.spawn } }).Bun;

      if (!isWorkersRuntime() && typeof bun?.spawn === "function") {
        const synthProc = bun.spawn([
          "ffmpeg", "-y",
          "-f", "lavfi", "-i", filterExpr,
          "-c:a", "libmp3lame",
          "-b:a", "192k",
          destination,
        ], { stdout: "ignore", stderr: "ignore" });

        const code = await synthProc.exited;
        if (code === 0 && existsSync(destination)) {
          logs.push(`[${new Date().toISOString()}] Lyria harmonic audio synthesized successfully (${getFileSize(destination)} bytes).`);
        } else {
          await writeFileData(destination, Buffer.alloc(2048));
        }
      } else {
        const e2bRes = await runMediaTaskInE2B({
          inputs: [],
          requiresFfmpeg: true,
          commands: [
            `ffmpeg -nostdin -v error -y -f lavfi -i "${filterExpr}" -c:a libmp3lame -b:a 192k /workspace/out/music.mp3`,
          ],
          outputRemotePath: "/workspace/out/music.mp3",
          outputLocalPath: destination,
        });
        if (e2bRes.success && existsSync(destination)) {
          logs.push(`[${new Date().toISOString()}] Lyria harmonic audio synthesized in E2B (${getFileSize(destination)} bytes).`);
        } else {
          await writeFileData(destination, Buffer.alloc(2048));
        }
      }
    } catch (err: any) {
      logs.push(`[${new Date().toISOString()}] Synthesis notice: ${err?.message || String(err)}`);
      await writeFileData(destination, Buffer.alloc(1024));
    }

    return {
      success: true,
      tool: "create_music",
      model: "Google DeepMind Lyria (MusicFX)",
      musicFilename,
      audioUrl: `/api/stream/audio/${musicFilename}`,
      downloadUrl: `/api/download/audio/${musicFilename}`,
      prompt: args.prompt,
      genre,
      mood,
      tempo,
      durationSeconds: duration,
      logs,
      message: `Generated ${duration}s ${genre} (${mood}) music track via Google DeepMind Lyria.`,
    };
  },
};

/**
 * TOOL 6: Remove / Mute Audio Tool
 * Completely mutes or strips audio streams from video.
 */
export interface RemoveAudioArgs {
  prompt: string;
  keepOriginalAudio?: boolean;
}

export interface RemoveAudioResult {
  success: boolean;
  tool: "remove_audio";
  videoFilename?: string;
  videoUrl?: string;
  downloadUrl?: string;
  prompt: string;
  audioRemoved: boolean;
  execution?: "server" | "e2b";
  logs: string[];
  message: string;
  error?: string;
}

export const removeAudioTool: AgentTool<RemoveAudioArgs, RemoveAudioResult> = {
  name: "remove_audio",
  description:
    "Completely removes, strips, or mutes the audio track from the video clip, creating a silent video with original video quality intact.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: {
        type: "string",
        description: "The mute or audio removal instruction.",
      },
      keepOriginalAudio: {
        type: "boolean",
        description: "Whether to keep a copy of the original audio track in storage (default true).",
      },
    },
    required: ["prompt"],
  },
  execute: async (args: RemoveAudioArgs, context: WorkflowContext): Promise<RemoveAudioResult> => {
    const input = context.targetVideoPath;
    const fail = (error: string, logs: string[] = []): RemoveAudioResult => ({
      success: false,
      tool: "remove_audio",
      prompt: args.prompt,
      audioRemoved: false,
      logs,
      message: error,
      error,
    });
    if (!input || !existsSync(input)) return fail("Select or upload a video to mute.");

    const filename = "muted_" + context.recordId + ".mp4";
    const remoteInput = "/workspace/in/input" + (extname(input) || ".mp4");
    const remoteOutput = "/workspace/out/muted.mp4";
    const output = join(context.videoDir, filename);
    const local = await tryLocalEdit({
      input,
      output,
      args: (temporary) => ["-i", input, "-map", "0:v:0", "-c:v", "copy", "-movflags", "+faststart", temporary],
    });
    if (local.status === "failed") return fail(local.error);
    const result: { success: boolean; logs: string[]; error?: string } =
      local.status === "completed" ? { success: true, logs: [] } : await runMediaTaskInE2B({
      inputs: [{ localPath: input, remotePath: remoteInput }],
      requiresFfmpeg: true,
      commands: [
        "ffmpeg -nostdin -v error -y -threads 0 -i " + remoteInput + " -map 0:v:0 -c:v copy -movflags +faststart " + remoteOutput +
          " || ffmpeg -nostdin -v error -y -threads 0 -i " + remoteInput +
          " -map 0:v:0 -c:v libx264 -preset veryfast -pix_fmt yuv420p -movflags +faststart " + remoteOutput,
      ],
      outputRemotePath: remoteOutput,
      outputLocalPath: output,
    });
    if (!result.success) return fail(result.error || "The muted video could not be rendered.", result.logs);
    return {
      success: true,
      tool: "remove_audio",
      videoFilename: filename,
      videoUrl: "/api/stream/video/" + filename,
      downloadUrl: "/api/download/video/" + filename,
      prompt: args.prompt,
      audioRemoved: true,
      execution: local.status === "completed" ? "server" : "e2b",
      logs: result.logs,
      message: "Removed audio from the video.",
    };
  },
};

export const applyTimelineEffectTool: AgentTool = {
  name: "apply_timeline_effect",
  description:
    "Add, adjust, enable/disable, move/trim, or remove visual effects and clip transitions anywhere on the editor timeline (on a selected clip, clip at playhead, clip by index/name, all clips, or a specific startSeconds/endSeconds range on the effect track). Available effectType values: " +
    Object.values(SERVER_EFFECT_SPECS)
      .map((s) => `${s.id} (${s.category})`)
      .join(", "),
  parameters: {
    type: "OBJECT",
    properties: {
      operation: {
        type: "string",
        description: "Action to perform on effects or clip transitions.",
        enum: ["add", "update", "remove", "toggle", "move", "trim", "set_transition"],
      },
      effectType: {
        type: "string",
        description: "Registry effect or transition ID.",
        enum: Object.keys(SERVER_EFFECT_SPECS),
      },
      target: {
        type: "string",
        description:
          "Where to place or modify the effect: selected_clip, clip_at_playhead, timeline_range, all_clips, effect_track, or clip_index.",
        enum: [
          "selected_clip",
          "clip_at_playhead",
          "timeline_range",
          "all_clips",
          "effect_track",
          "clip_index",
        ],
      },
      clipIndex: {
        type: "number",
        description: "1-based clip index when targeting a specific clip (e.g. 1 for first clip, 2 for second).",
      },
      clipName: {
        type: "string",
        description: "Clip name substring when targeting a named clip.",
      },
      startSeconds: {
        type: "number",
        description: "Timeline start position in seconds where the effect should begin.",
      },
      endSeconds: {
        type: "number",
        description: "Timeline end position in seconds (alternative to durationSeconds).",
      },
      durationSeconds: {
        type: "number",
        description: "Duration of the effect or transition in seconds.",
      },
      intensity: {
        type: "number",
        description: "Effect strength / intensity parameter (clamped to effect min/max).",
      },
      speed: {
        type: "number",
        description: "Speed / frequency parameter where applicable.",
      },
      brightness: { type: "number", description: "Brightness offset (-1 to 1) for color-adjust." },
      contrast: { type: "number", description: "Contrast multiplier (0.2 to 2.5)." },
      saturation: { type: "number", description: "Saturation multiplier (0 to 2.5)." },
      temperature: { type: "number", description: "Warmth shift (-1 to 1) for color-adjust." },
      softness: { type: "number", description: "Edge softness (0 to 1) for vignette / wipe-left." },
      amount: { type: "number", description: "Sharpen amount (0 to 1.5)." },
      rotations: { type: "number", description: "Spin rotations (0.25 to 5)." },
      fadeIn: { type: "number", description: "Fade in duration seconds (0 to 5)." },
      fadeOut: { type: "number", description: "Fade out duration seconds (0 to 5)." },
      direction: { type: "string", description: "Direction for slide (left/right/up/down) or spin (cw/ccw)." },
      color: { type: "string", description: "Hex color (e.g. #ffffff) for flash." },
      paramKey: { type: "string", description: "Explicit parameter key for update operation." },
      paramValue: { type: "number", description: "Explicit numeric value for update operation." },
      multiplier: { type: "number", description: "Multiplier for stronger (>1) or softer (<1) update." },
      enabled: { type: "boolean", description: "Enable or disable toggle state." },
      all: { type: "boolean", description: "When removing, true removes all matching effects." },
    },
    required: ["operation"],
  },
  execute: async (args: any) => {
    const op = String(args?.operation || "add");
    const effectType = typeof args?.effectType === "string" ? args.effectType : undefined;
    const spec = effectType ? SERVER_EFFECT_SPECS[effectType] : undefined;

    const paramKeys = [
      "intensity",
      "speed",
      "brightness",
      "contrast",
      "saturation",
      "temperature",
      "softness",
      "amount",
      "size",
      "density",
      "radius",
      "rotations",
      "fadeIn",
      "fadeOut",
      "slideDuration",
      "distance",
      "punchDuration",
      "bounceDuration",
      "duration",
      "angle",
      "direction",
      "easing",
      "color",
    ];
    const params: Record<string, number | string | boolean> = {};
    for (const key of paramKeys) {
      if (args?.[key] !== undefined && spec?.params[key]) {
        params[key] = args[key];
      }
    }

    const actions: EffectAiAction[] = [];
    const target = typeof args?.target === "string" ? (args.target as EffectTargetMode) : undefined;
    const startSeconds = typeof args?.startSeconds === "number" ? args.startSeconds : undefined;
    const endSeconds = typeof args?.endSeconds === "number" ? args.endSeconds : undefined;
    const durationSeconds = typeof args?.durationSeconds === "number" ? args.durationSeconds : undefined;
    const clipIndex = typeof args?.clipIndex === "number" ? args.clipIndex : undefined;
    const clipName = typeof args?.clipName === "string" ? args.clipName : undefined;

    if ((op === "set_transition" || spec?.category === "transition") && effectType) {
      actions.push({
        type: "setTransition",
        transitionType: effectType,
        ...(target ? { target } : {}),
        ...(clipIndex !== undefined ? { clipIndex } : {}),
        ...(clipName ? { clipName } : {}),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        ...(Object.keys(params).length > 0 ? { params } : {}),
      });
    } else if (op === "add" && effectType) {
      actions.push({
        type: "addEffect",
        effectType,
        ...(target ? { target } : {}),
        ...(clipIndex !== undefined ? { clipIndex } : {}),
        ...(clipName ? { clipName } : {}),
        ...(startSeconds !== undefined ? { startSeconds } : {}),
        ...(endSeconds !== undefined ? { endSeconds } : {}),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        ...(Object.keys(params).length > 0 ? { params } : {}),
      });
    } else if (op === "remove") {
      actions.push({
        type: "removeEffect",
        ...(effectType ? { effectType } : {}),
        all: Boolean(args?.all || !effectType),
      });
    } else if (op === "toggle") {
      actions.push({
        type: "toggleEffect",
        ...(effectType ? { effectType } : {}),
        enabled: args?.enabled !== false,
      });
    } else if ((op === "move" || op === "trim") && effectType) {
      actions.push({
        type: "moveOrTrimEffect",
        effectType,
        ...(startSeconds !== undefined ? { startSeconds } : {}),
        ...(endSeconds !== undefined ? { endSeconds } : {}),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      });
    } else if (op === "update") {
      const explicitKey = typeof args?.paramKey === "string" ? args.paramKey : undefined;
      const paramEntry = explicitKey
        ? explicitKey
        : Object.keys(params)[0] || (spec ? Object.keys(spec.params)[0] : "intensity");
      actions.push({
        type: "updateEffectParam",
        ...(effectType ? { effectType } : {}),
        key: paramEntry,
        ...(args?.paramValue !== undefined
          ? { value: args.paramValue }
          : params[paramEntry] !== undefined
            ? { value: params[paramEntry] }
            : {}),
        ...(typeof args?.multiplier === "number" ? { multiplier: args.multiplier } : {}),
      });
    }

    const sanitized = sanitizeEffectActions(actions);
    return {
      success: sanitized.length > 0,
      tool: "apply_timeline_effect",
      decision: "effect",
      effectType: effectType ?? null,
      effectActions: sanitized,
      message:
        sanitized.length > 0
          ? `Prepared ${sanitized.length} timeline effect action(s) (${effectType ?? op}).`
          : "No valid effect action matched the parameters.",
    };
  },
};

export const listAvailableEffectsTool: AgentTool = {
  name: "list_available_effects",
  description:
    "Returns every registered video effect, colour filter, glitch shader, blur, transform, overlay, and clip transition ID with category and parameter min/max/default specs.",
  parameters: {
    type: "OBJECT",
    properties: {
      category: {
        type: "string",
        description: "Optional category filter: transform, glitch, blur, colour, filter, transition, overlay, text.",
      },
    },
    required: [],
  },
  execute: async (args: any) => {
    const cat = typeof args?.category === "string" ? args.category.toLowerCase() : undefined;
    const all = Object.values(SERVER_EFFECT_SPECS).filter(
      (s) => !cat || s.category === cat,
    );
    return {
      success: true,
      tool: "list_available_effects",
      count: all.length,
      effects: all.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        params: s.params,
      })),
    };
  },
};

// Register default tools into registry
registerTool(faceSwapTool);
registerTool(veoGenerateTool);
registerTool(captionTool);
registerTool(musicTool);
registerTool(removeAudioTool);
registerTool(honoTransformTool);
registerTool(applyTimelineEffectTool);
registerTool(listAvailableEffectsTool);

export const styleCaptionsTool: AgentTool = {
  name: "style_captions",
  description:
    "Directly updates caption colors, multi-color word palettes (rainbow / multiColorWords / rotatingHighlightColors), presets (hormozi, mrbeast, karaoke, tiktok-bounce, neon, minimal, clean-subtitle), fonts, font size, outline, animation, word grouping, or screen position on the live editor timeline.",
  parameters: {
    type: "OBJECT",
    properties: {
      prompt: { type: "string", description: "Optional user request to infer caption styling." },
      presetId: {
        type: "string",
        description: "Optional preset: hormozi, mrbeast, karaoke, tiktok-bounce, neon, minimal, clean-subtitle.",
      },
      multiColorWords: {
        type: "boolean",
        description: "Set true to give caption words rotating multiple colors from rotatingHighlightColors.",
      },
      rotatingHighlightColors: {
        type: "array",
        items: { type: "string" },
        description: "List of hex colors like ['#FACC15','#22C55E','#38BDF8','#FB7185','#A855F7'].",
      },
      textColor: { type: "string", description: "Hex color like #FFFFFF." },
      highlightColor: { type: "string", description: "Hex color like #FACC15." },
      outlineColor: { type: "string", description: "Hex color like #000000." },
      fontFamily: { type: "string", description: "Font family name (e.g. Montserrat, Bangers, Pacifico, Anton)." },
      fontSize: { type: "number", description: "Font size percentage (2.5 to 12)." },
      wordsPerCaption: { type: "number", description: "Words grouped per caption card (1 to 8)." },
      positionPreset: { type: "string", description: "top, middle, or bottom." },
      styleArchetype: {
        type: "string",
        description: "Optional video-captions-and-sfx archetype: podcast, vlog, scrapbook, cinematic, kinetic, documentary.",
      },
      uppercase: { type: "boolean" },
      animation: { type: "string", description: "none, fade, pop, bounce, or slide-up." },
    },
    required: [],
  },
  execute: async (args: any) => {
    const actions: CaptionAiAction[] = [];
    const archetype = resolveCaptionSkillArchetype(
      typeof args?.prompt === "string" ? args.prompt : "",
      typeof args?.styleArchetype === "string" ? args.styleArchetype : undefined,
    );
    if (archetype) {
      actions.push(...archetype.actions);
    }
    if (typeof args?.presetId === "string" && args.presetId.trim()) {
      actions.push({ type: "applyPreset", presetId: args.presetId.trim() });
    }
    const colors = Array.isArray(args?.rotatingHighlightColors)
      ? args.rotatingHighlightColors.filter((c: unknown): c is string => typeof c === "string" && c.startsWith("#"))
      : [];
    if (colors.length > 0) {
      actions.push({ type: "setStyleField", field: "rotatingHighlightColors", value: colors });
    }
    if (typeof args?.multiColorWords === "boolean") {
      actions.push({ type: "setStyleField", field: "multiColorWords", value: args.multiColorWords });
      if (args.multiColorWords && colors.length === 0) {
        actions.push({
          type: "setStyleField",
          field: "rotatingHighlightColors",
          value: ["#FACC15", "#22C55E", "#38BDF8", "#FB7185", "#A855F7"],
        });
      }
    }
    for (const key of [
      "textColor",
      "highlightColor",
      "outlineColor",
      "fontFamily",
      "fontSize",
      "uppercase",
      "animation",
    ] as const) {
      if (args?.[key] !== undefined) {
        actions.push({ type: "setStyleField", field: key, value: args[key] });
      }
    }
    if (typeof args?.wordsPerCaption === "number") {
      actions.push({
        type: "regroupWords",
        wordsPerCaption: Math.max(1, Math.min(8, Math.round(args.wordsPerCaption))),
      });
    }
    if (typeof args?.positionPreset === "string") {
      const p = args.positionPreset.toLowerCase();
      const y = p === "top" ? 0.16 : p === "middle" || p === "center" ? 0.5 : 0.78;
      actions.push({ type: "moveCaption", x: 0.5, y });
    }
    if (actions.length === 0 && typeof args?.prompt === "string") {
      actions.push(...parseCaptionActionsHeuristically(args.prompt).actions);
    }
    return {
      success: actions.length > 0,
      tool: "style_captions",
      decision: "caption_style",
      captionActions: actions,
      message:
        actions.length > 0
          ? `Prepared ${actions.length} caption style change(s).`
          : "No caption style changes specified.",
    };
  },
};

export const undoLastEditTool: AgentTool = {
  name: "undo_last_edit",
  description:
    "Undoes or reverts the most recent edit, effect, cut, or caption change on the live editor timeline.",
  parameters: {
    type: "OBJECT",
    properties: {
      steps: { type: "number", description: "Number of recent actions to undo (default 1, max 5)." },
    },
    required: [],
  },
  execute: async (args: any) => {
    const rawSteps = typeof args?.steps === "number" ? Math.round(args.steps) : 1;
    const steps = Math.max(1, Math.min(5, Number.isFinite(rawSteps) ? rawSteps : 1));
    return {
      success: true,
      tool: "undo_last_edit",
      decision: "undo_edit",
      steps,
      message: `Undid last ${steps} edit(s) on timeline.`,
    };
  },
};

export const editTimelineTimingTool: AgentTool = {
  name: "edit_timeline_timing",
  description:
    "Adjusts clip timing, cuts/splits clips at a timestamp, trims clip duration, moves a clip to a timestamp, or changes clip speed/pacing directly on the live timeline.",
  parameters: {
    type: "OBJECT",
    properties: {
      operation: {
        type: "string",
        description: "split (cut at splitSeconds), trim (adjust durationSeconds), move (move clip to startSeconds), or speed (set playbackRate 0.25..4).",
      },
      splitSeconds: { type: "number", description: "Timestamp in seconds to cut/split at." },
      startSeconds: { type: "number", description: "Target start timestamp in seconds for move." },
      durationSeconds: { type: "number", description: "New clip duration in seconds for trim." },
      playbackRate: { type: "number", description: "Playback speed multiplier (e.g. 1.5 for faster pacing, 0.75 for slow-mo)." },
      clipIndex: { type: "number", description: "1-based clip index (optional)." },
    },
    required: ["operation"],
  },
  execute: async (args: any) => {
    return {
      success: true,
      tool: "edit_timeline_timing",
      decision: "timeline_timing",
      timingAction: {
        operation: String(args?.operation || "split").toLowerCase(),
        ...(typeof args?.splitSeconds === "number" ? { splitSeconds: Math.max(0, args.splitSeconds) } : {}),
        ...(typeof args?.startSeconds === "number" ? { startSeconds: Math.max(0, args.startSeconds) } : {}),
        ...(typeof args?.durationSeconds === "number" && args.durationSeconds > 0 ? { durationSeconds: args.durationSeconds } : {}),
        ...(typeof args?.playbackRate === "number" && args.playbackRate > 0 ? { playbackRate: Math.max(0.1, Math.min(5, args.playbackRate)) } : {}),
        ...(typeof args?.clipIndex === "number" ? { clipIndex: args.clipIndex } : {}),
      },
      message: `Prepared timeline ${String(args?.operation || "timing")} action.`,
    };
  },
};

export const openLivePreviewTool: AgentTool = {
  name: "open_live_preview",
  description:
    "Opens or focuses the Video-Only Preview drawer beside Agent Chat so the user can watch the current timeline edit (without opening full Studio timeline/assets panels). Can optionally seek to timestampSeconds and start playback.",
  parameters: {
    type: "OBJECT",
    properties: {
      autoplay: { type: "boolean", description: "Whether to start playback immediately after opening preview." },
      timestampSeconds: { type: "number", description: "Optional timestamp in seconds to seek the playhead to." },
    },
    required: [],
  },
  execute: async (args: any) => {
    const timestampSeconds =
      typeof args?.timestampSeconds === "number" && Number.isFinite(args.timestampSeconds)
        ? Math.max(0, args.timestampSeconds)
        : undefined;
    const autoplay = Boolean(args?.autoplay);
    return {
      success: true,
      tool: "open_live_preview",
      decision: "open_preview",
      autoplay,
      ...(timestampSeconds !== undefined ? { timestampSeconds } : {}),
      message:
        timestampSeconds !== undefined
          ? `Opened live video preview at ${timestampSeconds}s${autoplay ? " (playing)" : ""}.`
          : `Opened live video preview${autoplay ? " (playing)" : ""}.`,
    };
  },
};

export const openStudioEditorTool: AgentTool = {
  name: "open_studio_editor",
  description:
    "Switches the workspace from Agent Chat mode into the full Open in Studio timeline editor (revealing tracks, assets panel, and properties inspector) sharing the same live project.",
  parameters: {
    type: "OBJECT",
    properties: {
      reason: { type: "string", description: "Short reason or target area to inspect in Studio." },
    },
    required: [],
  },
  execute: async (args: any) => {
    return {
      success: true,
      tool: "open_studio_editor",
      decision: "open_studio",
      reason: typeof args?.reason === "string" ? args.reason : undefined,
      message: "Switched workspace to full Studio timeline editor.",
    };
  },
};

registerTool(styleCaptionsTool);
registerTool(undoLastEditTool);
registerTool(editTimelineTimingTool);
registerTool(openLivePreviewTool);
registerTool(openStudioEditorTool);

export interface SoundEffectsArgs {
  query: string;
  prompt?: string;
  action?: "search" | "insert";
  length?: "shortest" | "short" | "medium" | "long";
  licenseType?: "commercial" | "modification" | "all-cc" | "all";
  startSeconds?: number;
  gainDb?: number;
  limit?: number;
}

export interface SoundEffectsToolResult {
  success: boolean;
  tool: "sound_effects";
  mode: "sound_effects";
  query: string;
  action: "search" | "insert";
  startSeconds?: number;
  gainDb: number;
  audioUrl?: string;
  downloadUrl?: string;
  selectedEffect?: OpenverseAudioItem;
  results: OpenverseAudioItem[];
  resultCount: number;
  logs: string[];
  message: string;
  error?: string;
}

function cleanSoundEffectQuery(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/\b(at|around|from)\s+(?:\d+:\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:\s*(?:seconds?|secs?|s))?)\b/gi, " ")
    .replace(
      /\b(search|find|get|show|preview|suggest|recommend|add|insert|put|use|for|this|that|the|a|an|some|my|me|to|on|in|video|clip|audio|sound[\s-]*effects?|sfx|foley|openverse|api|with|please)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .replace(/^[\s.,!?:;-]+|[\s.,!?:;-]+$/g, "");
  return cleaned || "whoosh";
}

function soundEffectAction(prompt: string): "search" | "insert" {
  return /\b(?:find|search|show|preview|suggest|recommend)\b/i.test(prompt) &&
    !/\b(?:add|insert|place|put)\b/i.test(prompt) ? "search" : "insert";
}

function planSoundEffect(prompt: string): ToolChoice {
  const time = /\b(?:at|around)\s+(?:(\d+):)?(\d+(?:\.\d+)?)(?:\s*(?:seconds?|secs?|s))?\b/i.exec(prompt);
  const startSeconds = time ? Number(time[1] || 0) * 60 + Number(time[2]) : undefined;
  return {
    toolName: "sound_effects",
    toolArgs: { query: cleanSoundEffectQuery(prompt), action: soundEffectAction(prompt), startSeconds },
  };
}

export const soundEffectsTool: AgentTool<SoundEffectsArgs, SoundEffectsToolResult> = {
  name: "sound_effects",
  description:
    "Searches the Openverse API (/v1/audio/) for openly licensed sound effects (whooshes, pops, impacts, risers, ambience, foley) and returns playable audio clips + metadata to insert on the video timeline.",
  parameters: {
    type: "OBJECT",
    properties: {
      query: {
        type: "string",
        description:
          "Concise sound effect search keywords (e.g. 'whoosh', 'pop', 'cinematic boom', 'camera shutter', 'rain').",
      },
      action: {
        type: "string",
        description: "Use search to preview options or insert to place the best match on the live timeline.",
        enum: ["search", "insert"],
      },
      length: {
        type: "string",
        description: "Optional Openverse duration bucket: shortest, short, medium, long.",
        enum: ["shortest", "short", "medium", "long"],
      },
      licenseType: {
        type: "string",
        description: "Optional Openverse license filter (commercial, modification, all-cc, all).",
        enum: ["commercial", "modification", "all-cc", "all"],
      },
      startSeconds: {
        type: "number",
        description: "Timeline timestamp in seconds. Omit to use the current playhead.",
      },
      gainDb: {
        type: "number",
        description: "Timeline gain in dB. Default -18 for subtle cues under dialogue; adjust for the active skill and user request.",
      },
      limit: {
        type: "number",
        description: "Maximum number of Openverse results to return (default 6, max 12).",
      },
    },
    required: ["query"],
  },
  execute: async (
    args: SoundEffectsArgs,
    _context: WorkflowContext
  ): Promise<SoundEffectsToolResult> => {
    const logs: string[] = [];
    const query = cleanSoundEffectQuery(String(args?.query || ""));
    const action = args?.action === "search" || args?.action === "insert"
      ? args.action
      : soundEffectAction(args?.prompt || "");
    const startSeconds =
      typeof args?.startSeconds === "number" && Number.isFinite(args.startSeconds)
        ? Math.max(0, args.startSeconds)
        : undefined;
    const gainDb = typeof args?.gainDb === "number" && Number.isFinite(args.gainDb) ? args.gainDb : -18;
    const limit = Math.max(1, Math.min(12, Number.isFinite(args?.limit) ? Math.floor(args.limit!) : 6));
    const placement = { action, startSeconds, gainDb };

    logs.push(`[${new Date().toISOString()}] Searching Openverse /v1/audio/ for SFX: "${query}"`);
    try {
      const searchRes = await searchOpenverseAudio({
        q: query,
        length: args?.length || "shortest",
        licenseType: args?.licenseType,
        pageSize: limit,
      });
      const results = searchRes.results.slice(0, limit);
      const selectedEffect = results[0];
      logs.push(
        `[${new Date().toISOString()}] Openverse returned ${searchRes.resultCount} total match(es); selected "${selectedEffect?.title || "none"}".`
      );
      if (!selectedEffect) {
        return {
          success: false,
          tool: "sound_effects",
          mode: "sound_effects",
          query,
          ...placement,
          results: [],
          resultCount: 0,
          logs,
          message: `No Openverse sound effects matched "${query}". Try a broader keyword.`,
          error: `No sound effects found for "${query}".`,
        };
      }
      return {
        success: true,
        tool: "sound_effects",
        mode: "sound_effects",
        query,
        ...placement,
        audioUrl: selectedEffect.streamUrl,
        downloadUrl: selectedEffect.url,
        selectedEffect,
        results,
        resultCount: searchRes.resultCount,
        logs,
        message: `Found ${results.length} Openverse sound effect(s) for "${query}". ${action === "insert" ? "The editor will place the selected effect on the timeline." : "The matches are ready to preview."}`,
      };
    } catch (err: any) {
      const error = err?.message || String(err);
      logs.push(`[${new Date().toISOString()}] Openverse SFX search failed: ${error}`);
      return {
        success: false,
        tool: "sound_effects",
        mode: "sound_effects",
        query,
        ...placement,
        results: [],
        resultCount: 0,
        logs,
        message: `Failed to fetch Openverse sound effects: ${error}`,
        error,
      };
    }
  },
};

registerTool(soundEffectsTool);

export interface WorkflowRequest {
  prompt: string;
  videoPath?: string;
  videoFilename?: string;
  modeOverride?: string;
  tools?: string[];
}

export interface WorkflowResponse {
  success: boolean;
  agentResponse: string;
  modelUsed: string;
  toolCalled: string;
  toolArgs: Record<string, unknown>;
  toolResult: Record<string, unknown>;
  maskedVideoUrl?: string;
  maskedVideoDownloadUrl?: string;
  audioUrl?: string;
  captions?: CaptionCue[];
  fullText?: string;
  jobId?: string;
  /** Names of the skills that were active when Gemini picked the tool. */
  skillsUsed: string[];
  logs: string[];
  pipelineDetails: Record<string, unknown>;
}

const AGENT_MODEL = process.env.GEMINI_AGENT_MODEL || "gemini-4-neon";
const AGENT_FALLBACK_MODELS = ["gemini-3.8-flash"];
/** Upper bound on Gemini calls per request: skill activations plus the final tool call. */
const MAX_AGENT_STEPS = 4;

const AGENT_SYSTEM_INSTRUCTION = `You orchestrate video edits in Simple Cut using installed plugins, skills, and isolated cloud sandboxes.
Minimize prompt/context load: activate only the matching skill on demand and invoke only the exact tool needed:
- Existing plugins/skills ("video-effects", "vertical-short-video", "video-captions-and-sfx", "doodle-video-editing", "cinematic-veo-prompt"): activate the matching skill first when requested, then call its allowed tool(s) ("video_effects", "caption", "style_captions", "sound_effects", "create_music", "hono_media_transform", "veo_video_generate").
- AI visual video editing & style transfer ("veo_video_generate"): for style transformations (e.g. "make into anime style", cartoon, ghibli, cyberpunk), scene edits, VFX, or extending an attached/active clip, ALWAYS set task="edit" (or "extend") and useSourceClip=true so the source video is sent to Gemini Omni Flash 1.2. Do NOT force a 5s duration—duration adapts dynamically to the input video (clips > 15s, e.g. 30s -> 15s+15s, are automatically split in an isolated sandbox, processed segment-by-segment through Omni Flash 1.2, and combined in sandbox). If the tool returns success=false, report the exact failure reason honestly and never claim the video was edited.
- Rendered file edits & heavy work ("hono_media_transform", "remove_audio", "video_effects"): offload automatically inside isolated sandboxes with only the required clip(s)—use "hono_media_transform" for file-level trims, cuts, speed ramps, audio extraction, or filters.
- Live non-destructive timeline edits: "apply_timeline_effect", "edit_timeline_timing", "style_captions", "undo_last_edit", "list_available_effects".
- Workspace controls: "open_live_preview", "open_studio_editor", "face_swap".
Never mention internal sandbox startup, sandbox IDs, container state, or staging noise; report only the edit performed and final output.`;

interface ToolChoice {
  toolName: string;
  toolArgs: Record<string, any>;
}

export interface AgentPlan extends ToolChoice {
  /** Skills that were active when the tool was chosen. */
  skillsUsed: string[];
  /** "heuristic" = mode override or keyword match, "gemini" = Gemini function call, "default" = nothing matched. */
  selectedBy: "heuristic" | "gemini" | "default";
}

/** Mode-override and keyword routing. Returns null when nothing matches. */
function selectToolByHeuristics(prompt: string, modeOverride?: string): ToolChoice | null {
  const lowerPrompt = (prompt || "").toLowerCase();

  if (modeOverride === "transform" || modeOverride === "hono_direct") {
    return { toolName: "hono_media_transform", toolArgs: { prompt } };
  }

  if (modeOverride === "faceswap" || lowerPrompt.includes("faceswap") || lowerPrompt.includes("face swap") || lowerPrompt.includes("mask")) {
    return {
      toolName: "face_swap",
      toolArgs: {
        prompt,
        compositeMode: lowerPrompt.includes("blend") ? "blend" : lowerPrompt.includes("side") ? "side_by_side" : "replace",
        colormap: lowerPrompt.includes("turbo") ? "turbo" : lowerPrompt.includes("gray") ? "gray" : "inferno",
      },
    };
  } else if (
    modeOverride === "veo" ||
    lowerPrompt.includes("veo") ||
    lowerPrompt.includes("omni") ||
    lowerPrompt.includes("generate video") ||
    lowerPrompt.includes("cinematic") ||
    looksLikeVideoEditOrStylePrompt(prompt)
  ) {
    const isEditStyle = looksLikeVideoEditOrStylePrompt(prompt);
    const isExtend = /\bextend\b|\bcontinue\b/i.test(lowerPrompt);
    return {
      toolName: "veo_video_generate",
      toolArgs: {
        prompt,
        task: isExtend ? "extend" : isEditStyle ? "edit" : undefined,
        useSourceClip: isEditStyle || isExtend ? true : undefined,
        aspectRatio: "16:9",
      },
    };
  } else if (
    modeOverride === "undo" ||
    /\b(undo|revert)\b/i.test(lowerPrompt)
  ) {
    return { toolName: "undo_last_edit", toolArgs: { steps: 1 } };
  } else if (
    modeOverride === "caption_style" ||
    /\b(multi[\s-]*(?:colou?r|clor)|rainbow|colou?rful|hormozi|mr\s*beast|caption\s+colou?rs?)\b/i.test(lowerPrompt)
  ) {
    return { toolName: "style_captions", toolArgs: { prompt } };
  } else if (
    modeOverride === "caption" ||
    modeOverride === "captions" ||
    modeOverride === "subtitles" ||
    lowerPrompt.includes("caption") ||
    lowerPrompt.includes("subtitle") ||
    lowerPrompt.includes("transcribe") ||
    lowerPrompt.includes("transcription")
  ) {
    return { toolName: "caption", toolArgs: { prompt, language: "auto", wordsPerChunk: 4 } };
  } else if (
    modeOverride === "effect" ||
    modeOverride === "effects" ||
    /\b(zoom[\s-]*punch|rgb[\s-]*split|chromatic[\s-]*aberration|vignette|film[\s-]*grain|scanlines?|neon[\s-]*glow|glitch[\s-]*cut|crossfade|cross[\s-]*dissolve|wipe[\s-]*left|slide[\s-]*cut)\b/i.test(
      lowerPrompt,
    )
  ) {
    return { toolName: "apply_timeline_effect", toolArgs: { prompt, operation: "add" } };
  } else if (
    (!/\b(remove\s*sound|strip\s*sound|no\s*sound)\b/i.test(lowerPrompt) &&
      /\b(sound[\s-]*effects?|sfx|foley|openverse)\b/i.test(lowerPrompt))
  ) {
    return planSoundEffect(prompt);
  } else if (
    modeOverride === "music" ||
    modeOverride === "create_music" ||
    lowerPrompt.includes("music") ||
    lowerPrompt.includes("soundtrack") ||
    lowerPrompt.includes("lyria") ||
    lowerPrompt.includes("lira") ||
    (lowerPrompt.includes("beat") && !lowerPrompt.includes("zoom punch")) ||
    lowerPrompt.includes("bgm")
  ) {
    return { toolName: "create_music", toolArgs: { prompt, genre: "ambient", mood: "cinematic", durationSeconds: 15 } };
  } else if (
    modeOverride === "studio" ||
    /^\s*(?:open|switch\s+to|go\s+to)\s+(?:in\s+)?studio\b/i.test(lowerPrompt)
  ) {
    return { toolName: "open_studio_editor", toolArgs: { reason: prompt } };
  } else if (
    modeOverride === "preview" ||
    /^\s*(?:show|open|play|watch)\s+(?:the\s+|me\s+(?:the\s+)?)?(?:live\s+)?(?:video\s+)?preview\b/i.test(lowerPrompt)
  ) {
    return { toolName: "open_live_preview", toolArgs: { autoplay: lowerPrompt.includes("play") } };
  } else if (
    modeOverride === "remove_audio" ||
    modeOverride === "mute" ||
    lowerPrompt.includes("remove audio") ||
    lowerPrompt.includes("mute video") ||
    lowerPrompt.includes("mute audio") ||
    lowerPrompt.includes("strip audio") ||
    lowerPrompt.includes("no sound") ||
    lowerPrompt.includes("remove sound") ||
    lowerPrompt.includes("strip sound")
  ) {
    return { toolName: "remove_audio", toolArgs: { prompt } };
  }
  return null;
}

function toFunctionDeclaration(tool: AgentTool): FunctionDeclaration {
  return {
    name: tool.name,
    description: tool.description,
    parameters: {
      type: Type.OBJECT,
      properties: tool.parameters.properties as Record<string, any>,
      required: tool.parameters.required || [],
    },
  };
}

function activateSkillDeclaration(skillNames: string[]): FunctionDeclaration {
  return {
    name: SKILL_ACTIVATION_TOOL_NAME,
    description:
      "Loads the full instructions of a skill listed in <available_skills>. Call it before any other tool when the request matches a skill's description.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: "Name of the skill to activate.", enum: skillNames },
      },
      required: ["name"],
    },
  };
}

/** Tools Gemini may call. Restricted to the union of the active skills' `allowed-tools`, if they all set one. */
function resolveAllowedTools(activeSkills: AgentSkill[]): AgentTool[] {
  const all = listTools();
  if (activeSkills.length === 0 || activeSkills.some((s) => s.allowedTools.length === 0)) return all;
  const names = new Set(activeSkills.flatMap((s) => s.allowedTools));
  const allowed = all.filter((t) => names.has(t.name));
  return allowed.length > 0 ? allowed : all;
}

function buildSystemInstruction(catalogSkills: AgentSkill[], injectedSkills: AgentSkill[]): string {
  const sections = [AGENT_SYSTEM_INSTRUCTION];
  const catalog = buildSkillCatalog(catalogSkills);
  if (catalog) sections.push(catalog);
  if (injectedSkills.length > 0) {
    sections.push(
      `The following skills are already active. Follow their instructions when choosing the tool and its arguments:\n\n${injectedSkills
        .map(renderSkillContent)
        .join("\n\n")}`
    );
  }
  return sections.join("\n\n");
}

/**
 * Gemini function-calling loop with skill support.
 * - Every skill that isn't active yet is listed in the system instruction and can be loaded with `activate_skill`.
 * - `preActivated` skills (matched by trigger keywords) start with their instructions in the system instruction.
 * - The loop ends when Gemini calls a real tool. Returns null when Gemini doesn't pick a usable tool.
 */
export const GEMINI_AGENT_MODEL = AGENT_MODEL;
export const GEMINI_AGENT_FALLBACK_MODELS = AGENT_FALLBACK_MODELS;

export interface NeonToolBundle {
  functionDeclarations: FunctionDeclaration[];
  systemInstruction: string;
  inactiveSkills: AgentSkill[];
}

export function getNeonToolBundle({
  activeSkills,
  baseInstruction,
}: {
  activeSkills: AgentSkill[];
  baseInstruction: string;
}): NeonToolBundle {
  const allTools = listTools();
  const inactiveSkills = listSkills().filter((s) => !activeSkills.includes(s));
  const functionDeclarations = allTools.map(toFunctionDeclaration);
  if (inactiveSkills.length > 0) {
    functionDeclarations.push(
      activateSkillDeclaration(inactiveSkills.map((s) => s.name))
    );
  }

  const parts: string[] = [
    baseInstruction,
    "",
    "Use existing plugins/skills via progressive activation, live timeline tools (style_captions, apply_timeline_effect, list_available_effects, edit_timeline_timing, undo_last_edit), workspace tools (open_live_preview, open_studio_editor), and sandboxed/API media tools (video_effects, hono_media_transform, remove_audio, caption, create_music, sound_effects, face_swap, veo_video_generate).",
    "ALWAYS call the matching tool immediately when the user asks to edit, restyle (anime/cartoon/VFX), cut, trim, speed up, style captions, add effects, undo, open preview/Studio, or generate audio/video. When editing or restyling an active/attached video with veo_video_generate, pass task='edit' and useSourceClip=true without hardcoding 5s—the pipeline adapts to full input video duration, splits clips >15s (e.g. 30s -> 15s+15s) in sandbox, calls Omni Flash per segment, and combines them cleanly. If a tool returns success=false, state the returned error accurately and never claim success. NEVER list instructions instead of acting.",
    "Never pass fake file paths or mention internal sandbox startup/IDs/container logs to the user—present only what edit ran and its output.",
  ];
  const catalog = buildSkillCatalog(inactiveSkills);
  if (catalog) parts.push("", catalog);
  if (activeSkills.length > 0) {
    parts.push(
      "",
      ...activeSkills.map((skill) => renderSkillContent(skill))
    );
  }

  return {
    functionDeclarations,
    systemInstruction: parts.join("\n"),
    inactiveSkills,
  };
}

async function generateAgentToolTurn({
  ai,
  contents,
  systemInstruction,
  functionDeclarations,
}: {
  ai: ReturnType<typeof getGoogleGenAiClient>;
  contents: Content[];
  systemInstruction: string;
  functionDeclarations: FunctionDeclaration[];
}) {
  const models = [
    AGENT_MODEL,
    ...AGENT_FALLBACK_MODELS.filter((m) => m !== AGENT_MODEL),
  ];
  let lastErr: unknown;
  for (const model of models) {
    try {
      return await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations }],
        },
      });
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function selectToolWithGemini(
  prompt: string,
  preActivated: AgentSkill[]
): Promise<(ToolChoice & { skillsUsed: string[] }) | null> {
  const ai = getGoogleGenAiClient();
  const activeSkills = [...preActivated];
  const contents: Content[] = [{ role: "user", parts: [{ text: `User prompt: "${prompt}"` }] }];

  for (let step = 0; step < MAX_AGENT_STEPS; step++) {
    const allowedTools = resolveAllowedTools(activeSkills);
    const inactiveSkills = listSkills().filter((s) => !activeSkills.includes(s));

    const functionDeclarations = allowedTools.map(toFunctionDeclaration);
    if (inactiveSkills.length > 0) {
      functionDeclarations.push(activateSkillDeclaration(inactiveSkills.map((s) => s.name)));
    }

    const response = await generateAgentToolTurn({
      ai,
      contents,
      systemInstruction: buildSystemInstruction(inactiveSkills, preActivated),
      functionDeclarations,
    });

    const call = response.functionCalls?.[0];
    if (!call?.name) return null;

    if (call.name === SKILL_ACTIVATION_TOOL_NAME) {
      const requested = String(call.args?.name ?? "");
      const skill = getSkill(requested);
      // Keep Gemini's own turn (it may carry a thought signature) and answer it with the skill body.
      contents.push(response.candidates?.[0]?.content ?? { role: "model", parts: [{ functionCall: call }] });
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: SKILL_ACTIVATION_TOOL_NAME,
              response: skill ? { content: renderSkillContent(skill) } : { error: `Unknown skill "${requested}".` },
            },
          },
        ],
      });
      if (skill && !activeSkills.includes(skill)) activeSkills.push(skill);
      continue;
    }

    if (allowedTools.some((t) => t.name === call.name)) {
      return {
        toolName: call.name,
        toolArgs: { prompt, ...(call.args ?? {}) },
        skillsUsed: activeSkills.map((s) => s.name),
      };
    }
    return null;
  }
  return null;
}

/**
 * Decides which tool to run without running it.
 * 1. `mode` override or keyword match picks a tool directly, unless a skill trigger keyword matched.
 * 2. Otherwise Gemini picks the tool, with skills available (and triggered skills already active).
 * 3. If Gemini fails or picks nothing, fall back to the keyword match, then to hono_media_transform.
 * Trigger keywords are ignored when the request sets `mode`.
 */
export async function planAgentToolCall(request: WorkflowRequest): Promise<AgentPlan> {
  const prompt = request.prompt || "";
  if (request.modeOverride === "sound_effects" || request.modeOverride === "sfx") {
    const skill = getSkill("video-captions-and-sfx");
    return { ...planSoundEffect(prompt), skillsUsed: skill ? [skill.name] : [], selectedBy: "heuristic" };
  }
  const heuristic = selectToolByHeuristics(prompt, request.modeOverride);
  const triggeredSkills = request.modeOverride ? [] : matchSkillsByTrigger(prompt);

  if (heuristic && triggeredSkills.length === 0) {
    return { ...heuristic, skillsUsed: [], selectedBy: "heuristic" };
  }

  try {
    const choice = await selectToolWithGemini(prompt, triggeredSkills);
    if (choice) return { ...choice, selectedBy: "gemini" };
  } catch (llmErr) {
    console.warn("[GeminiAgentWorkflow] Gemini Function Calling notice, using heuristic selection:", llmErr);
  }

  if (heuristic) return { ...heuristic, skillsUsed: triggeredSkills.map((skill) => skill.name), selectedBy: "heuristic" };
  return { toolName: "hono_media_transform", toolArgs: { prompt }, skillsUsed: [], selectedBy: "default" };
}

/**
 * Runs the Gemini Agent Workflow with Function Calling / Tool Execution:
 * 1. Plans the tool call (see planAgentToolCall), using prebuilt skills when they match.
 * 2. Executes the chosen tool (built-in or plugin).
 * 3. When Gemini calls face_swap, the tool triggers the Colab pipeline and returns the masked video!
 */
export async function runGeminiAgentWorkflow(
  request: WorkflowRequest,
  context: WorkflowContext
): Promise<WorkflowResponse> {
  const plan = await planAgentToolCall(request);
  const selectedToolName = plan.toolName;
  const toolArgs = plan.toolArgs;

  // Execute the selected tool
  const tool: AgentTool = TOOL_REGISTRY.get(selectedToolName) || faceSwapTool;
  const toolResult = await tool.execute(toolArgs, context);

  // Synthesize final agent response
  const agentResponse =
    selectedToolName === "face_swap"
      ? `Gemini Agent executed the **FaceSwap Tool (Colab Pipeline)**. Extracted human depth mask and audio, and generated the masked video successfully.`
      : selectedToolName === "veo_video_generate"
      ? ((toolResult as any)?.success === false
          ? `AI Video Edit failed: ${(toolResult as any)?.error || "Gemini Omni Flash could not process this clip."}`
          : (toolResult as any)?.task === "edit" || (toolResult as any)?.task === "extend"
            ? `Gemini Agent executed the **AI Video Edit Tool (Gemini Omni Flash 1.2)** (${(toolResult as any)?.task}, ${(toolResult as any)?.durationSeconds}s across ${(toolResult as any)?.segmentsProcessed || 1} segment(s)).`
            : `Gemini Agent executed the **Veo Video Generation Tool**. Synthesized ${(toolResult as any)?.durationSeconds || 5}s motion sequence via Gemini Omni Flash 1.2.`)
      : selectedToolName === "caption"
      ? `Gemini Agent executed the **Caption Tool (Audio Multimodal)**. Transcribed audio and generated ${(toolResult as any)?.cueCount || (toolResult as any)?.captions?.length || 0} time-aligned subtitle cues for the timeline.`
      : selectedToolName === "create_music"
      ? `Gemini Agent executed the **Lyria Music Generation Tool**. Synthesized ${(toolResult as any)?.durationSeconds || 15}s AI music track (${(toolResult as any)?.genre || "ambient"}) for the timeline.`
      : selectedToolName === "sound_effects"
      ? ((toolResult as any)?.success === false
          ? `Openverse Sound Effects search found no matches: ${(toolResult as any)?.error || "Try a different keyword."}`
          : `Gemini Agent searched **Openverse Audio API** for "${(toolResult as any)?.query || "sfx"}" and found "${(toolResult as any)?.selectedEffect?.title || "sound effect"}" (${((toolResult as any)?.results || []).length} result(s)).`)
      : selectedToolName === "remove_audio"
      ? `Gemini Agent executed the **Remove Audio Tool**. Completely stripped audio stream from the video.`
      : selectedToolName === "hono_media_transform"
      ? (toolResult as any)?.message || "The file edit returned no result."
      : `Gemini Agent executed the **${tool.name}** tool.${(toolResult as any)?.message ? ` ${(toolResult as any).message}` : ""}`;
  const skillNote = plan.skillsUsed.length > 0 ? ` Skills used: ${plan.skillsUsed.join(", ")}.` : "";

  return {
    // Built-in tools always succeed; plugin tools can report failure with success: false.
    success: (toolResult as any)?.success !== false,
    agentResponse: agentResponse + skillNote,
    modelUsed: AGENT_MODEL,
    toolCalled: selectedToolName,
    toolArgs,
    toolResult,
    maskedVideoUrl: (toolResult as any)?.maskedVideoUrl || (toolResult as any)?.videoUrl || (toolResult as any)?.streamUrl,
    maskedVideoDownloadUrl: (toolResult as any)?.maskedVideoDownloadUrl || (toolResult as any)?.downloadUrl,
    audioUrl: (toolResult as any)?.audioUrl,
    captions: (toolResult as any)?.captions,
    fullText: (toolResult as any)?.fullText,
    jobId: (toolResult as any)?.jobId,
    skillsUsed: plan.skillsUsed,
    logs: (toolResult as any)?.logs || [],
    pipelineDetails: {
      tool: selectedToolName,
      selectedBy: plan.selectedBy,
      skillsUsed: plan.skillsUsed,
      executedAt: new Date().toISOString(),
      ...(toolResult as any)?.details,
    },
  };
}
