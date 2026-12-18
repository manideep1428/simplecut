import { AsyncLocalStorage } from "node:async_hooks";
import type { EditActivityStep } from "./edit-activity";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import {
  getBavkEnvironment,
  getEnvScopedConvexSiteUrl,
  getEnvScopedConvexUrl,
} from "./env-config";
import { isWorkersRuntime } from "./runtime-io";

export interface ConvexHealthInfo {
  ok: boolean;
  configured: boolean;
  url: string | null;
  siteUrl: string | null;
  counts?: {
    projects: number;
    backendMedia: number;
    mediaJobs: number;
    transformJobs: number;
  };
  error?: string;
}

export interface ConvexProjectMetadata {
  projectId: string;
  name: string;
  thumbnail?: string;
  createdAt: number;
  updatedAt: number;
  duration: number;
}

let cachedEnvUrls: { url: string | null; siteUrl: string | null } | null = null;
let cachedClient: ConvexHttpClient | null = null;
let cachedClientUrl: string | null = null;

function readSiblingSimplecutEnv(): { url: string | null; siteUrl: string | null } {
  if (cachedEnvUrls) return cachedEnvUrls;
  if (isWorkersRuntime()) {
    cachedEnvUrls = { url: null, siteUrl: null };
    return cachedEnvUrls;
  }
  const candidates = [
    join(process.cwd(), "..", "simplecut", ".env.local"),
    ...(typeof import.meta.dir === "string"
      ? [join(import.meta.dir, "..", "simplecut", ".env.local")]
      : []),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const content = readFileSync(path, "utf-8");
      let url: string | null = null;
      let siteUrl: string | null = null;
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eqIdx = line.indexOf("=");
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        const val = line
          .slice(eqIdx + 1)
          .split("#")[0]!
          .trim()
          .replace(/^["']|["']$/g, "");
        if ((key === "CONVEX_URL" || key === "NEXT_PUBLIC_CONVEX_URL") && val) {
          url = val;
        } else if (
          (key === "CONVEX_SITE_URL" || key === "NEXT_PUBLIC_CONVEX_SITE_URL") &&
          val
        ) {
          siteUrl = val;
        }
      }
      if (url || siteUrl) {
        cachedEnvUrls = { url, siteUrl };
        return cachedEnvUrls;
      }
    } catch {
      // Ignore unreadable env files
    }
  }
  cachedEnvUrls = { url: null, siteUrl: null };
  return cachedEnvUrls;
}

export function getConvexUrl(): string | null {
  const fromEnv = getEnvScopedConvexUrl();
  if (fromEnv) return fromEnv;
  if (getBavkEnvironment() === "production") return null;
  return readSiblingSimplecutEnv().url;
}

export function getConvexSiteUrl(): string | null {
  const fromEnv = getEnvScopedConvexSiteUrl();
  if (fromEnv) return fromEnv;
  if (getBavkEnvironment() === "production") return null;
  return readSiblingSimplecutEnv().siteUrl;
}

export function isConvexSyncDisabled(): boolean {
  return (
    process.env.BAVK_DISABLE_CONVEX_SYNC === "1" ||
    process.env.NODE_ENV === "test"
  );
}

// Nested calls and detached workers inherit this request's authenticated client.
export const requestConvexClient = new AsyncLocalStorage<ConvexHttpClient>();
export function getBavkConvexClient(): ConvexHttpClient | null {
  return requestConvexClient.getStore() ?? getTokenlessConvexClient();
}

function getTokenlessConvexClient(): ConvexHttpClient | null {
  const url = getConvexUrl();
  if (!url) return null;
  if (!cachedClient || cachedClientUrl !== url) {
    cachedClient = new ConvexHttpClient(url);
    cachedClientUrl = url;
  }
  return cachedClient;
}

export function getBavkConvexClientForUser(authToken?: string): ConvexHttpClient | null {
  const url = getConvexUrl();
  if (!url) return null;
  if (authToken?.trim()) {
    const client = new ConvexHttpClient(url);
    client.setAuth(authToken.trim());
    return client;
  }
  return getBavkConvexClient();
}

const projectsListRef = makeFunctionReference<"query", Record<string, never>, ConvexProjectMetadata[]>("projects:list");
const projectsGetRef = makeFunctionReference<"query", { projectId: string }, { metadata: ConvexProjectMetadata; data: string } | null>("projects:get");
const projectsSaveRef = makeFunctionReference<"mutation", { metadata: ConvexProjectMetadata; data: string }, null>("projects:save");
const projectsRemoveRef = makeFunctionReference<"mutation", { projectId: string }, null>("projects:remove");

const backendHealthRef = makeFunctionReference<
  "query",
  Record<string, never>,
  { ok: boolean; counts: { users?: number; projects: number; projectData?: number; backendMedia: number; mediaJobs: number; transformJobs: number } }
>("backend:health");
const getProjectOwnerRef = makeFunctionReference<"query", { projectId: string }, string | null>("backend:getProjectOwner");
const upsertMediaRecordRef = makeFunctionReference<"mutation", Record<string, unknown>, string>("backend:upsertMediaRecord");
const getMediaByProjectAndMediaIdRef = makeFunctionReference<"query", { projectId: string; mediaId: string; ownerId?: string }, Record<string, unknown> | null>("backend:getMediaByProjectAndMediaId");
const listMediaRecordsRef = makeFunctionReference<"query", { projectId?: string; ownerId?: string; editWorker?: EditWorkerClaim }, Record<string, unknown>[]>("backend:listMediaRecords");
const upsertMediaJobRef = makeFunctionReference<"mutation", Record<string, unknown>, string>("backend:upsertMediaJob");
const getMediaJobRef = makeFunctionReference<"query", { jobId: string; ownerId?: string }, Record<string, unknown> | null>("backend:getMediaJob");
const findMediaJobByMediaRef = makeFunctionReference<"query", { projectId: string; mediaId: string; ownerId?: string }, Record<string, unknown> | null>("backend:findMediaJobByMedia");
const listProjectMediaJobsRef = makeFunctionReference<"query", { projectId: string; ownerId?: string; editWorker?: EditWorkerClaim }, Record<string, unknown>[]>("backend:listProjectMediaJobs");
const upsertTransformJobRef = makeFunctionReference<"mutation", Record<string, unknown>, string>("backend:upsertTransformJob");
const getTransformJobRef = makeFunctionReference<"query", { jobId: string; ownerId?: string }, Record<string, unknown> | null>("backend:getTransformJob");
const listTransformJobsRef = makeFunctionReference<"query", { projectId?: string; ownerId?: string }, Record<string, unknown>[]>("backend:listTransformJobs");

export interface ConvexUserStyleProfile {
  pacing: string;
  colorAndLook: string;
  captionStyle: string;
  audioAndSfx: string;
  motionAndTransitions: string;
  storyStructure: string;
  recommendedBuiltInSkills: string[];
  signatureRules: string[];
  avoidRules: string[];
}

export interface ConvexUserSkill {
  skillId: string;
  ownerId: string;
  name: string;
  description: string;
  instructions: string;
  triggers: string[];
  styleProfile?: ConvexUserStyleProfile;
  sourceVideos?: Array<{
    storageKey: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds?: number;
    cdnUrl?: string;
    videoSummary?: string;
  }>;
  isActive: boolean;
  updatedAt: number;
}

const listUserSkillsRef = makeFunctionReference<
  "query",
  Record<string, never>,
  ConvexUserSkill[]
>("userSkills:listMine");

const updateStyleLearningJobRef = makeFunctionReference<
  "mutation",
  {
    jobId: string;
    status?: "queued" | "running" | "completed" | "failed";
    stage?: string;
    message?: string;
    progress?: number;
    resultSkillId?: string;
    resultSkillName?: string;
    error?: string;
  },
  { jobId: string }
>("userSkills:updateStyleLearningJob");

const saveGeneratedUserSkillRef = makeFunctionReference<
  "mutation",
  {
    skillId?: string;
    jobId?: string;
    name: string;
    description: string;
    instructions: string;
    triggers: string[];
    styleProfile: ConvexUserStyleProfile;
    sourceVideos: Array<{
      storageKey: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      durationSeconds?: number;
      cdnUrl?: string;
      videoSummary?: string;
    }>;
    userNotes?: string;
    activate?: boolean;
  },
  { skillId: string; ownerId: string }
>("userSkills:saveGeneratedSkill");

export interface EditWorkerClaim { jobId: string; workerKey: string }
export const editWorkerContext = new AsyncLocalStorage<EditWorkerClaim>();

// A worker claim authorizes edit-job calls by itself. Send those calls without the
// launching user's WorkOS token: it is short-lived, and Convex rejects a request
// carrying an expired token before the claim is checked.
function getEditWorkerConvexClient(): { client: ConvexHttpClient | null; editWorker?: EditWorkerClaim } {
  const editWorker = editWorkerContext.getStore();
  return { editWorker, client: editWorker ? getTokenlessConvexClient() : getBavkConvexClient() };
}
const beginWorkflowRef = makeFunctionReference<"mutation", { jobId: string; workerKey: string }, string | null>("editJobs:beginWorkflow");
export async function takeEditWorkflowInput(claim: EditWorkerClaim) {
  const client = getBavkConvexClient();
  if (!client) throw new Error("Convex is not configured.");
  return client.mutation(beginWorkflowRef, { ...claim });
}

const startEditJobRef = makeFunctionReference<
  "mutation",
  {
    workerKey: string;
    jobId?: string;
    workflowInput?: string;
    projectId: string;
    userMessageId: string;
    modelMessageId: string;
    prompt: string;
    model?: string;
    step?: string;
  },
  { created: boolean; dispatch?: boolean; job: PersistedEditJob }
>("editJobs:startEditJob");

const updateEditJobRef = makeFunctionReference<
  "mutation",
  {
    workerKey: string;
    jobId: string;
    status?: "queued" | "running" | "completed" | "failed" | "stopped";
    stage?: string;
    step?: string;
    detail?: string;
    progress?: number;
    thoughts?: string;
    text?: string;
    processingSteps?: number;
    activitySteps?: EditActivityStep[];
    toolCallsJson?: string;
    interactionId?: string;
    usageJson?: string;
    error?: string;
  },
  { jobId: string; stopped: boolean; status?: PersistedEditJob["status"] }
>("editJobs:updateEditJob");

const stopEditJobRef = makeFunctionReference<
  "mutation",
  { jobId: string },
  { jobId: string; status: string }
>("editJobs:stopEditJob");

interface PersistedEditJob {
  updatedAt?: number;
  createdAt?: number;
  activitySteps?: EditActivityStep[];
  error?: string;
  jobId: string;
  ownerId: string;
  projectId: string;
  status: "queued" | "running" | "completed" | "failed" | "stopped";
  stopRequestedByUser?: boolean;
}

const getEditJobByIdRef = makeFunctionReference<"query", { jobId: string }, PersistedEditJob | null>("editJobs:getByJobId");
const projectEditJobsRef = makeFunctionReference<"query", { projectId: string }, PersistedEditJob[]>("editJobs:listForProject");
const latestEditJobRef = makeFunctionReference<"query", Record<string, never>, PersistedEditJob | null>("editJobs:latestForOwner");

export async function convexReadEditJob(token: string | undefined, jobId: string) {
  const client = getBavkConvexClientForUser(token);
  if (!client) throw new Error("Convex is not configured.");
  return client.query(getEditJobByIdRef, { jobId });
}

export function convexLatestEditJob(token: string | undefined) {
  return getBavkConvexClientForUser(token)?.query(latestEditJobRef, {});
}

export function convexListEditJobs(token: string | undefined, projectId: string) {
  return getBavkConvexClientForUser(token)?.query(projectEditJobsRef, { projectId });
}

export async function checkConvexConnection(): Promise<ConvexHealthInfo> {
  const url = getConvexUrl();
  const siteUrl = getConvexSiteUrl();
  const client = getBavkConvexClient();
  if (!client || !url) {
    return {
      ok: false,
      configured: false,
      url: null,
      siteUrl,
      error: "CONVEX_URL / NEXT_PUBLIC_CONVEX_URL is not configured.",
    };
  }
  try {
    const res = await client.query(backendHealthRef, {});
    return {
      ok: Boolean(res?.ok),
      configured: true,
      url,
      siteUrl,
      counts: res?.counts,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      configured: true,
      url,
      siteUrl,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function convexGetProjectOwner(projectId: string): Promise<string | null> {
  const client = getBavkConvexClient();
  if (!client || !projectId) return null;
  return client.query(getProjectOwnerRef, { projectId });
}

export async function convexListProjects(options?: { authToken?: string; ownerId?: string }): Promise<ConvexProjectMetadata[]> {
  const client = getBavkConvexClientForUser(options?.authToken);
  if (!client) throw new Error("Convex is not configured");
  return client.query(projectsListRef, {});
}

export async function convexGetProject(projectId: string, options?: { authToken?: string }) {
  const client = getBavkConvexClientForUser(options?.authToken);
  if (!client) throw new Error("Convex is not configured");
  return await client.query(projectsGetRef, { projectId });
}

export async function convexSaveProject(params: {
  metadata: ConvexProjectMetadata;
  data: string;
  authToken?: string;
}) {
  const client = getBavkConvexClientForUser(params.authToken);
  if (!client) throw new Error("Convex is not configured");
  return await client.mutation(projectsSaveRef, {
    metadata: params.metadata,
    data: params.data,
  });
}

export async function convexRemoveProject(projectId: string, options?: { authToken?: string }) {
  const client = getBavkConvexClientForUser(options?.authToken);
  if (!client) throw new Error("Convex is not configured");
  return await client.mutation(projectsRemoveRef, { projectId });
}

export async function convexGetMediaByProjectAndMediaId(
  projectId: string,
  mediaId: string,
  ownerId?: string
) {
  const client = getBavkConvexClient();
  if (!client) return null;
  return await client.query(getMediaByProjectAndMediaIdRef, {
    projectId,
    mediaId,
    ...(ownerId ? { ownerId } : {}),
  });
}

export async function convexListMediaRecords(projectId?: string, ownerId?: string) {
  const { client, editWorker } = getEditWorkerConvexClient();
  if (!client) return [];
  return await client.query(listMediaRecordsRef, {
    editWorker,
    ...(projectId ? { projectId } : {}),
    ...(ownerId ? { ownerId } : {}),
  });
}

export async function convexGetMediaJob(jobId: string, ownerId?: string) {
  const client = getBavkConvexClient();
  if (!client) return null;
  return await client.query(getMediaJobRef, {
    jobId,
    ...(ownerId ? { ownerId } : {}),
  });
}

export async function convexFindMediaJobByMedia(projectId: string, mediaId: string, ownerId?: string) {
  const client = getBavkConvexClient();
  if (!client) return null;
  return await client.query(findMediaJobByMediaRef, {
    projectId,
    mediaId,
    ...(ownerId ? { ownerId } : {}),
  });
}

export async function convexListProjectMediaJobs(projectId: string, ownerId?: string) {
  const { client, editWorker } = getEditWorkerConvexClient();
  if (!client) return [];
  return await client.query(listProjectMediaJobsRef, {
    editWorker,
    projectId,
    ...(ownerId ? { ownerId } : {}),
  });
}

export async function convexGetTransformJob(jobId: string, ownerId?: string) {
  const client = getBavkConvexClient();
  if (!client) return null;
  return await client.query(getTransformJobRef, {
    jobId,
    ...(ownerId ? { ownerId } : {}),
  });
}

export async function convexListTransformJobs(projectId?: string, ownerId?: string) {
  const client = getBavkConvexClient();
  if (!client) return [];
  return await client.query(listTransformJobsRef, {
    ...(projectId ? { projectId } : {}),
    ...(ownerId ? { ownerId } : {}),
  });
}

export async function syncMediaRecordToConvex(record: {
  id: string;
  ownerId?: string;
  ownerEmail?: string;
  title: string;
  description?: string;
  createdAt: string;
  projectId?: string;
  mediaId?: string;
  mediaType?: string;
  storageProvider?: string;
  storageKey?: string;
  cdnUrl?: string;
  originalUrl?: string;
  proxyUrl?: string;
  proxy720Url?: string;
  audioUrl?: string;
  metadata?: Record<string, unknown>;
  video?: {
    filename: string;
    mimeType: string;
    size: number;
    streamUrl: string;
    downloadUrl: string;
    cdnUrl?: string;
    storageKey?: string;
    storageProvider?: string;
  };
  audio?: {
    filename: string;
    mimeType: string;
    size: number;
    streamUrl: string;
    downloadUrl: string;
    cdnUrl?: string;
    storageKey?: string;
  };
}): Promise<{ ok: boolean; docId?: string; error?: string }> {
  if (isConvexSyncDisabled()) {
    return { ok: false, error: "Convex sync disabled in test mode" };
  }
  const { client, editWorker } = getEditWorkerConvexClient();
  if (!client) {
    return { ok: false, error: "Convex is not configured" };
  }

  const projectId =
    record.projectId ||
    (typeof record.metadata?.projectId === "string"
      ? record.metadata.projectId
      : undefined);
  const mediaId =
    record.mediaId ||
    (typeof record.metadata?.mediaId === "string"
      ? record.metadata.mediaId
      : undefined);
  const mediaType =
    record.mediaType ||
    (record.video && record.audio
      ? "multi"
      : record.video
        ? "video"
        : record.audio
          ? "audio"
          : "unknown");
  const storageProvider = record.storageProvider ?? record.video?.storageProvider;
  const storageKey = record.storageKey ?? record.video?.storageKey ?? record.audio?.storageKey;
  const cdnUrl = record.cdnUrl ?? record.video?.cdnUrl ?? record.audio?.cdnUrl;
  const originalUrl = record.originalUrl ?? cdnUrl;

  const ownerId =
    record.ownerId ||
    (typeof record.metadata?.ownerId === "string"
      ? record.metadata.ownerId
      : undefined);
  const ownerEmail =
    record.ownerEmail ||
    (typeof record.metadata?.ownerEmail === "string"
      ? record.metadata.ownerEmail
      : undefined);

  try {
    const docId = await client.mutation(upsertMediaRecordRef, {
      editWorker,
      recordId: record.id,
      ...(ownerId ? { ownerId } : {}),
      ...(ownerEmail ? { ownerEmail } : {}),
      ...(projectId ? { projectId } : {}),
      ...(mediaId ? { mediaId } : {}),
      title: record.title,
      ...(record.description ? { description: record.description } : {}),
      mediaType,
      ...(record.video?.filename ? { filename: record.video.filename } : {}),
      ...(record.video?.mimeType || record.audio?.mimeType
        ? { mimeType: record.video?.mimeType || record.audio?.mimeType }
        : {}),
      ...(record.video?.size ?? record.audio?.size
        ? { size: record.video?.size ?? record.audio?.size }
        : {}),
      ...(storageProvider ? { storageProvider } : {}),
      ...(storageKey ? { storageKey } : {}),
      ...(cdnUrl ? { cdnUrl } : {}),
      ...(originalUrl ? { originalUrl } : {}),
      ...(record.proxyUrl ? { proxyUrl: record.proxyUrl } : {}),
      ...(record.proxy720Url ? { proxy720Url: record.proxy720Url } : {}),
      ...(record.audioUrl ? { audioUrl: record.audioUrl } : {}),
      ...(record.video?.streamUrl || record.audio?.streamUrl || cdnUrl
        ? { streamUrl: record.video?.streamUrl || record.audio?.streamUrl || cdnUrl }
        : {}),
      ...(record.video?.downloadUrl || record.audio?.downloadUrl || cdnUrl
        ? { downloadUrl: record.video?.downloadUrl || record.audio?.downloadUrl || cdnUrl }
        : {}),
      ...(record.audio?.filename ? { audioFilename: record.audio.filename } : {}),
      ...(record.audio?.streamUrl ? { audioStreamUrl: record.audio.streamUrl } : {}),
      ...(record.metadata ? { metadataJson: JSON.stringify(record.metadata) } : {}),
      createdAt: record.createdAt,
      updatedAt: new Date().toISOString(),
    });
    return { ok: true, docId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn("[convex-sync] media record sync failed:", message);
    return { ok: false, error: message };
  }
}

export async function syncCdnMediaToConvex(params: {
  ownerId?: string;
  ownerEmail?: string;
  projectId: string;
  mediaId: string;
  filename: string;
  mimeType?: string;
  size?: number;
  mediaType?: string;
  storageProvider: string;
  storageKey: string;
  cdnUrl: string;
  originalUrl?: string;
  proxyUrl?: string;
  proxy720Url?: string;
  audioUrl?: string;
  mediaJobId?: string;
}): Promise<{ ok: boolean; docId?: string; error?: string }> {
  const now = new Date().toISOString();
  const safeMediaType =
    params.mediaType ||
    (params.mimeType?.startsWith("audio/")
      ? "audio"
      : params.mimeType?.startsWith("image/")
        ? "image"
        : "video");
  return await syncMediaRecordToConvex({
    id: `med_${params.projectId}_${params.mediaId}`,
    ...(params.ownerId ? { ownerId: params.ownerId } : {}),
    ...(params.ownerEmail ? { ownerEmail: params.ownerEmail } : {}),
    projectId: params.projectId,
    mediaId: params.mediaId,
    mediaType: safeMediaType,
    title: params.filename,
    createdAt: now,
    storageProvider: params.storageProvider,
    storageKey: params.storageKey,
    cdnUrl: params.cdnUrl,
    originalUrl: params.originalUrl ?? params.cdnUrl,
    proxyUrl: params.proxyUrl,
    proxy720Url: params.proxy720Url,
    audioUrl: params.audioUrl,
    metadata: {
      ...(params.ownerId ? { ownerId: params.ownerId } : {}),
      ...(params.ownerEmail ? { ownerEmail: params.ownerEmail } : {}),
      projectId: params.projectId,
      mediaId: params.mediaId,
      storageProvider: params.storageProvider,
      storageKey: params.storageKey,
      cdnUrl: params.cdnUrl,
      ...(params.mediaJobId ? { mediaJobId: params.mediaJobId } : {}),
    },
    ...(safeMediaType === "audio"
      ? {
          audio: {
            filename: params.filename,
            mimeType: params.mimeType || "audio/mpeg",
            size: params.size || 0,
            streamUrl: params.cdnUrl,
            downloadUrl: params.cdnUrl,
            cdnUrl: params.cdnUrl,
            storageKey: params.storageKey,
          },
        }
      : {
          video: {
            filename: params.filename,
            mimeType: params.mimeType || "video/mp4",
            size: params.size || 0,
            streamUrl: params.cdnUrl,
            downloadUrl: params.cdnUrl,
            cdnUrl: params.cdnUrl,
            storageKey: params.storageKey,
            storageProvider: params.storageProvider,
          },
        }),
  });
}

export async function syncMediaJobToConvex(job: {
  jobId: string;
  ownerId?: string;
  projectId: string;
  mediaId: string;
  filename: string;
  storageProvider: string;
  originalKey: string;
  originalUrl: string;
  cdnUrl?: string;
  proxyStatus: string;
  proxyResolution: string;
  proxyKey?: string;
  proxyUrl?: string;
  proxy720Status: string;
  proxy720Key?: string;
  proxy720Url?: string;
  audioStatus: string;
  audioKey?: string;
  audioUrl?: string;
  transcriptionStatus: string;
  transcript?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
}): Promise<void> {
  if (isConvexSyncDisabled()) return;
  const client = getBavkConvexClient();
  if (!client) return;

  try {
    await client.mutation(upsertMediaJobRef, {
      jobId: job.jobId,
      ...(job.ownerId ? { ownerId: job.ownerId } : {}),
      projectId: job.projectId,
      mediaId: job.mediaId,
      filename: job.filename,
      storageProvider: job.storageProvider,
      originalKey: job.originalKey,
      originalUrl: job.originalUrl,
      cdnUrl: job.cdnUrl ?? job.originalUrl,
      proxyStatus: job.proxyStatus,
      proxyResolution: job.proxyResolution,
      ...(job.proxyKey ? { proxyKey: job.proxyKey } : {}),
      ...(job.proxyUrl ? { proxyUrl: job.proxyUrl } : {}),
      proxy720Status: job.proxy720Status,
      ...(job.proxy720Key ? { proxy720Key: job.proxy720Key } : {}),
      ...(job.proxy720Url ? { proxy720Url: job.proxy720Url } : {}),
      audioStatus: job.audioStatus,
      ...(job.audioKey ? { audioKey: job.audioKey } : {}),
      ...(job.audioUrl ? { audioUrl: job.audioUrl } : {}),
      transcriptionStatus: job.transcriptionStatus,
      ...(job.transcript !== undefined
        ? { transcriptJson: JSON.stringify(job.transcript) }
        : {}),
      ...(job.error ? { error: job.error } : {}),
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    });
  } catch (err) {
    console.warn("[convex-sync] media job sync failed:", err);
  }
}

export async function syncTransformJobToConvex(job: {
  jobId: string;
  ownerId?: string;
  projectId?: string;
  mode: string;
  toolName?: string;
  prompt: string;
  status: string;
  result?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
}): Promise<void> {
  if (isConvexSyncDisabled()) return;
  const { client, editWorker } = getEditWorkerConvexClient();
  if (!client) return;

  try {
    await client.mutation(upsertTransformJobRef, {
      editWorker,
      jobId: job.jobId,
      ...(job.ownerId ? { ownerId: job.ownerId } : {}),
      ...(job.projectId ? { projectId: job.projectId } : {}),
      mode: job.mode,
      ...(job.toolName ? { toolName: job.toolName } : {}),
      prompt: job.prompt,
      status: job.status,
      ...(job.result !== undefined
        ? { resultJson: JSON.stringify(job.result) }
        : {}),
      ...(job.error ? { error: job.error } : {}),
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    });
  } catch (err) {
    console.warn("[convex-sync] transform job sync failed:", err);
  }
}

export async function convexGetUserSkill(
  authToken: string,
  skillId: string,
): Promise<ConvexUserSkill | null> {
  if (!authToken.trim()) return null;
  const client = getBavkConvexClientForUser(authToken);
  if (!client) throw new Error("Convex is not configured.");
  const skills = await client.query(listUserSkillsRef, {});
  return skills.find(skill => skill.skillId === skillId) ?? null;
}

export async function convexUpdateStyleLearningJob(
  authToken: string | undefined,
  args: {
    jobId: string;
    status?: "queued" | "running" | "completed" | "failed";
    stage?: string;
    message?: string;
    progress?: number;
    resultSkillId?: string;
    resultSkillName?: string;
    error?: string;
  },
): Promise<void> {
  if (isConvexSyncDisabled() || !authToken?.trim()) return;
  const client = getBavkConvexClientForUser(authToken);
  if (!client) return;

  try {
    await client.mutation(updateStyleLearningJobRef, args);
  } catch (err) {
    console.warn("[convex-sync] userSkills:updateStyleLearningJob failed:", err);
  }
}

export async function convexSaveGeneratedUserSkill(
  authToken: string | undefined,
  args: {
    skillId?: string;
    jobId?: string;
    name: string;
    description: string;
    instructions: string;
    triggers: string[];
    styleProfile: ConvexUserStyleProfile;
    sourceVideos: Array<{
      storageKey: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      durationSeconds?: number;
      cdnUrl?: string;
      videoSummary?: string;
    }>;
    userNotes?: string;
    activate?: boolean;
  },
): Promise<{ skillId: string; ownerId: string } | null> {
  if (isConvexSyncDisabled() || !authToken?.trim()) return null;
  const client = getBavkConvexClientForUser(authToken);
  if (!client) return null;

  try {
    return await client.mutation(saveGeneratedUserSkillRef, args);
  } catch (err) {
    console.warn("[convex-sync] userSkills:saveGeneratedSkill failed:", err);
    return null;
  }
}

export async function convexStartEditJob(
  authToken: string | undefined,
  args: {
    workerKey: string;
    jobId?: string;
    workflowInput?: string;
    projectId: string;
    userMessageId: string;
    modelMessageId: string;
    prompt: string;
    model?: string;
    step?: string;
  },
): Promise<{ created: boolean; dispatch?: boolean; job: PersistedEditJob }> {
  const client = getBavkConvexClientForUser(authToken);
  if (!authToken || !client) throw new Error("Authenticated Convex connection required.");
  return client.mutation(startEditJobRef, args);
}

export async function convexUpdateEditJob(
  args: {
    workerKey: string;
    jobId: string;
    status?: "queued" | "running" | "completed" | "failed" | "stopped";
    stage?: string;
    step?: string;
    detail?: string;
    progress?: number;
    thoughts?: string;
    text?: string;
    processingSteps?: number;
    activitySteps?: EditActivityStep[];
    toolCallsJson?: string;
    interactionId?: string;
    usageJson?: string;
    error?: string;
  },
): Promise<{ jobId: string; stopped: boolean; status?: PersistedEditJob["status"] } | null> {
  const url = getConvexUrl();
  if (!url) throw new Error("Convex is not configured.");
  // A scoped worker claim remains valid after the launching user's JWT expires.
  return new ConvexHttpClient(url).mutation(updateEditJobRef, args);
}

export async function convexStopEditJob(
  authToken: string | undefined,
  jobId: string,
): Promise<boolean> {
  if (!authToken?.trim()) return false;
  const client = getBavkConvexClientForUser(authToken);
  if (!client) return false;
  try {
    await client.mutation(stopEditJobRef, { jobId });
    return true;
  } catch (err) {
    console.warn("[convex-sync] editJobs:stopEditJob failed:", err);
    return false;
  }
}
