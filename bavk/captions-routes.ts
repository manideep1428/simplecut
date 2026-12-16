/**
 * Hono routes for Bunny Storage / CDN direct uploads, background proxy & audio jobs,
 * Gemini 3.5 Transcribe word-level transcription, ASS export, and AI caption actions.
 */
import { Hono } from "hono";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { generateAssDocument, type AssCaptionStyle, type AssChunk } from "./ass-captions";
import {
  completeChunkedUpload,
  ensure720pProxy,
  getMediaJob,
  getOrHydrateMediaJob,
  registerUploadedMediaToConvex,
  startMediaProcessingJob,
  storeUploadChunk,
  initDirectUpload,
} from "./media-jobs";
import {
  BunnyStorageProvider,
  getStorageProvider,
  LocalStorageProvider,
  sanitizeStorageSegment,
} from "./storage/provider";
import { assertProjectAccess, getRequestUserContext } from "./auth-context";
import {
  createVertexGenAiClient,
  getTranscriptionProvider,
} from "./transcribe-service";
import {
  createFileResponse,
  scheduleBackgroundTask,
  writeFileData,
} from "./runtime-io";
import { createBunnyObjectStore, getWorkerObjectStore } from "./storage/worker-uploads";

export const mediaAndCaptionRoutes = new Hono();

// ============================================================================
// 1. STORAGE & DIRECT UPLOAD ROUTES (/api/media/*)
// ============================================================================

mediaAndCaptionRoutes.post("/media/upload-init", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const body = (await c.req.json()) as {
      userId?: string;
      ownerId?: string;
      projectId?: string;
      mediaId?: string;
      filename?: string;
      mimeType?: string;
      fileSize?: number;
    };

    if (!body.projectId || !body.mediaId || !body.filename) {
      return c.json(
        { error: "projectId, mediaId, and filename are required." },
        400
      );
    }

    const userId = userCtx.userId;
    const access = await assertProjectAccess({ projectId: body.projectId, userId });
    if (!access.ok) {
      return c.json({ error: access.error }, access.status);
    }

    const origin = new URL(c.req.url).origin;
    const strategy = await initDirectUpload({
      userId,
      ownerEmail: userCtx.email,
      projectId: body.projectId,
      mediaId: body.mediaId,
      filename: body.filename,
      mimeType: body.mimeType || "video/mp4",
      fileSize: Number(body.fileSize) || 0,
      baseServerUrl: origin,
    });

    return c.json({
      success: true,
      storageProvider: getStorageProvider().name,
      strategy,
    });
  } catch (err: any) {
    return c.json(
      { error: err?.message || "Failed to initialize upload session." },
      500
    );
  }
});

mediaAndCaptionRoutes.put("/media/upload-chunk", async (c) => {
  try {
    const url = new URL(c.req.url);
    const uploadId =
      url.searchParams.get("uploadId") || c.req.header("x-upload-id") || "";
    const chunkIndex = Number(
      url.searchParams.get("chunkIndex") || c.req.header("x-chunk-index") || "0"
    );

    if (!uploadId) {
      return c.json({ error: "uploadId is required." }, 400);
    }

    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const result = await storeUploadChunk({
      ownerId: getRequestUserContext(c).userId,
      uploadId,
      chunkIndex,
      data: bytes,
    });
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json({ error: err?.message || "Failed to store chunk." }, 400);
  }
});

mediaAndCaptionRoutes.post("/media/upload-complete", async (c) => {
  try {
    const body = (await c.req.json()) as {
      uploadId?: string;
      totalChunks?: number;
    };
    if (!body.uploadId || typeof body.totalChunks !== "number") {
      return c.json(
        { error: "uploadId and totalChunks are required." },
        400
      );
    }

    const result = await completeChunkedUpload({
      ownerId: getRequestUserContext(c).userId,
      uploadId: body.uploadId,
      totalChunks: body.totalChunks,
    });
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json(
      { error: err?.message || "Failed to complete upload." },
      400
    );
  }
});

mediaAndCaptionRoutes.post("/media/upload-register", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const body = (await c.req.json()) as {
      ownerId?: string;
      userId?: string;
      projectId?: string;
      mediaId?: string;
      filename?: string;
      mimeType?: string;
      size?: number;
      mediaType?: string;
      objectKey?: string;
      cdnUrl?: string;
      storageProvider?: string;
      originalUrl?: string;
      proxyUrl?: string;
      proxy720Url?: string;
      audioUrl?: string;
      mediaJobId?: string;
    };

    if (!body.projectId || !body.mediaId || !body.filename) {
      return c.json(
        { error: "projectId, mediaId, and filename are required." },
        400
      );
    }

    const ownerId = userCtx.userId;
    const access = await assertProjectAccess({ projectId: body.projectId, userId: ownerId });
    if (!access.ok) {
      return c.json({ error: access.error }, access.status);
    }

    const result = await registerUploadedMediaToConvex({
      ownerId,
      ownerEmail: userCtx.email,
      projectId: body.projectId,
      mediaId: body.mediaId,
      filename: body.filename,
      mimeType: body.mimeType,
      size: body.size,
      mediaType: body.mediaType,
      objectKey: body.objectKey,
      cdnUrl: body.cdnUrl,
      storageProvider: body.storageProvider,
      originalUrl: body.originalUrl,
      proxyUrl: body.proxyUrl,
      proxy720Url: body.proxy720Url,
      audioUrl: body.audioUrl,
      mediaJobId: body.mediaJobId,
    });

    return c.json({
      success: true,
      projectId: body.projectId,
      mediaId: body.mediaId,
      ...result,
    });
  } catch (err: any) {
    return c.json(
      { error: err?.message || "Failed to register uploaded media in Convex." },
      500
    );
  }
});

mediaAndCaptionRoutes.post("/media/process", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const body = (await c.req.json()) as {
      ownerId?: string;
      userId?: string;
      projectId?: string;
      mediaId?: string;
      filename?: string;
      objectKey?: string;
      previewHeightHint?: number;
      language?: string;
      autoTranscribe?: boolean;
    };

    if (!body.projectId || !body.mediaId || !body.filename) {
      return c.json(
        { error: "projectId, mediaId, and filename are required." },
        400
      );
    }

    const ownerId = userCtx.userId;
    const access = await assertProjectAccess({ projectId: body.projectId, userId: ownerId });
    if (!access.ok) {
      return c.json({ error: access.error }, access.status);
    }

    const job = startMediaProcessingJob({
      ownerId,
      projectId: body.projectId,
      mediaId: body.mediaId,
      filename: body.filename,
      objectKey: body.objectKey,
      previewHeightHint: body.previewHeightHint,
      language: body.language || "auto",
      autoTranscribe: body.autoTranscribe ?? true,
      onBackgroundPromise: (promise) => scheduleBackgroundTask(c, promise),
    });

    return c.json({ success: true, job });
  } catch (err: any) {
    return c.json(
      { error: err?.message || "Failed to start processing job." },
      500
    );
  }
});

mediaAndCaptionRoutes.get("/media/jobs/:jobId", async (c) => {
  const job = await getOrHydrateMediaJob(c.req.param("jobId"));
  if (!job || job.ownerId !== getRequestUserContext(c).userId) {
    return c.json({ error: "Media job not found." }, 404);
  }
  return c.json({ success: true, job });
});

mediaAndCaptionRoutes.post("/media/proxy-720p", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const body = (await c.req.json()) as {
      ownerId?: string;
      userId?: string;
      projectId?: string;
      mediaId?: string;
      filename?: string;
      objectKey?: string;
    };
    if (!body.projectId || !body.mediaId || !body.filename) {
      return c.json(
        { error: "projectId, mediaId, and filename are required." },
        400
      );
    }
    const ownerId = userCtx.userId;
    const access = await assertProjectAccess({ projectId: body.projectId, userId: ownerId });
    if (!access.ok) {
      return c.json({ error: access.error }, access.status);
    }
    const result = await ensure720pProxy({
      ownerId,
      projectId: body.projectId,
      mediaId: body.mediaId,
      filename: body.filename,
      objectKey: body.objectKey,
    });
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json(
      { error: err?.message || "Failed to create 720p proxy." },
      500
    );
  }
});

mediaAndCaptionRoutes.delete("/media/project/:projectId", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const projectId = c.req.param("projectId");
    const access = await assertProjectAccess({ projectId, userId: userCtx.userId });
    if (!access.ok) {
      return c.json({ error: access.error }, access.status);
    }
    const deleteAll = c.req.query("deleteAll") === "1" || c.req.query("deleteAll") === "true";
    const storage = getStorageProvider();
    const result = deleteAll
      ? {
          ...(await storage.deleteProjectAllFiles(projectId, userCtx.userId)),
          originalRetentionDays: 0,
        }
      : await storage.deleteProjectDerivedFiles(projectId, userCtx.userId);
    return c.json({ success: true, ...result });
  } catch (err: any) {
    return c.json(
      { error: err?.message || "Failed to clean up project media." },
      500
    );
  }
});

// Range-enabled local CDN route (mirrors Bunny CDN range requests for fast seeking)
mediaAndCaptionRoutes.get("/media/cdn/*", async (c) => {
  const storage = getStorageProvider();
  const key = c.req.path.replace(/^\/api\/media\/cdn\//, "");
  const edit = /^users\/[a-zA-Z0-9_-]+\/projects\/[a-zA-Z0-9_-]+\/edits\/neon_[a-f0-9-]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(key);
  // Also support authenticated origin playback on the local Hono server
  // when the browser cannot reach the public CDN. Never proxy arbitrary URLs.
  const bucket = getWorkerObjectStore() ??
    (edit && storage instanceof BunnyStorageProvider ? createBunnyObjectStore(storage) : null);
  if (bucket && !(storage instanceof LocalStorageProvider) && !edit) {
    return c.json({ error: "Object not found." }, 404);
  }
  const userId = getRequestUserContext(c).userId;
  if (!userId) return c.json({ error: "Authentication required." }, 401);
  const segments = key.split("/");
  if (segments.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
    return c.json({ error: "Invalid media key." }, 400);
  }
  const [scope, id] = segments;
  if (scope === "projects" && id) {
    const access = await assertProjectAccess({ projectId: id, userId });
    if (!access.ok) return c.json({ error: access.error }, access.status);
  } else if (scope !== "users" || id !== sanitizeStorageSegment(userId)) {
    return c.json({ error: "Object not found." }, 404);
  }
  if (bucket) {
    const object = await bucket.get(key, { range: c.req.raw.headers });
    if (!object) return c.json({ error: "Object not found." }, 404);
    const headers = new Headers({ "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600",
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream" });
    const range = object.range;
    if (range && "offset" in range && range.offset !== undefined && range.length !== undefined) {
      headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
      headers.set("Content-Length", String(range.length));
      return new Response(object.body, { status: 206, headers });
    }
    headers.set("Content-Length", String(object.size));
    return new Response(object.body, { headers });
  }
  if (!(storage instanceof LocalStorageProvider)) return c.json({ error: "Object not found." }, 404);
  const filePath = storage.getLocalFilePath(key);
  if (!existsSync(filePath)) {
    return c.json({ error: "Object not found." }, 404);
  }

  const stat = statSync(filePath);
  const fileSize = stat.size;
  const contentType = key.endsWith(".mp3")
    ? "audio/mpeg"
    : key.endsWith(".mp4")
      ? "video/mp4"
      : "application/octet-stream";

  const rangeHeader = c.req.header("range");
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    const start = match?.[1] ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(fileSize - 1, Number(match[2])) : fileSize - 1;
    if (start >= fileSize || start > end) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${fileSize}` },
      });
    }
    const chunkSize = end - start + 1;
    return createFileResponse(filePath, {
      mimeType: contentType,
      status: 206,
      start,
      end,
      headers: {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(chunkSize),
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  return createFileResponse(filePath, {
    mimeType: contentType,
    status: 200,
    headers: {
      "Accept-Ranges": "bytes",
      "Content-Length": String(fileSize),
      "Cache-Control": "public, max-age=3600",
    },
  });
});

// ============================================================================
// 2. GEMINI 3.5 TRANSCRIBE WORD-LEVEL TRANSCRIPTION (/api/captions/transcribe)
// ============================================================================

mediaAndCaptionRoutes.post("/captions/transcribe", async (c) => {
  const workDir = join(tmpdir(), "bavk-transcribe", randomUUID().slice(0, 8));
  mkdirSync(workDir, { recursive: true });

  try {
    const contentType = c.req.header("content-type") || "";
    let audioPath = "";
    let mimeType = "audio/mpeg";
    let language = "auto";
    let customVocabulary: string[] | undefined;

    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      const audioEntry = formData.get("audio");
      language = (formData.get("language") as string) || "auto";
      const vocabRaw = formData.get("customVocabulary") as string | null;
      if (vocabRaw) {
        try {
          customVocabulary = JSON.parse(vocabRaw);
        } catch {
          // ignore
        }
      }

      if (!audioEntry || typeof audioEntry === "string" || audioEntry.size === 0) {
        return c.json(
          { error: "Compact mono audio file is required under field 'audio' (never send video)." },
          400
        );
      }

      const audioFile = audioEntry as File;
      if (audioFile.type.startsWith("video/")) {
        return c.json(
          { error: "Video files cannot be sent to transcription AI. Extract compact mono audio first." },
          400
        );
      }

      const ext = extname(audioFile.name) || ".mp3";
      audioPath = join(workDir, `input${ext}`);
      await writeFileData(audioPath, await audioFile.arrayBuffer());
      mimeType = audioFile.type || (ext === ".wav" ? "audio/wav" : "audio/mpeg");
    } else {
      const body = (await c.req.json()) as {
        audioKey?: string;
        language?: string;
        customVocabulary?: string[];
      };
      if (!body.audioKey) {
        return c.json({ error: "audioKey or multipart 'audio' is required." }, 400);
      }
      language = body.language || "auto";
      customVocabulary = body.customVocabulary;
      audioPath = join(workDir, "audio_16k.mp3");
      await getStorageProvider().getObjectToFile({
        key: body.audioKey,
        destPath: audioPath,
      });
    }

    const result = await getTranscriptionProvider().transcribe({
      audioFilePath: audioPath,
      mimeType,
      language,
      customVocabulary,
      enableDiarization: true,
    });

    return c.json(result);
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || "Transcription failed." },
      500
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. ASS SUBTITLE GENERATION (/api/captions/ass)
// ============================================================================

mediaAndCaptionRoutes.post("/captions/ass", async (c) => {
  try {
    const body = (await c.req.json()) as {
      chunks?: AssChunk[];
      style?: AssCaptionStyle;
      playResX?: number;
      playResY?: number;
    };
    if (!body.chunks || !body.style) {
      return c.json({ error: "chunks and style are required." }, 400);
    }
    const { ass, unsupportedEffects } = generateAssDocument({
      chunks: body.chunks,
      style: body.style,
      playResX: body.playResX,
      playResY: body.playResY,
    });
    return c.json({ success: true, ass, unsupportedEffects });
  } catch (err: any) {
    return c.json({ error: err?.message || "ASS generation failed." }, 500);
  }
});

// ============================================================================
// 4. AI ASSISTANT CAPTION ACTIONS (/api/captions/ai-actions)
// ============================================================================

export type CaptionAiAction =
  | { type: "applyPreset"; presetId: string }
  | { type: "setStyleField"; field: string; value: unknown }
  | { type: "regroupWords"; wordsPerCaption: number }
  | { type: "moveCaption"; x: number; y: number; chunkId?: string }
  | { type: "editWord"; wordId?: string; index?: number; newText: string };

const CAPTION_AI_SYSTEM_PROMPT = `You convert a video editor user's caption styling/editing request into structured JSON actions following the video-captions-and-sfx skill.
Available presets (presetId): "hormozi", "mrbeast", "karaoke", "tiktok-bounce", "neon", "minimal", "clean-subtitle".
Available bundled fonts (fontFamily): "Montserrat", "Anton", "Bangers", "Bebas Neue", "Poppins", "Inter", "Roboto".
Available animations (animation): "none", "fade", "pop", "bounce", "slide-up".
Available highlight modes (highlightMode): "none", "active-word", "karaoke-sweep".
Style Archetypes (from video-captions-and-sfx skill):
- Podcast / Talking Head / High-Retention: presetId="hormozi", 1-4 words, y=0.72, pop animation, active-word, white+accent contrast.
- Editorial Vlog: presetId="tiktok-bounce", Poppins, 1-3 words, y=0.68, bounce animation.
- Aesthetic / Scrapbook: Playfair Display, soft pastel highlight "#F9A8D4", warm white "#FFFDF7", y=0.5, fade animation.
- Cinematic / Storytelling: presetId="clean-subtitle", 5-7 words, bottom letterbox y=0.82, fade animation, highlightMode="none".
- Kinetic Explainer / Motion: presetId="mrbeast", multiColorWords=true, 2-3 brand colors, bounce animation, 1-4 words.
- Minimalist Documentary: presetId="minimal", lower-third y=0.80, highlightMode="none", animation="none".
Safe Zone Rules: keep vertical y between 0.15 and 0.84 (avoid bottom 20% for social feeds), keep maxWidth <= 0.86, enforce outline/shadow contrast behind bright or saturated accent colors.
Available style fields for setStyleField:
- "fontFamily", "fontSize" (2.5 to 12, percentage of video height), "fontWeight" (400..900), "uppercase" (boolean)
- "textColor", "highlightColor", "outlineColor" (hex colors like "#FACC15")
- "multiColorWords" (boolean — enable when user wants multiple colors / rainbow / colorful / different colors per word)
- "rotatingHighlightColors" (string[] of hex colors, e.g. ["#FACC15", "#22C55E", "#38BDF8", "#FB7185", "#A855F7"])
- "outlineWidth" (0..25), "highlightMode", "animation", "maxWidth" (0.3..0.95), "alignment" ("left"|"center"|"right")
- "shadow" ({ enabled, color, blur, offsetX, offsetY }), "backgroundBox" ({ enabled, color, paddingX, paddingY, cornerRadius })
Position presets for moveCaption (fractions 0..1):
- top: { x: 0.5, y: 0.16 }
- middle / center: { x: 0.5, y: 0.5 }
- bottom: { x: 0.5, y: 0.78 }

Respond ONLY with valid JSON:
{
  "summary": "Short sentence describing the caption changes",
  "actions": [
    { "type": "applyPreset", "presetId": "hormozi" },
    { "type": "setStyleField", "field": "multiColorWords", "value": true },
    { "type": "setStyleField", "field": "rotatingHighlightColors", "value": ["#FACC15", "#22C55E", "#38BDF8", "#FB7185", "#A855F7"] },
    { "type": "setStyleField", "field": "fontSize", "value": 7.0 },
    { "type": "regroupWords", "wordsPerCaption": 2 },
    { "type": "moveCaption", "x": 0.5, "y": 0.16 }
  ]
}`;

export interface CaptionArchetypeSpec {
  id: "podcast" | "vlog" | "scrapbook" | "cinematic" | "kinetic" | "documentary";
  actions: CaptionAiAction[];
  wordsPerChunk: number;
  sfxProfile: string;
}

export function resolveCaptionSkillArchetype(
  prompt: string,
  explicitArchetype?: string,
): CaptionArchetypeSpec | null {
  const input = `${explicitArchetype || ""} ${prompt || ""}`.toLowerCase();
  if (/\b(podcast|talking\s*head|high[\s-]*retention|retention)\b/.test(input)) {
    return {
      id: "podcast",
      wordsPerChunk: 3,
      sfxProfile: "Subtle percussive pops, crisp clicks, and low-end hits every 2-5s on emphasis words (-18 to -24 dBFS below speech).",
      actions: [
        { type: "applyPreset", presetId: "hormozi" },
        { type: "regroupWords", wordsPerCaption: 3 },
        { type: "moveCaption", x: 0.5, y: 0.72 },
      ],
    };
  }
  if (/\b(vlog|editorial\s*vlog)\b/.test(input)) {
    return {
      id: "vlog",
      wordsPerChunk: 2,
      sfxProfile: "Minimal word SFX; rely on music beat and soft transition whooshes on scene cuts.",
      actions: [
        { type: "applyPreset", presetId: "tiktok-bounce" },
        { type: "setStyleField", field: "fontFamily", value: "Poppins" },
        { type: "regroupWords", wordsPerCaption: 2 },
        { type: "moveCaption", x: 0.5, y: 0.68 },
      ],
    };
  }
  if (/\b(scrapbook|aesthetic|diary|intro\s*card)\b/.test(input)) {
    return {
      id: "scrapbook",
      wordsPerChunk: 3,
      sfxProfile: "Diegetic UI sounds only: camera shutters, soft card pops, gentle chimes (-20 dBFS).",
      actions: [
        { type: "setStyleField", field: "fontFamily", value: "Playfair Display" },
        { type: "setStyleField", field: "textColor", value: "#FFFDF7" },
        { type: "setStyleField", field: "highlightColor", value: "#F9A8D4" },
        { type: "setStyleField", field: "animation", value: "fade" },
        { type: "setStyleField", field: "uppercase", value: false },
        { type: "moveCaption", x: 0.5, y: 0.5 },
      ],
    };
  }
  if (/\b(cinematic|storytelling|film\s*subtitle)\b/.test(input)) {
    return {
      id: "cinematic",
      wordsPerChunk: 6,
      sfxProfile: "Zero UI/pop SFX on captions; prioritize score and diegetic foley.",
      actions: [
        { type: "applyPreset", presetId: "clean-subtitle" },
        { type: "setStyleField", field: "animation", value: "fade" },
        { type: "setStyleField", field: "highlightMode", value: "none" },
        { type: "regroupWords", wordsPerCaption: 6 },
        { type: "moveCaption", x: 0.5, y: 0.82 },
      ],
    };
  }
  if (/\b(kinetic|explainer|motion\s*typography)\b/.test(input)) {
    return {
      id: "kinetic",
      wordsPerChunk: 3,
      sfxProfile: "Crisp UI clicks, swooshes, mechanical ticks, and risers synced to emphasis beats.",
      actions: [
        { type: "applyPreset", presetId: "mrbeast" },
        { type: "setStyleField", field: "multiColorWords", value: true },
        { type: "setStyleField", field: "rotatingHighlightColors", value: ["#FACC15", "#22C55E", "#38BDF8"] },
        { type: "regroupWords", wordsPerCaption: 3 },
        { type: "moveCaption", x: 0.5, y: 0.65 },
      ],
    };
  }
  if (/\b(documentary|minimalist\s*doc)\b/.test(input)) {
    return {
      id: "documentary",
      wordsPerChunk: 5,
      sfxProfile: "Silent captions; prioritize clean dialogue, room tone, and ambient audio.",
      actions: [
        { type: "applyPreset", presetId: "minimal" },
        { type: "setStyleField", field: "animation", value: "none" },
        { type: "setStyleField", field: "highlightMode", value: "none" },
        { type: "regroupWords", wordsPerCaption: 5 },
        { type: "moveCaption", x: 0.5, y: 0.8 },
      ],
    };
  }
  return null;
}

const DEFAULT_MULTI_COLORS = ["#FACC15", "#22C55E", "#38BDF8", "#FB7185", "#A855F7"];

const NAMED_COLORS: Record<string, string> = {
  yellow: "#FACC15",
  gold: "#FACC15",
  white: "#FFFFFF",
  black: "#000000",
  red: "#EF4444",
  blue: "#3B82F6",
  cyan: "#22D3EE",
  green: "#22C55E",
  pink: "#F472B6",
  purple: "#A855F7",
  orange: "#F97316",
};

export function parseCaptionActionsHeuristically(
  prompt: string,
  currentFontSize = 5.5
): { summary: string; actions: CaptionAiAction[] } {
  const lower = prompt.toLowerCase();
  const actions: CaptionAiAction[] = [];
  const notes: string[] = [];

  const archetype = resolveCaptionSkillArchetype(prompt);
  if (archetype) {
    actions.push(...archetype.actions);
    notes.push(`applied ${archetype.id} archetype (SFX note: ${archetype.sfxProfile})`);
  }

  const presetMatches: Array<[RegExp, string]> = [
    [/\bhormozi\b/, "hormozi"],
    [/\bmr\s*beast\b/, "mrbeast"],
    [/\bkaraoke\b/, "karaoke"],
    [/\btiktok\b/, "tiktok-bounce"],
    [/\bneon\b/, "neon"],
    [/\bminimal\b/, "minimal"],
    [/\bclean\s*subtitle\b/, "clean-subtitle"],
  ];
  for (const [re, presetId] of presetMatches) {
    if (re.test(lower)) {
      actions.push({ type: "applyPreset", presetId });
      notes.push(`applied ${presetId} preset`);
    }
  }

  if (/\bbigger\b|\blarger\b|\bincrease.*size\b/.test(lower)) {
    const nextSize = Math.min(11, Math.round((currentFontSize + 1.4) * 10) / 10);
    actions.push({ type: "setStyleField", field: "fontSize", value: nextSize });
    notes.push(`increased size to ${nextSize}`);
  } else if (/\bsmaller\b|\bdecrease.*size\b/.test(lower)) {
    const nextSize = Math.max(2.5, Math.round((currentFontSize - 1.2) * 10) / 10);
    actions.push({ type: "setStyleField", field: "fontSize", value: nextSize });
    notes.push(`reduced size to ${nextSize}`);
  }

  const matchedColors: Array<{ name: string; hex: string }> = [];
  for (const [name, hex] of Object.entries(NAMED_COLORS)) {
    if (new RegExp(`\\b${name}\\b`).test(lower)) {
      matchedColors.push({ name, hex });
    }
  }

  const wantsMultiColor =
    matchedColors.length >= 2 ||
    /\b(multi[\s-]*(?:colou?rs?|clors?|hue)|multicolou?r|rainbow|colou?rful|different\s+colou?rs?|multiple\s+colou?rs?|many\s+colou?rs?|all\s+colou?rs?|multiple\s+clors?)\b/i.test(
      lower
    );

  if (wantsMultiColor) {
    const palette =
      matchedColors.length >= 2
        ? matchedColors.map((c) => c.hex)
        : DEFAULT_MULTI_COLORS;
    actions.push({
      type: "setStyleField",
      field: "rotatingHighlightColors",
      value: palette,
    });
    actions.push({
      type: "setStyleField",
      field: "multiColorWords",
      value: true,
    });
    actions.push({
      type: "setStyleField",
      field: "highlightColor",
      value: palette[0]!,
    });
    notes.push(`enabled multi-color captions (${palette.join(", ")})`);
  } else if (matchedColors.length === 1) {
    const { name, hex } = matchedColors[0]!;
    const targetField = lower.includes("highlight")
      ? "highlightColor"
      : lower.includes("outline")
        ? "outlineColor"
        : "textColor";
    actions.push({ type: "setStyleField", field: targetField, value: hex });
    actions.push({ type: "setStyleField", field: "multiColorWords", value: false });
    notes.push(`set ${targetField} to ${name}`);
  } else if (/\b(colou?rs?|clors?)\b/i.test(lower)) {
    actions.push({
      type: "setStyleField",
      field: "rotatingHighlightColors",
      value: DEFAULT_MULTI_COLORS,
    });
    actions.push({
      type: "setStyleField",
      field: "multiColorWords",
      value: true,
    });
    actions.push({
      type: "setStyleField",
      field: "highlightColor",
      value: DEFAULT_MULTI_COLORS[0]!,
    });
    notes.push("enabled multi-color captions");
  }

  const wordNumMatch =
    lower.match(/\b(\d+)\s*words?\b/) ||
    lower.match(/\b(one|two|three|four|five|six|seven|eight)\s+words?\b/);
  if (wordNumMatch) {
    const map: Record<string, number> = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
    };
    const raw = wordNumMatch[1]!;
    const count = map[raw] ?? Number(raw);
    if (count >= 1 && count <= 8) {
      actions.push({ type: "regroupWords", wordsPerCaption: count });
      notes.push(`set ${count} words per caption`);
    }
  }

  if (/\btop\b/.test(lower)) {
    actions.push({ type: "moveCaption", x: 0.5, y: 0.16 });
    notes.push("moved captions to top");
  } else if (/\bmiddle\b|\bcenter\b/.test(lower)) {
    actions.push({ type: "moveCaption", x: 0.5, y: 0.5 });
    notes.push("moved captions to middle");
  } else if (/\b(safe\s*zone|mobile\s*safe|safe\s*margins?)\b/.test(lower)) {
    actions.push({ type: "moveCaption", x: 0.5, y: 0.75 });
    actions.push({ type: "setStyleField", field: "maxWidth", value: 0.82 });
    notes.push("enforced mobile safe-zone margins");
  } else if (/\bbottom\b/.test(lower)) {
    actions.push({ type: "moveCaption", x: 0.5, y: 0.78 });
    notes.push("moved captions to bottom");
  }

  if (/\buppercase\b|\ball caps\b/.test(lower)) {
    actions.push({ type: "setStyleField", field: "uppercase", value: true });
    notes.push("enabled uppercase");
  }

  return {
    summary:
      notes.length > 0
        ? `Updated captions: ${notes.join(", ")}.`
        : "No caption changes matched.",
    actions,
  };
}

mediaAndCaptionRoutes.post("/captions/ai-actions", async (c) => {
  try {
    const body = (await c.req.json()) as {
      prompt?: string;
      currentStyle?: { fontSize?: number; [key: string]: unknown };
    };
    const prompt = (body.prompt || "").trim();
    if (!prompt) {
      return c.json({ error: "prompt is required." }, 400);
    }

    try {
      const { client } = createVertexGenAiClient();
      const response = await client.models.generateContent({
        model: "gemini-3.8-flash",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `${CAPTION_AI_SYSTEM_PROMPT}\n\nCurrent style: ${JSON.stringify(body.currentStyle ?? {})}\nUser request: "${prompt}"`,
              },
            ],
          },
        ],
        config: {
          abortSignal: AbortSignal.timeout(6_000),
        },
      });
      const text = response.text || "";
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as {
          summary?: string;
          actions?: CaptionAiAction[];
        };
        if (Array.isArray(parsed.actions) && parsed.actions.length > 0) {
          return c.json({
            success: true,
            source: "gemini",
            summary: parsed.summary || "Updated captions.",
            actions: parsed.actions,
          });
        }
      }
    } catch {
      // Fall back to deterministic parser below if Vertex/API key isn't active in test/offline mode
    }

    const fallback = parseCaptionActionsHeuristically(
      prompt,
      Number(body.currentStyle?.fontSize) || 5.5
    );
    return c.json({
      success: true,
      source: "heuristic",
      summary: fallback.summary,
      actions: fallback.actions,
    });
  } catch (err: any) {
    return c.json(
      { error: err?.message || "Failed to parse caption actions." },
      500
    );
  }
});
