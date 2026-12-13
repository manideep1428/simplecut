/**
 * Background media job pipeline for Captions & Proxy Editing:
 * - Resumable/chunked upload session management
 * - Background 480p / 360p low-bitrate fast-scrub proxy creation
 * - Lazy 720p proxy generation on demand
 * - Compact 16 kHz mono speech audio extraction
 * - Asynchronous Gemini 3.5 Transcribe word-level transcription
 */
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  buildMediaStorageKeys,
  getStorageProvider,
  type StorageProvider,
  type UploadStrategy,
} from "./storage/provider";
import {
  getTranscriptionProvider,
  type TranscriptionResult,
} from "./transcribe-service";
import {
  convexFindMediaJobByMedia,
  convexGetMediaJob,
  syncCdnMediaToConvex,
  syncMediaJobToConvex,
} from "./convex-client";
import { quoteSandboxArg, runMediaTaskInE2B } from "./plugins/e2b-sandbox";
import { beginUpload, putUploadPart, publishUpload, uploadPrefix } from "./storage/worker-uploads";
import { workerMediaBucket, isWorkersRuntime, readFileBytes, writeFileData } from "./runtime-io";

export interface MediaJobRecord {
  jobId: string;
  ownerId?: string;
  projectId: string;
  mediaId: string;
  filename: string;
  storageProvider: "bunny" | "local";
  originalKey: string;
  originalUrl: string;
  cdnUrl?: string;
  proxyStatus: "pending" | "processing" | "ready" | "error";
  proxyResolution: "360p" | "480p";
  proxyKey?: string;
  proxyUrl?: string;
  proxy720Status: "not_requested" | "processing" | "ready" | "error";
  proxy720Key?: string;
  proxy720Url?: string;
  audioStatus: "pending" | "processing" | "ready" | "error";
  audioKey?: string;
  audioUrl?: string;
  transcriptionStatus: "pending" | "processing" | "ready" | "error";
  transcript?: TranscriptionResult;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

interface ChunkUploadSession {
  uploadId: string;
  ownerId?: string;
  ownerEmail?: string;
  projectId: string;
  mediaId: string;
  filename: string;
  mimeType: string;
  objectKey: string;
  tempDir: string;
  chunksReceived: Set<number>;
}

const mediaJobs = new Map<string, MediaJobRecord>();
const chunkSessions = new Map<string, ChunkUploadSession>();

export function getMediaJob(jobId: string): MediaJobRecord | undefined {
  return mediaJobs.get(jobId);
}

function hydrateMediaJobFromConvex(doc: Record<string, unknown> | null): MediaJobRecord | undefined {
  if (!doc || typeof doc.jobId !== "string") return undefined;
  let transcript: TranscriptionResult | undefined;
  if (typeof doc.transcriptJson === "string" && doc.transcriptJson.length > 0) {
    try {
      transcript = JSON.parse(doc.transcriptJson) as TranscriptionResult;
    } catch {
      transcript = undefined;
    }
  }
  const hydrated: MediaJobRecord = {
    jobId: doc.jobId,
    ownerId: typeof doc.ownerId === "string" ? doc.ownerId : undefined,
    projectId: String(doc.projectId ?? ""),
    mediaId: String(doc.mediaId ?? ""),
    filename: String(doc.filename ?? ""),
    storageProvider: doc.storageProvider === "bunny" ? "bunny" : "local",
    originalKey: String(doc.originalKey ?? ""),
    originalUrl: String(doc.originalUrl ?? ""),
    proxyStatus: (doc.proxyStatus as MediaJobRecord["proxyStatus"]) ?? "pending",
    proxyResolution: doc.proxyResolution === "360p" ? "360p" : "480p",
    proxyKey: typeof doc.proxyKey === "string" ? doc.proxyKey : undefined,
    proxyUrl: typeof doc.proxyUrl === "string" ? doc.proxyUrl : undefined,
    proxy720Status: (doc.proxy720Status as MediaJobRecord["proxy720Status"]) ?? "not_requested",
    proxy720Key: typeof doc.proxy720Key === "string" ? doc.proxy720Key : undefined,
    proxy720Url: typeof doc.proxy720Url === "string" ? doc.proxy720Url : undefined,
    audioStatus: (doc.audioStatus as MediaJobRecord["audioStatus"]) ?? "pending",
    audioKey: typeof doc.audioKey === "string" ? doc.audioKey : undefined,
    audioUrl: typeof doc.audioUrl === "string" ? doc.audioUrl : undefined,
    transcriptionStatus:
      (doc.transcriptionStatus as MediaJobRecord["transcriptionStatus"]) ?? "pending",
    transcript,
    error: typeof doc.error === "string" ? doc.error : undefined,
    createdAt: String(doc.createdAt ?? new Date().toISOString()),
    updatedAt: String(doc.updatedAt ?? new Date().toISOString()),
  };
  mediaJobs.set(hydrated.jobId, hydrated);
  return hydrated;
}

export async function getOrHydrateMediaJob(
  jobId: string
): Promise<MediaJobRecord | undefined> {
  const cached = mediaJobs.get(jobId);
  if (cached) return cached;
  const fromConvex = await convexGetMediaJob(jobId).catch(() => null);
  return hydrateMediaJobFromConvex(fromConvex);
}

export async function findOrHydrateMediaJobByMedia(
  projectId: string,
  mediaId: string
): Promise<MediaJobRecord | undefined> {
  const cached = findMediaJobByMedia(projectId, mediaId);
  if (cached) return cached;
  const fromConvex = await convexFindMediaJobByMedia(projectId, mediaId).catch(
    () => null
  );
  return hydrateMediaJobFromConvex(fromConvex);
}

export function findMediaJobByMedia(
  projectId: string,
  mediaId: string
): MediaJobRecord | undefined {
  for (const job of mediaJobs.values()) {
    if (job.projectId === projectId && job.mediaId === mediaId) {
      return job;
    }
  }
  return undefined;
}

export async function initDirectUpload({
  userId,
  ownerEmail,
  projectId,
  mediaId,
  filename,
  mimeType,
  fileSize,
  baseServerUrl,
}: {
  userId?: string;
  ownerEmail?: string;
  projectId: string;
  mediaId: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  baseServerUrl?: string;
}): Promise<UploadStrategy> {
  const storage = getStorageProvider();
  const strategy = await storage.createDirectUploadSession({
    userId,
    projectId,
    mediaId,
    filename,
    mimeType,
    fileSize,
    baseServerUrl,
  });

  if (strategy.kind === "chunked-server") {
    const bucket = workerMediaBucket.getStore();
    if (bucket) {
      await beginUpload(bucket, uploadPrefix("media", userId, strategy.uploadId), {
        projectId, mediaId, filename, mimeType, fileSize, chunkSize: strategy.chunkSizeBytes, objectKey: strategy.objectKey,
      });
      return strategy;
    }
    const tempDir = join(tmpdir(), "bavk-chunks", strategy.uploadId);
    mkdirSync(tempDir, { recursive: true });
    chunkSessions.set(strategy.uploadId, {
      uploadId: strategy.uploadId,
      ownerId: userId,
      ownerEmail,
      projectId,
      mediaId,
      filename,
      mimeType,
      objectKey: strategy.objectKey,
      tempDir,
      chunksReceived: new Set(),
    });
  }

  return strategy;
}

export async function storeUploadChunk({
  uploadId,
  ownerId,
  chunkIndex,
  data,
}: {
  uploadId: string;
  ownerId?: string;
  chunkIndex: number;
  data: Uint8Array;
}): Promise<{ uploadId: string; chunkIndex: number; size: number }> {
  const bucket = workerMediaBucket.getStore();
  if (bucket) {
    await putUploadPart(bucket, uploadPrefix("media", ownerId, uploadId), chunkIndex, data);
    return { uploadId, chunkIndex, size: data.byteLength };
  }
  const session = chunkSessions.get(uploadId);
  if (!session || !ownerId || session.ownerId !== ownerId) {
    throw new Error(`Upload session not found: ${uploadId}`);
  }
  const chunkPath = join(session.tempDir, `chunk_${String(chunkIndex).padStart(6, "0")}`);
  await writeFileData(chunkPath, data);
  session.chunksReceived.add(chunkIndex);
  return { uploadId, chunkIndex, size: data.byteLength };
}

export async function completeChunkedUpload({
  uploadId,
  ownerId,
  totalChunks,
}: {
  uploadId: string;
  ownerId?: string;
  totalChunks: number;
}): Promise<{
  objectKey: string;
  cdnUrl: string;
  size: number;
  storageProvider: "bunny" | "local";
  projectId: string;
  mediaId: string;
  filename: string;
  savedToConvex: boolean;
}> {
  const bucket = workerMediaBucket.getStore();
  if (bucket) {
    const upload = await publishUpload(bucket, uploadPrefix("media", ownerId, uploadId), totalChunks);
    if (!upload.projectId || !upload.mediaId) throw new Error("Invalid media upload session.");
    return registerChunkedMedia({ ...upload, ownerId, projectId: upload.projectId, mediaId: upload.mediaId }, upload.fileSize);
  }
  const session = chunkSessions.get(uploadId);
  if (!session || !ownerId || session.ownerId !== ownerId) {
    throw new Error(`Upload session not found: ${uploadId}`);
  }

  const parts: Uint8Array[] = [];
  let totalSize = 0;
  for (let i = 0; i < totalChunks; i++) {
    const chunkPath = join(session.tempDir, `chunk_${String(i).padStart(6, "0")}`);
    if (!existsSync(chunkPath)) {
      throw new Error(`Missing chunk ${i} of ${totalChunks} for upload ${uploadId}`);
    }
    const bytes = await readFileBytes(chunkPath);
    parts.push(bytes);
    totalSize += bytes.byteLength;
  }

  const merged = new Uint8Array(totalSize);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }

  const storage = getStorageProvider();
  const uploaded = await storage.putBuffer({
    key: session.objectKey,
    data: merged,
    contentType: session.mimeType,
  });

  const result = await registerChunkedMedia(session, uploaded.size);
  rmSync(session.tempDir, { recursive: true, force: true });
  chunkSessions.delete(uploadId);
  return result;
}

async function registerChunkedMedia(session: Pick<ChunkUploadSession,
  "ownerId" | "ownerEmail" | "projectId" | "mediaId" | "filename" | "mimeType" | "objectKey">, size: number) {
  const storage = getStorageProvider();
  const cdnUrl = storage.getCdnUrl(session.objectKey);
  const convexSync = await syncCdnMediaToConvex({
    ownerId: session.ownerId,
    ownerEmail: session.ownerEmail,
    projectId: session.projectId,
    mediaId: session.mediaId,
    filename: session.filename,
    mimeType: session.mimeType,
    size,
    storageProvider: storage.name,
    storageKey: session.objectKey,
    cdnUrl,
    originalUrl: cdnUrl,
  });

  return {
    objectKey: session.objectKey,
    cdnUrl,
    size,
    storageProvider: storage.name,
    projectId: session.projectId,
    mediaId: session.mediaId,
    filename: session.filename,
    savedToConvex: convexSync.ok,
  };
}

function scopedOriginalKey(keys: ReturnType<typeof buildMediaStorageKeys>, supplied?: string) {
  if (!supplied) return keys.originalKey;
  const legacyPrefix = keys.projectPrefix.replace(/^users\/[^/]+\//, "");
  const inProject = [keys.projectPrefix, legacyPrefix].some((prefix) => supplied.startsWith(prefix + "/"));
  // Reject path normalization before resolving a local path or a CDN URL.
  if (!inProject || supplied.includes("\\") || supplied.includes("%") ||
      supplied.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("The original file does not belong to this project.");
  }
  return supplied;
}

export async function registerUploadedMediaToConvex(params: {
  ownerId?: string;
  ownerEmail?: string;
  projectId: string;
  mediaId: string;
  filename: string;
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
}) {
  const storage = getStorageProvider();
  const keys = buildMediaStorageKeys({
    userId: params.ownerId,
    projectId: params.projectId,
    mediaId: params.mediaId,
    filename: params.filename,
  });
  const storageKey = scopedOriginalKey(keys, params.objectKey);
  const cdnUrl = params.cdnUrl || params.originalUrl || storage.getCdnUrl(storageKey);
  const storageProvider = params.storageProvider || storage.name;

  const syncResult = await syncCdnMediaToConvex({
    ownerId: params.ownerId,
    ownerEmail: params.ownerEmail,
    projectId: params.projectId,
    mediaId: params.mediaId,
    filename: params.filename,
    mimeType: params.mimeType,
    size: params.size,
    mediaType: params.mediaType,
    storageProvider,
    storageKey,
    cdnUrl,
    originalUrl: params.originalUrl ?? cdnUrl,
    proxyUrl: params.proxyUrl,
    proxy720Url: params.proxy720Url,
    audioUrl: params.audioUrl,
    mediaJobId: params.mediaJobId,
  });

  return {
    savedToConvex: syncResult.ok,
    error: syncResult.error,
    storageProvider,
    objectKey: storageKey,
    cdnUrl,
  };
}

async function runFfmpeg(args: string[]): Promise<{ ok: boolean; stderr: string }> {
  const bun = (globalThis as { Bun?: { spawn?: typeof Bun.spawn } }).Bun;
  if (!isWorkersRuntime() && typeof bun?.spawn === "function") {
    try {
      const proc = bun.spawn(["ffmpeg", ...args], {
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, code] = await Promise.all([
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { ok: code === 0, stderr };
    } catch (err: any) {
      return { ok: false, stderr: err?.message || String(err) };
    }
  }

  // Workers runtime: translate `-i <input> ... <output>` to E2B sandbox execution.
  const inputs: Array<{ localPath: string; remotePath: string }> = [];
  const outputLocalPath = args.at(-1)!;
  const remoteOutput = "/workspace/out/media_job_out" + (extname(outputLocalPath) || ".mp4");
  const remoteArgs = args.map((arg, index) => {
    if (index === args.length - 1) return remoteOutput;
    if (args[index - 1] !== "-i") return arg;
    const remotePath = "/workspace/in/input_" + inputs.length + (extname(arg) || ".mp4");
    inputs.push({ localPath: arg, remotePath });
    return remotePath;
  });
  const e2bRes = await runMediaTaskInE2B({
    inputs,
    requiresFfmpeg: true,
    commands: ["ffmpeg -nostdin -v error -y " + remoteArgs.map(quoteSandboxArg).join(" ")],
    outputRemotePath: remoteOutput,
    outputLocalPath,
  });
  return { ok: e2bRes.success, stderr: e2bRes.stderr || e2bRes.error || "" };
}

/**
 * Starts background proxy + 16 kHz mono audio extraction + Gemini 3.5 Transcribe.
 * Returns immediately with `jobId` so the UI can start editing as soon as `proxyStatus === "ready"`,
 * even while `transcriptionStatus` is still processing.
 */
export function startMediaProcessingJob({
  ownerId,
  projectId,
  mediaId,
  filename,
  objectKey,
  previewHeightHint,
  language = "auto",
  autoTranscribe = true,
  onBackgroundPromise,
}: {
  ownerId?: string;
  projectId: string;
  mediaId: string;
  filename: string;
  objectKey?: string;
  previewHeightHint?: number;
  language?: string;
  autoTranscribe?: boolean;
  onBackgroundPromise?: (promise: Promise<unknown>) => void;
}): MediaJobRecord {
  const storage = getStorageProvider();
  const keys = buildMediaStorageKeys({ userId: ownerId, projectId, mediaId, filename });
  const originalKey = scopedOriginalKey(keys, objectKey);
  const proxyResolution: "360p" | "480p" =
    previewHeightHint && previewHeightHint <= 380 ? "360p" : "480p";
  const proxyKey =
    proxyResolution === "360p" ? keys.proxy360Key : keys.proxy480Key;

  const jobId = `mjob_${randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const originalCdnUrl = storage.getCdnUrl(originalKey);
  const job: MediaJobRecord = {
    jobId,
    ownerId,
    projectId,
    mediaId,
    filename,
    storageProvider: storage.name,
    originalKey,
    originalUrl: originalCdnUrl,
    cdnUrl: originalCdnUrl,
    proxyStatus: "processing",
    proxyResolution,
    proxyKey,
    proxyUrl: storage.getCdnUrl(proxyKey),
    proxy720Status: "not_requested",
    audioStatus: "processing",
    audioKey: keys.audioKey,
    audioUrl: storage.getCdnUrl(keys.audioKey),
    transcriptionStatus: autoTranscribe ? "pending" : "ready",
    createdAt: now,
    updatedAt: now,
  };
  mediaJobs.set(jobId, job);
  void syncMediaJobToConvex(job);
  void syncCdnMediaToConvex({
    ownerId,
    projectId,
    mediaId,
    filename,
    storageProvider: storage.name,
    storageKey: originalKey,
    cdnUrl: originalCdnUrl,
    originalUrl: originalCdnUrl,
    proxyUrl: job.proxyUrl,
    audioUrl: job.audioUrl,
    mediaJobId: jobId,
  });

  const jobPromise = executeMediaPipeline(job, storage, language, autoTranscribe);
  if (onBackgroundPromise) {
    onBackgroundPromise(jobPromise);
  }
  return job;
}

async function executeMediaPipeline(
  job: MediaJobRecord,
  storage: StorageProvider,
  language: string,
  autoTranscribe: boolean
): Promise<void> {
  const workDir = join(tmpdir(), "bavk-jobs", job.jobId);
  mkdirSync(workDir, { recursive: true });

  const localOriginal = join(workDir, basename(job.originalKey) || "original.mp4");
  const localProxy = join(workDir, `proxy_${job.proxyResolution}.mp4`);
  const localAudio = join(workDir, "audio_16k.mp3");

  try {
    await storage.getObjectToFile({ key: job.originalKey, destPath: localOriginal });

    const targetHeight = job.proxyResolution === "360p" ? 360 : 480;

    // 1. Create low-bitrate fast-scrubbing proxy video + 2. Extract 16kHz mono speech audio in parallel
    const proxyPromise = runFfmpeg([
      "-y",
      "-i",
      localOriginal,
      "-vf",
      `scale=-2:'min(${targetHeight},ih)'`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "28",
      "-g",
      "24",
      "-keyint_min",
      "24",
      "-sc_threshold",
      "0",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-movflags",
      "+faststart",
      localProxy,
    ]).then(async (res) => {
      if (res.ok && existsSync(localProxy)) {
        const uploaded = await storage.putObject({
          key: job.proxyKey!,
          filePath: localProxy,
          contentType: "video/mp4",
        });
        job.proxyUrl = uploaded.cdnUrl;
        job.proxyStatus = "ready";
        void syncCdnMediaToConvex({
          ownerId: job.ownerId,
          projectId: job.projectId,
          mediaId: job.mediaId,
          filename: job.filename,
          storageProvider: storage.name,
          storageKey: job.originalKey,
          cdnUrl: job.cdnUrl ?? job.originalUrl,
          originalUrl: job.originalUrl,
          proxyUrl: job.proxyUrl,
          audioUrl: job.audioUrl,
          mediaJobId: job.jobId,
        });
      } else {
        job.proxyStatus = "error";
        job.error = res.stderr.slice(-300);
      }
      job.updatedAt = new Date().toISOString();
      void syncMediaJobToConvex(job);
    });

    const audioPromise = runFfmpeg([
      "-y",
      "-i",
      localOriginal,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "32k",
      localAudio,
    ]).then(async (res) => {
      if (res.ok && existsSync(localAudio)) {
        const uploaded = await storage.putObject({
          key: job.audioKey!,
          filePath: localAudio,
          contentType: "audio/mpeg",
        });
        job.audioUrl = uploaded.cdnUrl;
        job.audioStatus = "ready";
      } else {
        job.audioStatus = "error";
      }
      job.updatedAt = new Date().toISOString();
      void syncMediaJobToConvex(job);
    });

    await Promise.all([proxyPromise, audioPromise]);

    // 3. Run Gemini 3.5 Transcribe on ONLY the compact 16 kHz mono audio file
    if (autoTranscribe && job.audioStatus === "ready" && existsSync(localAudio)) {
      job.transcriptionStatus = "processing";
      job.updatedAt = new Date().toISOString();
      void syncMediaJobToConvex(job);
      try {
        const provider = getTranscriptionProvider();
        const transcript = await provider.transcribe({
          audioFilePath: localAudio,
          mimeType: "audio/mpeg",
          language,
          enableDiarization: true,
        });
        job.transcript = transcript;
        job.transcriptionStatus = "ready";
      } catch (err: any) {
        job.transcriptionStatus = "error";
        job.error = err?.message || String(err);
      }
      job.updatedAt = new Date().toISOString();
      void syncMediaJobToConvex(job);
    }
  } catch (err: any) {
    job.proxyStatus = job.proxyStatus === "ready" ? "ready" : "error";
    job.audioStatus = job.audioStatus === "ready" ? "ready" : "error";
    if (autoTranscribe && job.transcriptionStatus !== "ready") {
      job.transcriptionStatus = "error";
    }
    job.error = err?.message || String(err);
    job.updatedAt = new Date().toISOString();
    void syncMediaJobToConvex(job);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/** Lazily generates and caches the 720p proxy only when the user requests 720p preview. */
export async function ensure720pProxy({
  ownerId,
  projectId,
  mediaId,
  filename,
  objectKey,
}: {
  ownerId?: string;
  projectId: string;
  mediaId: string;
  filename: string;
  objectKey?: string;
}): Promise<{ status: "ready"; proxy720Url: string; proxy720Key: string }> {
  const storage = getStorageProvider();
  const keys = buildMediaStorageKeys({ userId: ownerId, projectId, mediaId, filename });
  const existing = findMediaJobByMedia(projectId, mediaId);

  if (existing?.proxy720Status === "ready" && existing.proxy720Url && existing.proxy720Key) {
    return {
      status: "ready",
      proxy720Url: existing.proxy720Url,
      proxy720Key: existing.proxy720Key,
    };
  }

  if (await storage.objectExists(keys.proxy720Key)) {
    const url = storage.getCdnUrl(keys.proxy720Key);
    if (existing) {
      existing.proxy720Status = "ready";
      existing.proxy720Key = keys.proxy720Key;
      existing.proxy720Url = url;
    }
    return { status: "ready", proxy720Url: url, proxy720Key: keys.proxy720Key };
  }

  if (existing) existing.proxy720Status = "processing";

  const workDir = join(tmpdir(), "bavk-720p", randomUUID().slice(0, 8));
  mkdirSync(workDir, { recursive: true });
  try {
    const localOriginal = join(workDir, basename(filename) || "original.mp4");
    const local720 = join(workDir, "proxy_720p.mp4");
    await storage.getObjectToFile({
      key: scopedOriginalKey(keys, objectKey),
      destPath: localOriginal,
    });
    const res = await runFfmpeg([
      "-y",
      "-i",
      localOriginal,
      "-vf",
      "scale=-2:'min(720,ih)'",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-g",
      "24",
      "-keyint_min",
      "24",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      local720,
    ]);
    if (!res.ok || !existsSync(local720)) {
      throw new Error(`720p proxy FFmpeg failed: ${res.stderr.slice(-200)}`);
    }
    const uploaded = await storage.putObject({
      key: keys.proxy720Key,
      filePath: local720,
      contentType: "video/mp4",
    });
    if (existing) {
      existing.proxy720Status = "ready";
      existing.proxy720Key = keys.proxy720Key;
      existing.proxy720Url = uploaded.cdnUrl;
      existing.updatedAt = new Date().toISOString();
      void syncMediaJobToConvex(existing);
    }
    return {
      status: "ready",
      proxy720Url: uploaded.cdnUrl,
      proxy720Key: keys.proxy720Key,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
