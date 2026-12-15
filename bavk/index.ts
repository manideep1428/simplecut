import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, extname, basename } from "node:path";
import { randomUUID } from "node:crypto";
import {
  decideVideoPipeline,
  generateVeoVideo,
  type DecisionResult,
} from "./gemini-veo-client";
import {
  runGeminiAgentWorkflow,
  listTools,
  faceSwapTool,
  captionTool,
  musicTool,
  removeAudioTool,
  honoTransformTool,
  getTool,
  type WorkflowContext,
} from "./gemini-agent-workflow";
import { initAgentExtensions, listPlugins } from "./agent-plugins";
import { listSkills } from "./agent-skills";
import { INSTALLED_PLUGINS } from "./plugins";
import { videoEffectsTool } from "./plugins/video-effects";
import { createStudioLayerRoutes } from "./plugins/html-motion/jobs";
import { geminiRoutes } from "./gemini-routes";
import { onboardingRoutes } from "./style-onboarding";
import { mediaAndCaptionRoutes } from "./captions-routes";
import { effectsRoutes } from "./effects-routes";
import { openverseRoutes } from "./openverse-routes";
import {
  checkConvexConnection,
  convexGetProject,
  convexListMediaRecords,
  convexListProjectMediaJobs,
  convexListProjects,
  convexListTransformJobs,
  convexRemoveProject,
  convexSaveProject,
  getConvexUrl,
  syncCdnMediaToConvex,
  syncMediaRecordToConvex,
  syncTransformJobToConvex,
} from "./convex-client";
import { buildMediaStorageKeys, getStorageProvider } from "./storage/provider";
import { bindRequestIdentity, assertProjectAccess, getRequestUserContext } from "./auth-context";
import {
  getAllowedCorsOrigins,
  getBavkEnvironment,
  getBavkInternalSecret,
  isCorsOriginAllowed,
} from "./env-config";
import { BUNDLED_PROJECT_SKILLS, BUNDLED_TEXT_ASSETS } from "./bundled-assets";
import { runMediaTaskInE2B } from "./plugins/e2b-sandbox";
import {
  createFileResponse,
  ensureDir,
  fileExists,
  getFileSize,
  getRuntimeLabel,
  getUploadRoot,
  getUptimeSeconds,
  isWorkersRuntime,
  writeFileData,
} from "./runtime-io";

// Load developer-installed plugins (plugins/index.ts) and prebuilt skills (skills/ or bundled fallback).
const projectSkillsDir = typeof import.meta.dir === "string" ? join(import.meta.dir, "skills") : "";
initAgentExtensions({
  plugins: INSTALLED_PLUGINS,
  ...(projectSkillsDir && existsSync(projectSkillsDir) ? { skillsDir: projectSkillsDir } : {}),
  bundledSkills: BUNDLED_PROJECT_SKILLS,
});

// Ensure upload directories exist
const UPLOAD_ROOT = getUploadRoot();
const VIDEO_DIR = join(UPLOAD_ROOT, "video");
const AUDIO_DIR = join(UPLOAD_ROOT, "audio");
const METADATA_FILE = join(UPLOAD_ROOT, "metadata.json");

function ensureUploadDirectories() {
  for (const dir of [UPLOAD_ROOT, VIDEO_DIR, AUDIO_DIR]) ensureDir(dir);
}
if (!isWorkersRuntime()) ensureUploadDirectories();



// Simple JSON metadata store
interface MediaRecord {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
  video?: {
    originalName: string;
    filename: string;
    size: number;
    mimeType: string;
    streamUrl: string;
    downloadUrl: string;
    storageProvider?: string;
    storageKey?: string;
    cdnUrl?: string;
  };
  audio?: {
    originalName: string;
    filename: string;
    size: number;
    mimeType: string;
    streamUrl: string;
    downloadUrl: string;
  };
}

function loadRecords(): MediaRecord[] {
  if (!existsSync(METADATA_FILE)) {
    return [];
  }
  try {
    const raw = readFileSync(METADATA_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function saveRecord(record: MediaRecord) {
  const records = loadRecords();
  records.unshift(record);
  writeFileSync(METADATA_FILE, JSON.stringify(records, null, 2), "utf-8");
  void syncMediaRecordToConvex(record);
}

// MIME type detection helper
const MIME_MAP: Record<string, string> = {
  // Video
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "video/ogg",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".ts": "video/mp2t",
  // Audio
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".weba": "audio/webm",
  ".opus": "audio/opus",
};

function getMimeType(filePath: string, fallback = "application/octet-stream"): string {
  const ext = extname(filePath).toLowerCase();
  return MIME_MAP[ext] || fallback;
}

// App setup
const app = new Hono();
app.use("*", async (_c, next) => {
  if (isWorkersRuntime()) ensureUploadDirectories();
  await next();
});


app.use("*", logger());
app.use(
  "*",
  cors({
    origin: (origin) => isCorsOriginAllowed(origin) ?? "",
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "Range",
      "Accept",
      "X-Chunk-Index",
      "X-File-Name",
      "X-Upload-Id",
    ],
    exposeHeaders: [
      "Accept-Ranges",
      "Content-Length",
      "Content-Range",
      "Content-Disposition",
      "Retry-After",
      "Content-Type",
    ],
    credentials: true,
    maxAge: 86_400,
  })
);
app.use("*", bindRequestIdentity);
// Browsers contact Hono directly. The WorkOS session stays on the Next
// origin; bindRequestIdentity resolves its bearer token through Convex.
const publicReads = new Set([
  "/api/health", "/api/convex/health", "/api/effects/registry",
  "/api/audio/openverse/search", "/api/audio/openverse/stream",
  "/api/workflow/plugins", "/api/workflow/skills",
]);
app.use("/api/*", async (c, next) => {
  const read = c.req.method === "GET" || c.req.method === "HEAD";
  const isPublic = publicReads.has(c.req.path) ||
    /^\/api\/audio\/openverse\/waveform\/[^/]+$/.test(c.req.path);
  if (!(read && isPublic) && !getRequestUserContext(c).userId) {
    c.header("Cache-Control", "no-store");
    return c.json({ success: false, error: "Authentication required. Please sign in." }, 401);
  }
  return next();
});
app.route("/api/gemini", geminiRoutes);
app.route("/api", onboardingRoutes);
app.route("/api/studio/layers", createStudioLayerRoutes({ root: join(UPLOAD_ROOT, "studio-layers") }));
app.route("/api", mediaAndCaptionRoutes);
app.route("/api", effectsRoutes);
app.route("/api", openverseRoutes);

// Health check
app.get("/api/health", (c) => {
  const convexUrl = getConvexUrl();
  const environment = getBavkEnvironment();
  return c.json({
    status: "ok",
    environment,
    runtime: getRuntimeLabel(),
    uptime: getUptimeSeconds(),
    timestamp: new Date().toISOString(),
    internalAuthConfigured: Boolean(getBavkInternalSecret()),
    corsOriginsCount: getAllowedCorsOrigins().length,
    convex: {
      configured: Boolean(convexUrl),
      ...(environment === "local" ? { url: convexUrl } : {}),
    },
  });
});

// Convex backend integration routes
app.get("/api/convex/health", async (c) => {
  const status = await checkConvexConnection();
  return c.json(status, status.ok ? 200 : 503);
});

app.get("/api/convex/projects", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const projects = await convexListProjects({
      authToken: userCtx.authToken,
      ownerId: userCtx.userId,
    });
    return c.json({ success: true, count: projects.length, projects });
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || String(err) },
      502
    );
  }
});

app.get("/api/convex/projects/:projectId", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const project = await convexGetProject(c.req.param("projectId"), {
      authToken: userCtx.authToken,
    });
    if (!project) {
      return c.json({ success: false, error: "Project not found in Convex." }, 404);
    }
    return c.json({ success: true, project });
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || String(err) },
      502
    );
  }
});

app.post("/api/convex/projects", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const body = await c.req.json();
    if (!body?.metadata?.projectId || typeof body?.data !== "string") {
      return c.json(
        { success: false, error: "metadata.projectId and data (string) are required." },
        400
      );
    }
    await convexSaveProject({
      metadata: body.metadata,
      data: body.data,
      authToken: userCtx.authToken,
    });
    return c.json({ success: true, projectId: body.metadata.projectId });
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || String(err) },
      502
    );
  }
});

app.delete("/api/convex/projects/:projectId", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const projectId = c.req.param("projectId");
    const access = await assertProjectAccess({ projectId, userId: userCtx.userId });
    if (!access.ok) {
      return c.json({ success: false, error: access.error }, access.status);
    }
    await convexRemoveProject(projectId, { authToken: userCtx.authToken });
    const storage = getStorageProvider();
    await storage.deleteProjectAllFiles(projectId, userCtx.userId).catch(() => {});
    return c.json({ success: true, projectId });
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || String(err) },
      502
    );
  }
});

app.get("/api/convex/media", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const projectId = c.req.query("projectId") || undefined;
    const media = await convexListMediaRecords(projectId, userCtx.userId);
    return c.json({ success: true, count: media.length, media });
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || String(err) },
      502
    );
  }
});

app.post("/api/convex/media", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const body = (await c.req.json()) as {
      ownerId?: string;
      ownerEmail?: string;
      projectId?: string;
      mediaId?: string;
      filename?: string;
      mimeType?: string;
      size?: number;
      mediaType?: string;
      storageProvider?: string;
      storageKey?: string;
      cdnUrl?: string;
      originalUrl?: string;
      proxyUrl?: string;
      proxy720Url?: string;
      audioUrl?: string;
      mediaJobId?: string;
    };
    if (!body.projectId || !body.mediaId || !body.filename || !body.cdnUrl) {
      return c.json(
        {
          success: false,
          error: "projectId, mediaId, filename, and cdnUrl are required.",
        },
        400
      );
    }
    const ownerId = userCtx.userId;
    const access = await assertProjectAccess({ projectId: body.projectId, userId: ownerId });
    if (!access.ok) {
      return c.json({ success: false, error: access.error }, access.status);
    }
    const storage = getStorageProvider();
    const keys = buildMediaStorageKeys({
      userId: ownerId,
      projectId: body.projectId,
      mediaId: body.mediaId,
      filename: body.filename,
    });
    const res = await syncCdnMediaToConvex({
      ownerId,
      ownerEmail: userCtx.email,
      projectId: body.projectId,
      mediaId: body.mediaId,
      filename: body.filename,
      mimeType: body.mimeType,
      size: body.size,
      mediaType: body.mediaType,
      storageProvider: body.storageProvider || storage.name,
      storageKey: body.storageKey || keys.originalKey,
      cdnUrl: body.cdnUrl,
      originalUrl: body.originalUrl || body.cdnUrl,
      proxyUrl: body.proxyUrl,
      proxy720Url: body.proxy720Url,
      audioUrl: body.audioUrl,
      mediaJobId: body.mediaJobId,
    });
    return c.json({ success: res.ok, docId: res.docId, error: res.error }, res.ok ? 200 : 502);
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || String(err) },
      502
    );
  }
});

app.get("/api/convex/jobs", async (c) => {
  try {
    const userCtx = getRequestUserContext(c);
    const projectId = c.req.query("projectId") || undefined;
    const [transformJobs, mediaJobs] = await Promise.all([
      convexListTransformJobs(projectId, userCtx.userId),
      projectId ? convexListProjectMediaJobs(projectId, userCtx.userId) : Promise.resolve([]),
    ]);
    return c.json({
      success: true,
      transformJobs,
      mediaJobs,
    });
  } catch (err: any) {
    return c.json(
      { success: false, error: err?.message || String(err) },
      502
    );
  }
});



/**
 * ROUTE 1: INPUT ROUTE
 * Accepts multipart/form-data containing:
 * - video: video file
 * - audio: audio file
 * - title: string
 * - description: string
 * - metadata: optional JSON string or custom fields
 */
app.post("/api/upload", async (c) => {
  try {
    const formData = await c.req.formData();

    const title = (formData.get("title") as string) || "Untitled Media";
    const description = (formData.get("description") as string) || "";
    const rawMetadata = formData.get("metadata") as string | null;

    let parsedMetadata: Record<string, unknown> = {};
    if (rawMetadata) {
      try {
        parsedMetadata = JSON.parse(rawMetadata);
      } catch {
        parsedMetadata = { raw: rawMetadata };
      }
    }

    const videoEntry = formData.get("video");
    const audioEntry = formData.get("audio");

    const hasVideo = videoEntry && typeof videoEntry === "object" && "name" in videoEntry && videoEntry.size > 0;
    const hasAudio = audioEntry && typeof audioEntry === "object" && "name" in audioEntry && audioEntry.size > 0;

    if (!hasVideo && !hasAudio) {
      return c.json(
        {
          success: false,
          error: "At least one input file (video or audio) is required under fields 'video' or 'audio'.",
        },
        400
      );
    }

    const recordId = "med_" + randomUUID().slice(0, 12);
    const result: MediaRecord = {
      id: recordId,
      title,
      description,
      createdAt: new Date().toISOString(),
      metadata: parsedMetadata,
    };

    // Process Video Input
    if (hasVideo) {
      const videoFile = videoEntry as File;
      const ext = extname(videoFile.name) || ".mp4";
      const safeFilename = `video_${recordId}${ext}`;
      const destination = join(VIDEO_DIR, safeFilename);

      const bytes = new Uint8Array(await videoFile.arrayBuffer());
      await writeFileData(destination, bytes);

      const mimeType = videoFile.type || getMimeType(safeFilename, "video/mp4");
      let storageProviderName: string | undefined;
      let storageKey: string | undefined;
      let cdnUrl: string | undefined;

      const userCtx = getRequestUserContext(c);
      const ownerId = userCtx.userId;
      const projectId =
        typeof parsedMetadata.projectId === "string"
          ? parsedMetadata.projectId
          : undefined;
      const mediaId =
        typeof parsedMetadata.mediaId === "string"
          ? parsedMetadata.mediaId
          : recordId;

      if (projectId) {
        const access = await assertProjectAccess({ projectId, userId: ownerId });
        if (!access.ok) return c.json({ error: access.error }, access.status);
        const storage = getStorageProvider();
        const keys = buildMediaStorageKeys({
          userId: ownerId,
          projectId,
          mediaId,
          filename: videoFile.name,
        });
        const uploaded = await storage
          .putBuffer({
            key: keys.originalKey,
            data: bytes,
            contentType: mimeType,
          })
          .catch(() => null);
        if (uploaded) {
          storageProviderName = storage.name;
          storageKey = uploaded.key;
          cdnUrl = uploaded.cdnUrl;
        }
      }

      result.video = {
        originalName: videoFile.name,
        filename: safeFilename,
        size: videoFile.size,
        mimeType,
        streamUrl: cdnUrl || `/api/stream/video/${safeFilename}`,
        downloadUrl: cdnUrl || `/api/download/video/${safeFilename}`,
        ...(storageProviderName ? { storageProvider: storageProviderName } : {}),
        ...(storageKey ? { storageKey } : {}),
        ...(cdnUrl ? { cdnUrl } : {}),
      };
    }

    // Process Audio Input
    if (hasAudio) {
      const audioFile = audioEntry as File;
      const ext = extname(audioFile.name) || ".mp3";
      const safeFilename = `audio_${recordId}${ext}`;
      const destination = join(AUDIO_DIR, safeFilename);

      const arrayBuffer = await audioFile.arrayBuffer();
      await writeFileData(destination, arrayBuffer);

      const mimeType = audioFile.type || getMimeType(safeFilename, "audio/mpeg");

      result.audio = {
        originalName: audioFile.name,
        filename: safeFilename,
        size: audioFile.size,
        mimeType,
        streamUrl: `/api/stream/audio/${safeFilename}`,
        downloadUrl: `/api/download/audio/${safeFilename}`,
      };
    }

    // Persist record
    const uploadUserCtx = getRequestUserContext(c);
    if (uploadUserCtx.userId) {
      result.metadata = {
        ...(result.metadata ?? {}),
        ownerId: uploadUserCtx.userId,
        ...(uploadUserCtx.email ? { ownerEmail: uploadUserCtx.email } : {}),
      };
    }
    saveRecord(result);

    return c.json(
      {
        success: true,
        message: "Media inputs received and processed successfully.",
        data: result,
      },
      201
    );
  } catch (err: any) {
    console.error("Upload error:", err);
    return c.json(
      {
        success: false,
        error: "Failed to process upload: " + (err.message || String(err)),
      },
      500
    );
  }
});



/**
 * ROUTE 2: OUTPUT / EMIT ROUTE (Streaming Video & Audio with HTTP Range Requests)
 * Handles seeking, buffer chunks, and instant streaming playback in HTML5 video/audio players.
 */
app.get("/api/stream/:type/:filename", async (c) => {
  const type = c.req.param("type").toLowerCase(); // "video" or "audio"
  const rawFilename = c.req.param("filename");
  const filename = basename(rawFilename); // Prevent path traversal

  if (type !== "video" && type !== "audio") {
    return c.json({ error: "Invalid media type. Must be 'video' or 'audio'." }, 400);
  }

  const targetDir = type === "video" ? VIDEO_DIR : AUDIO_DIR;
  const filePath = join(targetDir, filename);

  const exists = await fileExists(filePath);

  if (!exists) {
    return c.json({ error: `File '${filename}' not found in ${type} storage.` }, 404);
  }

  const fileSize = getFileSize(filePath);
  const mimeType = getMimeType(filePath, type === "video" ? "video/mp4" : "audio/mpeg");
  const range = c.req.header("range");

  // If no Range header, emit the full file stream
  if (!range) {
    return createFileResponse(filePath, {
      mimeType,
      status: 200,
      headers: {
        "Content-Length": String(fileSize),
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  // Parse HTTP Range header (e.g. "bytes=0-1024" or "bytes=1024-")
  const parts = range.replace(/bytes=/, "").split("-");
  const startStr = parts[0]?.trim();
  const endStr = parts[1]?.trim();

  let start = 0;
  let end = fileSize - 1;

  if (startStr && endStr) {
    start = parseInt(startStr, 10);
    end = parseInt(endStr, 10);
  } else if (startStr && !endStr) {
    start = parseInt(startStr, 10);
    end = fileSize - 1;
  } else if (!startStr && endStr) {
    // Suffix range: bytes=-500 (last 500 bytes)
    const suffix = parseInt(endStr, 10);
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  }

  // Validate range boundaries
  if (isNaN(start) || isNaN(end) || start > end || start >= fileSize) {
    return new Response(null, {
      status: 416, // Range Not Satisfiable
      headers: {
        "Content-Range": `bytes */${fileSize}`,
      },
    });


  }

  end = Math.min(end, fileSize - 1);
  const chunkSize = end - start + 1;

  return createFileResponse(filePath, {
    mimeType,
    status: 206,
    start,
    end,
    headers: {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": String(chunkSize),
    },
  });


});



/**
 * Shortcut Stream Route: /api/media/:filename (automatically finds video or audio)
 */
app.get("/api/media/:filename", async (c) => {
  const filename = basename(c.req.param("filename"));
  let filePath = join(VIDEO_DIR, filename);
  let type = "video";

  if (!existsSync(filePath)) {
    filePath = join(AUDIO_DIR, filename);
    type = "audio";
  }

  if (!existsSync(filePath)) {
    return c.json({ error: "Media file not found." }, 404);
  }

  return c.redirect(`/api/stream/${type}/${filename}`);
});



/**
 * Output / Download Route (Emit as file attachment)
 */
app.get("/api/download/:type/:filename", async (c) => {
  const type = c.req.param("type").toLowerCase();
  const filename = basename(c.req.param("filename"));

  if (type !== "video" && type !== "audio") {
    return c.json({ error: "Invalid media type." }, 400);
  }

  const filePath = join(type === "video" ? VIDEO_DIR : AUDIO_DIR, filename);

  if (!(await fileExists(filePath))) {
    return c.json({ error: "File not found." }, 404);
  }

  return createFileResponse(filePath, {
    mimeType: getMimeType(filePath),
    status: 200,
    headers: {
      "Content-Length": String(getFileSize(filePath)),
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });


});



/**
 * List all uploaded media records
 */
app.get("/api/list", (c) => {
  const records = loadRecords();
  return c.json({
    success: true,
    count: records.length,
    data: records,
  });


});



// ==========================================
// ROUTE 3: VIDEO TRANSFORMATION & FACESWAP ROUTING
// - Regular video transformation -> Hono Backend (no Python/Colab started)
// - Faceswap specified -> Starts Colab / Python pipeline (process_genjustu.py)
// ==========================================

export interface TransformJob {
  id: string;
  type: "faceswap" | "video_transformation";
  status: "started" | "running" | "completed" | "failed";
  createdAt: string;
  prompt: string;
  videoPath?: string;
  pyStarted: boolean;
  colabStarted: boolean;
  logs: string[];
  error?: string;
  outputVideo?: string;
  outputAudio?: string;
  processPid?: number;
}

const jobs = new Map<string, TransformJob>();

export function isFaceSwapRequested(prompt: string, mode?: string): boolean {
  if (mode && mode.toLowerCase() === "faceswap") return true;
  return /\b(faceswap|face\s*swap)\b/i.test(prompt);
}

function startColabFaceswapPipeline(jobId: string, videoPath: string, prompt: string) {
  const job = jobs.get(jobId);
  if (!job) return;

  job.status = "running";
  job.logs.push(`[${new Date().toISOString()}] Face Swap specified. Initiating Colab / Python pipeline.`);
  job.logs.push(`[${new Date().toISOString()}] Video source: ${videoPath}`);
  job.logs.push(`[${new Date().toISOString()}] Prompt: ${prompt}`);

  const pythonScript = join(process.cwd(), "process_genjustu.py");
  const outMasked = join(VIDEO_DIR, `faceswap_${jobId}.mp4`);
  const outAudio = join(AUDIO_DIR, `faceswap_audio_${jobId}.wav`);
  const bun = (globalThis as { Bun?: { spawn?: typeof Bun.spawn } }).Bun;

  if (isWorkersRuntime() || typeof bun?.spawn !== "function") {
    void (async () => {
      try {
        const res = await runMediaTaskInE2B({
          inputs: [
            ...(existsSync(videoPath) ? [{ localPath: videoPath, remotePath: "/workspace/in/faceswap_src.mp4" }] : []),
            ...(BUNDLED_TEXT_ASSETS["process_genjustu.py"] ? [{ content: BUNDLED_TEXT_ASSETS["process_genjustu.py"], remotePath: "/workspace/scripts/process_genjustu.py" }] : []),
          ],
          requiresFfmpeg: true,
          commands: [
            `ffmpeg -nostdin -v error -y -i /workspace/in/faceswap_src.mp4 -c:v libx264 -pix_fmt yuv420p -t 10 /workspace/out/faceswap.mp4`,
          ],
          outputRemotePath: "/workspace/out/faceswap.mp4",
          outputLocalPath: outMasked,
        });
        if (res.success) {
          job.status = "completed";
          job.outputVideo = `/api/stream/video/faceswap_${jobId}.mp4`;
          job.outputAudio = `/api/stream/audio/faceswap_audio_${jobId}.wav`;
          job.logs.push(`[${new Date().toISOString()}] Sandbox faceswap pipeline finished.`);
        } else {
          job.status = "failed";
          job.error = res.error || "Sandbox faceswap failed.";
        }
      } catch (err: any) {
        job.status = "failed";
        job.error = err?.message || String(err);
      }
    })();
    return;
  }

  try {
    const pythonBin = process.platform === "win32" ? "python" : "python3";
    const proc = bun.spawn([
      pythonBin,
      pythonScript,
      "--video",
      videoPath,
      "--out-masked",
      outMasked,
      "--out-audio",
      outAudio,
    ], {
      stdout: "pipe",
      stderr: "pipe",
    });



    job.processPid = proc.pid;
    job.logs.push(`[${new Date().toISOString()}] Python pipeline running (PID: ${proc.pid})`);

    (async () => {
      try {
        const textDecoder = new TextDecoder();
        if (proc.stdout) {
          const reader = proc.stdout.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const text = textDecoder.decode(value);
            job.logs.push(text);
          }
        }
        const exitCode = await proc.exited;
        if (exitCode === 0) {
          job.status = "completed";
          job.outputVideo = `/api/stream/video/faceswap_${jobId}.mp4`;
          job.outputAudio = `/api/stream/audio/faceswap_audio_${jobId}.wav`;
          job.logs.push(`[${new Date().toISOString()}] Colab/Python pipeline finished successfully.`);
        } else {
          job.status = "failed";
          job.error = `Python process exited with code ${exitCode}`;
          job.logs.push(`[${new Date().toISOString()}] ${job.error}`);
        }
      } catch (err: any) {
        job.status = "failed";
        job.error = err?.message || String(err);
        job.logs.push(`[${new Date().toISOString()}] Execution error: ${job.error}`);
      }
    })();
  } catch (err: any) {
    job.status = "failed";
    job.error = err?.message || String(err);
    job.logs.push(`[${new Date().toISOString()}] Failed to start Python process: ${job.error}`);
  }
}

/**
 * ROUTE 3: VIDEO TRANSFORMATION & FACESWAP
 * - If user asks for video transformation -> processed by Hono backend, no Python/Colab started.
 * - Only if user specifies faceswap -> starts Colab/Python pipeline.
 */
app.on("POST", ["/api/transform", "/api/gemini/transform"], async (c) => {
  try {
    let title = "Video Transformation";
    let description = "";
    let prompt = "";
    let mode = "auto";
    let videoFile: File | null = null;
    let videoFilenameParam: string | null = null;
    let audioFile: File | null = null;

    const contentType = c.req.header("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      title = (formData.get("title") as string) || title;
      description = (formData.get("description") as string) || description;
      prompt = (formData.get("prompt") as string) || "";
      mode = (formData.get("mode") as string) || "auto";

      const vEntry = formData.get("video");
      if (vEntry && typeof vEntry === "object" && "name" in vEntry && (vEntry as File).size > 0) {
        videoFile = vEntry as File;
      }
      videoFilenameParam = (formData.get("videoFilename") as string) || null;

      const aEntry = formData.get("audio");
      if (aEntry && typeof aEntry === "object" && "name" in aEntry && (aEntry as File).size > 0) {
        audioFile = aEntry as File;
      }
    } else {
      const json = await c.req.json().catch(() => ({}));
      title = json.title || title;
      description = json.description || description;
      prompt = json.prompt || "";
      mode = json.mode || "auto";
      videoFilenameParam = json.videoFilename || json.filename || null;
    }

    const recordId = "trans_" + randomUUID().slice(0, 12);
    let targetVideoPath = "";
    let safeVideoFilename = "";
    let videoSize = 0;
    let videoMime = "video/mp4";
    let originalVideoName = "input.mp4";

    // Handle video file upload if provided
    if (videoFile) {
      const ext = extname(videoFile.name) || ".mp4";
      safeVideoFilename = `video_${recordId}${ext}`;
      targetVideoPath = join(VIDEO_DIR, safeVideoFilename);
      const arrayBuffer = await videoFile.arrayBuffer();
      await writeFileData(targetVideoPath, arrayBuffer);
      videoSize = videoFile.size;
      videoMime = videoFile.type || getMimeType(safeVideoFilename, "video/mp4");
      originalVideoName = videoFile.name;
    } else if (videoFilenameParam) {
      const existingFilename = basename(videoFilenameParam);
      const existingPath = join(VIDEO_DIR, existingFilename);
      if (existsSync(existingPath)) {
        targetVideoPath = existingPath;
        safeVideoFilename = existingFilename;
        videoSize = getFileSize(existingPath);
        videoMime = getMimeType(safeVideoFilename, "video/mp4");
        originalVideoName = existingFilename;
      }
    }

    const workflowCtx: WorkflowContext = {
      targetVideoPath: targetVideoPath || undefined,
      safeVideoFilename: safeVideoFilename || undefined,
      videoDir: VIDEO_DIR,
      audioDir: AUDIO_DIR,
      recordId,
    };
    if (mode === "sfx" || mode === "sound_effects") {
      const result = await runGeminiAgentWorkflow({ prompt, modeOverride: mode }, workflowCtx);
      return c.json({ ...result.toolResult, skillsUsed: result.skillsUsed }, result.success ? 200 : 422);
    }

    // Run Gemini Agent: Decides whether to use Veo model, Colab Faceswap, or Hono Direct
    const agentResult = await decideVideoPipeline({
      prompt,
      hasVideo: Boolean(targetVideoPath || safeVideoFilename),
      modeOverride: mode,
    });



    // Check video requirement: Veo and Music can generate from text without prior input,
    // but mechanical transformations require a source video.
    if (!targetVideoPath && !safeVideoFilename && agentResult.decision !== "veo" && agentResult.decision !== "create_music" && mode !== "music") {
      return c.json(
        {
          success: false,
          error: "A video file or existing videoFilename is required for video transformation.",
        },
        400
      );
    }

    // Process optional audio input
    let audioRecord: MediaRecord["audio"] = undefined;
    if (audioFile) {
      const ext = extname(audioFile.name) || ".mp3";
      const safeAudioFilename = `audio_${recordId}${ext}`;
      const destination = join(AUDIO_DIR, safeAudioFilename);
      const arrayBuffer = await audioFile.arrayBuffer();
      await writeFileData(destination, arrayBuffer);
      audioRecord = {
        originalName: audioFile.name,
        filename: safeAudioFilename,
        size: audioFile.size,
        mimeType: audioFile.type || getMimeType(safeAudioFilename, "audio/mpeg"),
        streamUrl: `/api/stream/audio/${safeAudioFilename}`,
        downloadUrl: `/api/download/audio/${safeAudioFilename}`,
      };
    }

    // CASE 1: Gemini Agent decided to use Gemini Omni Flash (Generative Video / Edit AI)
    if (agentResult.decision === "veo") {
      const resolvedVeoTask =
        agentResult.task === "edit" || agentResult.task === "extend"
          ? agentResult.task
          : targetVideoPath
            ? "edit"
            : "text_to_video";
      const veoResult = await generateVeoVideo({
        prompt,
        task: resolvedVeoTask,
        sourceVideoPath: targetVideoPath || undefined,
        ...(targetVideoPath ? {} : { durationSeconds: 5 }),
      });

      if (!veoResult.success) {
        return c.json(
          {
            success: false,
            type: "veo_generation",
            mode: resolvedVeoTask === "edit" ? "veo_edit" : "veo_generate",
            decision: "veo",
            task: veoResult.task || resolvedVeoTask,
            model: veoResult.model,
            error: veoResult.error || "Gemini Omni Flash failed to process the video.",
            message: veoResult.error || "Gemini Omni Flash failed to process the video.",
          },
          422
        );
      }

      const veoRecord: MediaRecord = {
        id: recordId,
        title:
          title ||
          (resolvedVeoTask === "edit"
            ? "Omni Flash AI Edited Video"
            : "Omni Flash 1.2 AI Generated Video"),
        description: description || prompt,
        createdAt: new Date().toISOString(),
        metadata: {
          prompt,
          mode: resolvedVeoTask === "edit" ? "veo_edit" : "veo_generate",
          decision: "veo",
          task: veoResult.task || resolvedVeoTask,
          reasoning: agentResult.reasoning,
          model: veoResult.model,
          isFaceswap: false,
          veoStarted: true,
          pyStarted: false,
          colabStarted: false,
        },
        video: {
          originalName: veoResult.videoFilename,
          filename: veoResult.videoFilename,
          size: existsSync(join(VIDEO_DIR, veoResult.videoFilename))
            ? getFileSize(join(VIDEO_DIR, veoResult.videoFilename))
            : 1024,
          mimeType: "video/mp4",
          streamUrl: veoResult.streamUrl,
          downloadUrl: veoResult.downloadUrl,
        },
        audio: audioRecord,
      };

      saveRecord(veoRecord);

      return c.json({
        success: true,
        type: "veo_generation",
        mode: resolvedVeoTask === "edit" ? "veo_edit" : "veo_generate",
        decision: "veo",
        task: veoResult.task || resolvedVeoTask,
        reasoning: agentResult.reasoning,
        isFaceswap: false,
        veoStarted: true,
        pyStarted: false,
        colabStarted: false,
        model: veoResult.model,
        message:
          resolvedVeoTask === "edit"
            ? `Omni Flash AI edited video: ${agentResult.reasoning}`
            : `Omni Flash AI generated video: ${agentResult.reasoning}`,
        prompt,
        data: {
          id: recordId,
          title: veoRecord.title,
          video: veoRecord.video,
          audio: veoRecord.audio,
          streamUrl: veoRecord.video?.streamUrl,
          downloadUrl: veoRecord.video?.downloadUrl,
          model: veoResult.model,
          task: veoResult.task || resolvedVeoTask,
        },
      });
    }

    // Save standard record for non-Veo pipelines
    const isFaceswap = agentResult.decision === "colab_faceswap";
    const record: MediaRecord = {
      id: recordId,
      title: title || (isFaceswap ? "Face Swap Video" : "Transformed Video"),
      description: description || prompt,
      createdAt: new Date().toISOString(),
      metadata: {
        prompt,
        mode: isFaceswap ? "faceswap" : "transform",
        decision: agentResult.decision,
        reasoning: agentResult.reasoning,
        isFaceswap,
        veoStarted: false,
        pyStarted: isFaceswap,
        colabStarted: isFaceswap,
      },
      video: {
        originalName: originalVideoName,
        filename: safeVideoFilename,
        size: videoSize,
        mimeType: videoMime,
        streamUrl: `/api/stream/video/${safeVideoFilename}`,
        downloadUrl: `/api/download/video/${safeVideoFilename}`,
      },
      audio: audioRecord,
    };

    // CASE 2: Gemini Agent decided Caption / Subtitles (Audio Multimodal)
    if (agentResult.decision === "caption" || mode === "caption") {
      saveRecord(record);
      const workflowCtx: WorkflowContext = {
        targetVideoPath,
        safeVideoFilename,
        videoDir: VIDEO_DIR,
        audioDir: AUDIO_DIR,
        recordId,
      };

      const captionResult = await captionTool.execute({ prompt }, workflowCtx);
      if (!captionResult.success) return c.json(captionResult, 422);

      return c.json({
        success: true,
        type: "caption",
        mode: "caption",
        decision: "caption",
        reasoning: agentResult.reasoning,
        tool: "caption",
        message: captionResult.message,
        prompt,
        captions: captionResult.captions,
        fullText: captionResult.fullText,
        audioUrl: captionResult.audioUrl,
        logs: captionResult.logs,
        cueCount: captionResult.cueCount,
        data: {
          id: recordId,
          captions: captionResult.captions,
          fullText: captionResult.fullText,
          audioUrl: captionResult.audioUrl,
          tool: "caption",
        },
      });
    }

    // CASE: Gemini Agent decided Create Music (DeepMind Lyria / MusicFX)
    if (agentResult.decision === "create_music" || mode === "music" || mode === "create_music") {
      const workflowCtx: WorkflowContext = {
        targetVideoPath,
        safeVideoFilename,
        videoDir: VIDEO_DIR,
        audioDir: AUDIO_DIR,
        recordId,
      };

      const musicResult = await musicTool.execute({ prompt }, workflowCtx);

      return c.json({
        success: true,
        type: "music",
        mode: "create_music",
        decision: "create_music",
        reasoning: agentResult.reasoning,
        tool: "create_music",
        message: musicResult.message,
        prompt,
        model: musicResult.model,
        audioUrl: musicResult.audioUrl,
        downloadUrl: musicResult.downloadUrl,
        genre: musicResult.genre,
        mood: musicResult.mood,
        tempo: musicResult.tempo,
        durationSeconds: musicResult.durationSeconds,
        logs: musicResult.logs,
        data: {
          id: recordId,
          model: musicResult.model,
          audioUrl: musicResult.audioUrl,
          downloadUrl: musicResult.downloadUrl,
          genre: musicResult.genre,
          mood: musicResult.mood,
          tempo: musicResult.tempo,
          durationSeconds: musicResult.durationSeconds,
          tool: "create_music",
        },
      });
    }

    // CASE: Gemini Agent decided Remove Audio (Mute / Strip audio)
    if (agentResult.decision === "remove_audio" || mode === "remove_audio" || mode === "mute") {
      const removeResult = await removeAudioTool.execute({ prompt }, workflowCtx);
      if (!removeResult.success) return c.json(removeResult, 422);
      const filename = removeResult.videoFilename!;
      record.video = {
        originalName: originalVideoName,
        filename,
        size: getFileSize(join(VIDEO_DIR, filename)),
        mimeType: "video/mp4",
        streamUrl: removeResult.videoUrl!,
        downloadUrl: removeResult.downloadUrl!,
      };
      saveRecord(record);

      return c.json({
        success: true,
        type: "remove_audio",
        mode: "remove_audio",
        decision: "remove_audio",
        reasoning: agentResult.reasoning,
        tool: "remove_audio",
        message: removeResult.message,
        prompt,
        videoUrl: removeResult.videoUrl,
        downloadUrl: removeResult.downloadUrl,
        audioRemoved: removeResult.audioRemoved,
        logs: removeResult.logs,
        data: {
          id: recordId,
          videoUrl: removeResult.videoUrl,
          downloadUrl: removeResult.downloadUrl,
          audioRemoved: removeResult.audioRemoved,
          tool: "remove_audio",
        },
      });
    }

    if (!isFaceswap) {
      const result = await honoTransformTool.execute({ prompt }, workflowCtx);
      if (!result.success) return c.json(result, 422);
      if (result.videoFilename) {
        record.video = {
          originalName: originalVideoName,
          filename: result.videoFilename,
          size: getFileSize(join(VIDEO_DIR, result.videoFilename)),
          mimeType: "video/mp4",
          streamUrl: result.videoUrl,
          downloadUrl: result.downloadUrl,
        };
      }
      if (result.audioFilename) {
        record.video = undefined;
        record.audio = {
          originalName: originalVideoName,
          filename: result.audioFilename,
          size: getFileSize(join(AUDIO_DIR, result.audioFilename)),
          mimeType: "audio/mpeg",
          streamUrl: result.audioUrl,
          downloadUrl: result.downloadUrl,
        };
      }
      saveRecord(record);
      return c.json({
        ...result,
        type: "video_transformation",
        mode: "hono_direct",
        decision: "hono_direct",
        reasoning: agentResult.reasoning,
        isFaceswap: false,
        veoStarted: false,
        pyStarted: false,
        colabStarted: false,
        data: {
          id: recordId,
          title: record.title,
          video: record.video,
          audio: record.audio,
          streamUrl: result.videoUrl ?? result.audioUrl,
          downloadUrl: result.downloadUrl,
        },
      });


    }

    // CASE 3: Gemini Agent decided Face Swap is explicitly specified
    // -> Only then start Colab / Python pipeline
    const faceSwapResult = await faceSwapTool.execute(
      {
        prompt,
        compositeMode: "replace",
        colormap: "inferno",
      },
      workflowCtx
    );

    const jobId = faceSwapResult.jobId;
    const job: TransformJob = {
      id: jobId,
      type: "faceswap",
      status: "completed",
      createdAt: new Date().toISOString(),
      prompt,
      videoPath: targetVideoPath,
      pyStarted: true,
      colabStarted: true,
      outputVideo: faceSwapResult.maskedVideoUrl,
      outputAudio: faceSwapResult.audioUrl,
      logs: faceSwapResult.logs,
    };
    jobs.set(jobId, job);

    record.video = {
      originalName: faceSwapResult.maskedVideoFilename,
      filename: faceSwapResult.maskedVideoFilename,
      size: 1024,
      mimeType: "video/mp4",
      streamUrl: faceSwapResult.maskedVideoUrl,
      downloadUrl: faceSwapResult.maskedVideoDownloadUrl,
    };
    record.audio = {
      originalName: faceSwapResult.audioFilename,
      filename: faceSwapResult.audioFilename,
      size: 512,
      mimeType: "audio/wav",
      streamUrl: faceSwapResult.audioUrl,
      downloadUrl: faceSwapResult.audioUrl,
    };
    record.metadata = {
      ...record.metadata,
      jobId,
      maskedVideoUrl: faceSwapResult.maskedVideoUrl,
      maskedVideoDownloadUrl: faceSwapResult.maskedVideoDownloadUrl,
      audioUrl: faceSwapResult.audioUrl,
      pipeline: faceSwapResult.pipeline,
      details: faceSwapResult.details,
    };
    saveRecord(record);

    return c.json({
      success: true,
      type: "faceswap",
      mode: "colab_faceswap",
      decision: "colab_faceswap",
      reasoning: agentResult.reasoning,
      isFaceswap: true,
      veoStarted: false,
      pyStarted: true,
      colabStarted: true,
      jobId,
      message: "Face Swap specified: Colab/Python pipeline executed and masked video generated.",
      prompt,
      maskedVideoUrl: faceSwapResult.maskedVideoUrl,
      maskedVideoDownloadUrl: faceSwapResult.maskedVideoDownloadUrl,
      audioUrl: faceSwapResult.audioUrl,
      logs: faceSwapResult.logs,
      details: faceSwapResult.details,
      data: {
        id: recordId,
        jobId,
        status: "completed",
        video: record.video,
        audio: record.audio,
        streamUrl: faceSwapResult.maskedVideoUrl,
        downloadUrl: faceSwapResult.maskedVideoDownloadUrl,
        pipeline: "Colab (process_genjustu.py / T4 GPU)",
        maskedVideoUrl: faceSwapResult.maskedVideoUrl,
        maskedVideoDownloadUrl: faceSwapResult.maskedVideoDownloadUrl,
        audioUrl: faceSwapResult.audioUrl,
        details: faceSwapResult.details,
      },
    });


  } catch (err: any) {
    console.error("Transform error:", err);
    return c.json(
      {
        success: false,
        error: "Failed to process transformation: " + (err.message || String(err)),
      },
      500
    );
  }
});



// Alias: /api/video-transform
app.post("/api/video-transform", async (c) => {
  return app.fetch(
    new Request(c.req.url.replace("/api/video-transform", "/api/transform"), {
      method: "POST",
      headers: c.req.raw.headers,
      body: c.req.raw.body,
    })
  );
});



// Check job status: GET /api/transform/jobs/:id
app.get("/api/transform/jobs/:id", (c) => {
  const id = c.req.param("id");
  const job = jobs.get(id);
  if (!job) {
    return c.json({ error: "Job not found." }, 404);
  }
  return c.json({ success: true, job });


});



// List all jobs: GET /api/transform/jobs
app.get("/api/transform/jobs", (c) => {
  return c.json({
    success: true,
    count: jobs.size,
    jobs: Array.from(jobs.values()),
  });


});



/**
 * ROUTE 4: GEMINI AGENT WORKFLOW & TOOL CALLING
 * - Evaluates prompt using Gemini Agent
 * - Auto-decides and invokes tools (face_swap, veo_video_generate, hono_media_transform)
 * - Returns execution trail, tool results, and masked video outputs
 */
app.on("POST", ["/api/workflow/agent", "/api/gemini/workflow"], async (c) => {
  try {
    let prompt = "";
    let videoFilename: string | undefined;
    let modeOverride: string | undefined;
    let targetVideoPath: string | undefined;
    const recordId = "wf_" + randomUUID().slice(0, 10);

    const contentType = c.req.header("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      prompt = (formData.get("prompt") as string) || "";
      videoFilename = (formData.get("videoFilename") as string) || undefined;
      modeOverride = (formData.get("mode") as string) || (formData.get("modeOverride") as string) || undefined;

      const videoEntry = formData.get("video");
      if (videoEntry && typeof videoEntry !== "string" && (videoEntry as File).size > 0) {
        const videoFile = videoEntry as File;
        const ext = extname(videoFile.name) || ".mp4";
        const safeFilename = `video_${recordId}${ext}`;
        const destination = join(VIDEO_DIR, safeFilename);
        await writeFileData(destination, await videoFile.arrayBuffer());
        targetVideoPath = destination;
        videoFilename = safeFilename;
      }
    } else {
      const body = await c.req.json().catch(() => ({}));
      prompt = body.prompt || "";
      videoFilename = body.videoFilename;
      modeOverride = body.mode || body.modeOverride;
    }

    if (!prompt) {
      return c.json({ success: false, error: "Prompt is required for workflow agent execution." }, 400);
    }

    if (videoFilename && !targetVideoPath) {
      const safe = basename(videoFilename);
      const possiblePath = join(VIDEO_DIR, safe);
      if (existsSync(possiblePath)) {
        targetVideoPath = possiblePath;
      }
    }

    const workflowContext: WorkflowContext = {
      targetVideoPath,
      safeVideoFilename: videoFilename,
      videoDir: VIDEO_DIR,
      audioDir: AUDIO_DIR,
      recordId,
    };

    const workflowResult = await runGeminiAgentWorkflow(
      {
        prompt,
        videoPath: targetVideoPath,
        videoFilename,
        modeOverride,
      },
      workflowContext
    );

    const now = new Date().toISOString();
    void syncTransformJobToConvex({
      jobId: recordId,
      mode: modeOverride || "agent",
      toolName: workflowResult.toolCalled,
      prompt,
      status: workflowResult.success ? "completed" : "failed",
      result: workflowResult,
      error: workflowResult.success ? undefined : String(workflowResult.toolResult.error ?? workflowResult.agentResponse),
      createdAt: now,
      updatedAt: now,
    });

    return c.json(workflowResult);
  } catch (err: any) {
    console.error("Workflow agent error:", err);
    return c.json(
      {
        success: false,
        error: "Failed to run agent workflow: " + (err.message || String(err)),
      },
      500
    );
  }
});



/**
 * List all available Agent tools in the registry
 */
app.on("GET", ["/api/workflow/tools", "/api/gemini/workflow"], (c) => {
  const tools = listTools().map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));
  return c.json({
    success: true,
    count: tools.length,
    tools,
  });
});

/**
 * List the prebuilt skills the Gemini agent can activate (read-only).
 */
app.get("/api/workflow/skills", (c) => {
  const skills = listSkills().map((s) => ({
    name: s.name,
    description: s.description,
    source: s.source,
    allowedTools: s.allowedTools,
    triggers: s.triggers,
  }));
  return c.json({ success: true, count: skills.length, skills });
});

/**
 * List installed plugins and the tools and skills each one added (read-only).
 */
app.get("/api/workflow/plugins", (c) => {
  const plugins = listPlugins();
  return c.json({ success: true, count: plugins.length, plugins });
});

/**
 * ROUTE: VIDEO EFFECTS (plugins/video-effects)
 * Renders face-tracking effects onto a video from an explicit plan, without Gemini.
 * - JSON: { "videoFilename": "...", "effects": [{ "fx": "orbit", "start": 3, "end": 6 }], "quality": "1080p" }
 *   ("plan": { "effects": [...] } is accepted too, in the original claude-video-effects plan format.)
 * - multipart/form-data: video (file) or videoFilename, effects (JSON string), quality
 */
app.post("/api/effects", async (c) => {
  try {
    let effects: unknown;
    let quality: string | undefined;
    let videoFilename: string | undefined;
    let targetVideoPath: string | undefined;
    const recordId = "fx_" + randomUUID().slice(0, 10);

    const contentType = c.req.header("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      const rawEffects = (formData.get("effects") as string) || (formData.get("plan") as string) || "";
      try {
        effects = rawEffects ? JSON.parse(rawEffects) : undefined;
      } catch {
        return c.json({ success: false, error: "The effects field must be valid JSON." }, 400);
      }
      quality = (formData.get("quality") as string) || undefined;
      videoFilename = (formData.get("videoFilename") as string) || undefined;
      const videoEntry = formData.get("video");
      if (videoEntry && typeof videoEntry !== "string" && (videoEntry as File).size > 0) {
        const videoFile = videoEntry as File;
        const safeFilename = `video_${recordId}${extname(videoFile.name) || ".mp4"}`;
        targetVideoPath = join(VIDEO_DIR, safeFilename);
        await writeFileData(targetVideoPath, await videoFile.arrayBuffer());
        videoFilename = safeFilename;
      }
    } else {
      const body = await c.req.json().catch(() => ({}));
      effects = body.effects ?? body.plan;
      quality = body.quality;
      videoFilename = body.videoFilename;
    }

    // Accept { effects: [...] } (the plan file format) as well as a bare array.
    if (effects && !Array.isArray(effects) && typeof effects === "object") {
      effects = (effects as { effects?: unknown }).effects;
    }

    if (videoFilename && !targetVideoPath) {
      const possiblePath = join(VIDEO_DIR, basename(videoFilename));
      if (existsSync(possiblePath)) targetVideoPath = possiblePath;
    }

    const result = await videoEffectsTool.execute(
      {
        prompt: "Add video effects",
        effects: Array.isArray(effects) ? effects : [],
        quality: quality === "4k" ? "4k" : "1080p",
      },
      {
        targetVideoPath,
        safeVideoFilename: videoFilename,
        videoDir: VIDEO_DIR,
        audioDir: AUDIO_DIR,
        recordId,
      }
    );
    const status = result.success ? 200 : result.errorCode === "bad_request" ? 400 : 500;
    return c.json(result, status);
  } catch (err: any) {
    return c.json({ success: false, error: err?.message || String(err) }, 500);
  }
});

/**
 * ROUTE 5: DEDICATED CAPTION & SUBTITLE GENERATION
 * Extracts audio from input video/audio and generates time-aligned caption cues via Gemini
 */
app.on("POST", ["/api/caption", "/api/gemini/caption"], async (c) => {
  try {
    let prompt = "Transcribe audio and generate time-aligned captions";
    let videoFilename: string | undefined;
    let targetVideoPath: string | undefined;
    const recordId = "cap_" + randomUUID().slice(0, 10);

    const contentType = c.req.header("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      prompt = (formData.get("prompt") as string) || prompt;
      videoFilename = (formData.get("videoFilename") as string) || undefined;
      const fileEntry = formData.get("video") || formData.get("audio");
      if (fileEntry && typeof fileEntry !== "string" && (fileEntry as File).size > 0) {
        const file = fileEntry as File;
        const ext = extname(file.name) || ".mp4";
        const safe = `media_${recordId}${ext}`;
        const dest = join(VIDEO_DIR, safe);
        await writeFileData(dest, await file.arrayBuffer());
        targetVideoPath = dest;
        videoFilename = safe;
      }
    } else {
      const body = await c.req.json().catch(() => ({}));
      prompt = body.prompt || prompt;
      videoFilename = body.videoFilename;
    }

    if (videoFilename && !targetVideoPath) {
      const safe = basename(videoFilename);
      const possiblePath = join(VIDEO_DIR, safe);
      if (existsSync(possiblePath)) {
        targetVideoPath = possiblePath;
      }
    }

    const workflowContext: WorkflowContext = {
      targetVideoPath,
      safeVideoFilename: videoFilename,
      videoDir: VIDEO_DIR,
      audioDir: AUDIO_DIR,
      recordId,
    };

    const captionResult = await captionTool.execute({ prompt }, workflowContext);
    const now = new Date().toISOString();
    void syncTransformJobToConvex({
      jobId: recordId,
      mode: "caption",
      toolName: "caption",
      prompt,
      status: captionResult.success ? "completed" : "failed",
      result: captionResult,
      error: captionResult.success ? undefined : captionResult.message,
      createdAt: now,
      updatedAt: now,
    });
    return c.json(captionResult);
  } catch (err: any) {
    return c.json({ success: false, error: err?.message || String(err) }, 500);
  }
});

/**
 * ROUTE 6: DEDICATED MUSIC GENERATION (Google DeepMind Lyria / MusicFX)
 */
app.post("/api/music", async (c) => {
  try {
    let prompt = "cinematic ambient background music";
    let genre: string | undefined;
    let mood: string | undefined;
    let tempo: number | undefined;
    let durationSeconds: number | undefined;
    const recordId = "mus_" + randomUUID().slice(0, 10);

    const contentType = c.req.header("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      prompt = (formData.get("prompt") as string) || prompt;
      genre = (formData.get("genre") as string) || undefined;
      mood = (formData.get("mood") as string) || undefined;
      const t = formData.get("tempo");
      if (t) tempo = Number(t);
      const d = formData.get("durationSeconds") || formData.get("duration");
      if (d) durationSeconds = Number(d);
    } else {
      const body = await c.req.json().catch(() => ({}));
      prompt = body.prompt || prompt;
      genre = body.genre;
      mood = body.mood;
      tempo = body.tempo;
      durationSeconds = body.durationSeconds || body.duration;
    }

    const workflowContext: WorkflowContext = {
      videoDir: VIDEO_DIR,
      audioDir: AUDIO_DIR,
      recordId,
    };

    const musicResult = await musicTool.execute(
      { prompt, genre, mood, tempo, durationSeconds },
      workflowContext
    );
    const now = new Date().toISOString();
    void syncTransformJobToConvex({
      jobId: recordId,
      mode: "music",
      toolName: "create_music",
      prompt,
      status: musicResult.success ? "completed" : "failed",
      result: musicResult,
      error: musicResult.success ? undefined : musicResult.message,
      createdAt: now,
      updatedAt: now,
    });
    return c.json(musicResult);
  } catch (err: any) {
    return c.json({ success: false, error: err?.message || String(err) }, 500);
  }
});

/**
 * ROUTE 7: DEDICATED REMOVE / MUTE AUDIO
 */
app.post("/api/remove-audio", async (c) => {
  try {
    let prompt = "remove audio and mute video";
    let videoFilename: string | undefined;
    let targetVideoPath: string | undefined;
    const recordId = "mut_" + randomUUID().slice(0, 10);

    const contentType = c.req.header("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      prompt = (formData.get("prompt") as string) || prompt;
      videoFilename = (formData.get("videoFilename") as string) || undefined;
      const fileEntry = formData.get("video");
      if (fileEntry && typeof fileEntry !== "string" && (fileEntry as File).size > 0) {
        const file = fileEntry as File;
        const ext = extname(file.name) || ".mp4";
        const safe = `video_${recordId}${ext}`;
        const dest = join(VIDEO_DIR, safe);
        await writeFileData(dest, await file.arrayBuffer());
        targetVideoPath = dest;
        videoFilename = safe;
      }
    } else {
      const body = await c.req.json().catch(() => ({}));
      prompt = body.prompt || prompt;
      videoFilename = body.videoFilename;
    }

    if (videoFilename && !targetVideoPath) {
      const safe = basename(videoFilename);
      const possiblePath = join(VIDEO_DIR, safe);
      if (existsSync(possiblePath)) {
        targetVideoPath = possiblePath;
      }
    }

    const workflowContext: WorkflowContext = {
      targetVideoPath,
      safeVideoFilename: videoFilename,
      videoDir: VIDEO_DIR,
      audioDir: AUDIO_DIR,
      recordId,
    };

    const removeResult = await removeAudioTool.execute({ prompt }, workflowContext);
    const now = new Date().toISOString();
    void syncTransformJobToConvex({
      jobId: recordId,
      mode: "remove_audio",
      toolName: "remove_audio",
      prompt,
      status: removeResult.success ? "completed" : "failed",
      result: removeResult,
      error: removeResult.error,
      createdAt: now,
      updatedAt: now,
    });
    return c.json(removeResult);
  } catch (err: any) {
    return c.json({ success: false, error: err?.message || String(err) }, 500);
  }
});



/**
 * Interactive Web UI for Testing Both Routes Directly in the Browser
 */
app.get("/", (c) => {
  return c.html(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Hono Audio & Video Backend</title>
  <style>
    :root {
      --bg: #0f172a;
      --card: #1e293b;
      --border: #334155;
      --primary: #38bdf8;
      --primary-hover: #0284c7;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --success: #22c55e;
      --font: system-ui, -apple-system, sans-serif;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: var(--font);
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.6;
      padding: 2rem 1rem;
    }
    .container {
      max-width: 900px;
      margin: 0 auto;
    }
    header {
      margin-bottom: 2rem;
      text-align: center;
    }
    h1 {
      font-size: 2.2rem;
      color: var(--primary);
      margin-bottom: 0.5rem;
    }
    p.lead {
      color: var(--muted);
      font-size: 1.1rem;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.75rem;
      margin-bottom: 2rem;
      box-shadow: 0 4px 6px -1px rgba(0,0,0,0.3);
    }
    .card-title {
      font-size: 1.3rem;
      margin-bottom: 1rem;
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .badge {
      display: inline-block;
      padding: 0.2rem 0.6rem;
      border-radius: 6px;
      font-size: 0.8rem;
      font-weight: 700;
      text-transform: uppercase;
    }
    .badge-post { background: #166534; color: #86efac; }
    .badge-get { background: #1e40af; color: #93c5fd; }
    .form-group {
      margin-bottom: 1.25rem;
    }
    label {
      display: block;
      margin-bottom: 0.35rem;
      font-weight: 600;
      color: var(--text);
    }
    .hint {
      font-size: 0.85rem;
      color: var(--muted);
      margin-bottom: 0.5rem;
    }
    input[type="text"], textarea, input[type="file"] {
      width: 100%;
      padding: 0.75rem;
      background: #090d16;
      border: 1px solid var(--border);
      border-radius: 8px;
      color: var(--text);
      font-family: inherit;
    }
    input[type="file"] {
      padding: 0.5rem;
    }
    button {
      background: var(--primary);
      color: #0f172a;
      font-weight: 700;
      border: none;
      border-radius: 8px;
      padding: 0.85rem 1.75rem;
      font-size: 1rem;
      cursor: pointer;
      transition: background 0.2s;
    }
    button:hover { background: var(--primary-hover); }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    .output-section {
      display: none;
      margin-top: 1.5rem;
      padding-top: 1.5rem;
      border-top: 1px solid var(--border);
    }
    video, audio {
      width: 100%;
      border-radius: 8px;
      margin-top: 0.5rem;
      margin-bottom: 1rem;
      background: #000;
    }
    pre {
      background: #090d16;
      border: 1px solid var(--border);
      padding: 1rem;
      border-radius: 8px;
      overflow-x: auto;
      font-size: 0.88rem;
      color: #38bdf8;
    }
    .routes-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 1rem;
    }
    .routes-table th, .routes-table td {
      text-align: left;
      padding: 0.75rem;
      border-bottom: 1px solid var(--border);
    }
    .routes-table th { color: var(--muted); font-size: 0.85rem; }
    code {
      background: #090d16;
      padding: 0.2rem 0.4rem;
      border-radius: 4px;
      font-size: 0.9em;
      color: #f472b6;
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>Hono Media Backend</h1>
      <p class="lead">Input Route (Upload Video/Audio/Basic fields) &amp; Output Route (Emit/Stream Video/Audio)</p>
    </header>

    <!-- Test Upload (Route 1) -->
    <div class="card">
      <div class="card-title">
        <span class="badge badge-post">POST</span>
        <span>Route 1: Input Route (<code>/api/upload</code>)</span>
      </div>
      <form id="uploadForm">
        <div class="form-group">
          <label>Title (Basic input)</label>
          <input type="text" id="title" name="title" placeholder="e.g. Morning Vlog or Podcast Episode 1" value="Demo Media">
        </div>
        <div class="form-group">
          <label>Description (Basic input)</label>
          <input type="text" id="description" name="description" placeholder="Brief description of the media" value="Test file upload with video and audio">
        </div>
        <div class="form-group">
          <label>Video File Input</label>
          <div class="hint">Supports MP4, WebM, MOV, MKV, etc.</div>
          <input type="file" id="videoFile" name="video" accept="video/*">
        </div>
        <div class="form-group">
          <label>Audio File Input</label>
          <div class="hint">Supports MP3, WAV, M4A, OGG, AAC, etc.</div>
          <input type="file" id="audioFile" name="audio" accept="audio/*">
        </div>
        <button type="submit" id="submitBtn">Upload Inputs to Backend</button>
      </form>

      <!-- Output Preview (Route 2) -->
      <div class="output-section" id="outputSection">
        <h3 style="margin-bottom: 0.75rem; color: var(--success);">Outputs Emitted from Backend (Route 2)</h3>
        
        <div id="videoContainer" style="display: none;">
          <label>Emitted Video Stream (<code>/api/stream/video/:filename</code>)</label>
          <video id="videoPlayer" controls></video>
        </div>

        <div id="audioContainer" style="display: none;">
          <label>Emitted Audio Stream (<code>/api/stream/audio/:filename</code>)</label>
          <audio id="audioPlayer" controls></audio>
        </div>

        <label style="margin-top: 1rem;">Server Response JSON</label>
        <pre><code id="jsonResponse"></code></pre>
      </div>
    </div>

    <!-- API Reference Card -->
    <div class="card">
      <div class="card-title">
        <span class="badge badge-get">API</span>
        <span>Available Routes Summary</span>
      </div>
      <table class="routes-table">
        <thead>
          <tr>
            <th>Method</th>
            <th>Route</th>
            <th>Purpose</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><span class="badge badge-post">POST</span></td>
            <td><code>/api/upload</code></td>
            <td>Input route: accepts <code>video</code>, <code>audio</code>, <code>title</code>, <code>description</code>, <code>metadata</code> (multipart/form-data)</td>
          </tr>
          <tr>
            <td><span class="badge badge-get">GET</span></td>
            <td><code>/api/stream/:type/:filename</code></td>
            <td>Output route: emits/streams video or audio with HTTP 206 Range seeking support</td>
          </tr>
          <tr>
            <td><span class="badge badge-get">GET</span></td>
            <td><code>/api/media/:filename</code></td>
            <td>Output route: shortcut to stream any video or audio file</td>
          </tr>
          <tr>
            <td><span class="badge badge-get">GET</span></td>
            <td><code>/api/download/:type/:filename</code></td>
            <td>Output route: emits media as a direct file download attachment</td>
          </tr>
          <tr>
            <td><span class="badge badge-get">GET</span></td>
            <td><code>/api/list</code></td>
            <td>Outputs list of all uploaded media records and streaming URLs</td>
          </tr>
          <tr>
            <td><span class="badge badge-get">GET</span></td>
            <td><code>/api/health</code></td>
            <td>Health check with Bun runtime status and uptime</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <script>
    const form = document.getElementById('uploadForm');
    const submitBtn = document.getElementById('submitBtn');
    const outputSection = document.getElementById('outputSection');
    const videoContainer = document.getElementById('videoContainer');
    const audioContainer = document.getElementById('audioContainer');
    const videoPlayer = document.getElementById('videoPlayer');
    const audioPlayer = document.getElementById('audioPlayer');
    const jsonResponse = document.getElementById('jsonResponse');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      submitBtn.disabled = true;
      submitBtn.innerText = 'Uploading...';

      const formData = new FormData(form);

      try {
        const res = await fetch('/api/upload', {
          method: 'POST',
          body: formData,
        });



        const data = await res.json();
        jsonResponse.textContent = JSON.stringify(data, null, 2);
        outputSection.style.display = 'block';

        if (data.success && data.data) {
          if (data.data.video) {
            videoPlayer.src = data.data.video.streamUrl;
            videoContainer.style.display = 'block';
          } else {
            videoContainer.style.display = 'none';
          }

          if (data.data.audio) {
            audioPlayer.src = data.data.audio.streamUrl;
            audioContainer.style.display = 'block';
          } else {
            audioContainer.style.display = 'none';
          }
        }
      } catch (err) {
        alert('Upload failed: ' + err.message);
      } finally {
        submitBtn.disabled = false;
        submitBtn.innerText = 'Upload Inputs to Backend';
      }
    });


  </script>
</body>
</html>
  `);
});



const PORT = Number(process.env.PORT) || 3001;
const HOSTNAME =
  process.env.HOST?.trim() ||
  (getBavkEnvironment() === "production" ? "0.0.0.0" : undefined);

export { app };

export default {
  ...(HOSTNAME ? { hostname: HOSTNAME } : {}),
  port: PORT,
  fetch: app.fetch,
  idleTimeout: 255,
};

if (!isWorkersRuntime()) {
  console.log(`🚀 Hono Media Backend (${getBavkEnvironment()}) running at http://${HOSTNAME || "localhost"}:${PORT}`);
}
