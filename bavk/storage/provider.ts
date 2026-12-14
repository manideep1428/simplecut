/**
 * Swappable Cloud Storage Provider interface + Bunny Storage / CDN & Local implementations.
 *
 * User-scoped & project-scoped storage layout:
 *   users/{userId}/projects/{projectId}/media/{mediaId}/original/{filename}
 *   users/{userId}/projects/{projectId}/media/{mediaId}/proxy_360p.mp4
 *   users/{userId}/projects/{projectId}/media/{mediaId}/proxy_480p.mp4
 *   users/{userId}/projects/{projectId}/media/{mediaId}/proxy_720p.mp4
 *   users/{userId}/projects/{projectId}/media/{mediaId}/audio_16k.mp3
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, normalize } from "node:path";
import { getUploadRoot, readFileBytes, writeFileData, workerMediaBucket } from "../runtime-io";

export type UploadStrategy =
  | {
      kind: "presigned-put";
      uploadUrl: string;
      method: "PUT";
      headers: Record<string, string>;
      objectKey: string;
      cdnUrl: string;
    }
  | {
      kind: "bunny-tus";
      tusEndpoint: string;
      libraryId: string;
      videoId: string;
      authorizationSignature: string;
      authorizationExpire: number;
      objectKey: string;
      cdnUrl: string;
    }
  | {
      kind: "chunked-server";
      uploadId: string;
      chunkUrl: string;
      completeUrl: string;
      chunkSizeBytes: number;
      objectKey: string;
      cdnUrl: string;
    };

export interface CreateUploadSessionParams {
  userId?: string;
  projectId: string;
  mediaId: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  baseServerUrl?: string;
}

export interface StorageObjectMetadata {
  key: string;
  size: number;
  cdnUrl: string;
}

export interface StorageProvider {
  readonly name: "bunny" | "local";
  createDirectUploadSession(
    params: CreateUploadSessionParams
  ): Promise<UploadStrategy>;
  putObject(params: {
    key: string;
    filePath: string;
    contentType: string;
  }): Promise<StorageObjectMetadata>;
  putBuffer(params: {
    key: string;
    data: Uint8Array;
    contentType: string;
  }): Promise<StorageObjectMetadata>;
  getObjectToFile(params: { key: string; destPath: string }): Promise<string>;
  objectExists(key: string): Promise<boolean>;
  getCdnUrl(key: string): string;
  deleteObject(key: string): Promise<void>;
  deleteProjectDerivedFiles(
    projectId: string,
    userId?: string
  ): Promise<{
    deletedKeys: string[];
    originalRetentionDays: number;
  }>;
  deleteProjectAllFiles(
    projectId: string,
    userId?: string
  ): Promise<{
    deletedKeys: string[];
  }>;
  purgeAllObjects(prefix?: string): Promise<{
    deletedCount: number;
    deletedKeys: string[];
  }>;
}

export function sanitizeStorageSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function buildMediaStorageKeys({
  userId,
  projectId,
  mediaId,
  filename,
}: {
  userId?: string;
  projectId: string;
  mediaId: string;
  filename: string;
}) {
  const safeUser = userId?.trim() ? sanitizeStorageSegment(userId.trim()) : "";
  const safeProject = sanitizeStorageSegment(projectId);
  const safeMedia = sanitizeStorageSegment(mediaId);
  const safeFile = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const projectPrefix = safeUser
    ? `users/${safeUser}/projects/${safeProject}`
    : `projects/${safeProject}`;
  const basePrefix = `${projectPrefix}/media/${safeMedia}`;
  return {
    userId: safeUser || undefined,
    projectPrefix,
    basePrefix,
    originalKey: `${basePrefix}/original/${safeFile}`,
    proxy360Key: `${basePrefix}/proxy_360p.mp4`,
    proxy480Key: `${basePrefix}/proxy_480p.mp4`,
    proxy720Key: `${basePrefix}/proxy_720p.mp4`,
    audioKey: `${basePrefix}/audio_16k.mp3`,
    retentionMetaKey: `${basePrefix}/retention.json`,
  };
}

// ============================================================================
// AWS SigV4 Presigner (used for Bunny Storage S3-compatible direct browser PUT)
// ============================================================================

function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function createPresignedS3PutUrl({
  endpoint,
  bucket,
  key,
  accessKeyId,
  secretAccessKey,
  region,
  expiresSeconds = 3600,
}: {
  endpoint: string;
  bucket: string;
  key: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  expiresSeconds?: number;
}): string {
  const cleanEndpoint = endpoint.replace(/\/+$/, "");
  const url = new URL(`${cleanEndpoint}/${bucket}/${key}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

  url.searchParams.set("X-Amz-Algorithm", "AWS4-HMAC-SHA256");
  url.searchParams.set("X-Amz-Credential", `${accessKeyId}/${credentialScope}`);
  url.searchParams.set("X-Amz-Date", amzDate);
  url.searchParams.set("X-Amz-Expires", String(expiresSeconds));
  url.searchParams.set("X-Amz-SignedHeaders", "host");

  const canonicalQuery = Array.from(url.searchParams.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

  const canonicalRequest = [
    "PUT",
    url.pathname,
    canonicalQuery,
    `host:${url.host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  url.searchParams.set("X-Amz-Signature", signature);
  return url.toString();
}

// ============================================================================
// Bunny Storage + CDN Provider
// ============================================================================

export interface BunnyStorageConfig {
  storageZone: string;
  accessKey: string;
  cdnUrl: string;
  region?: string;
  s3Endpoint?: string;
  s3AccessKeyId?: string;
  s3SecretAccessKey?: string;
  streamLibraryId?: string;
  streamApiKey?: string;
  originalRetentionDays?: number;
}

export class BunnyStorageProvider implements StorageProvider {
  readonly name = "bunny" as const;
  private readonly storageBaseUrl: string;
  private readonly cdnBaseUrl: string;
  private readonly region: string;
  private readonly originalRetentionDays: number;

  constructor(private readonly config: BunnyStorageConfig) {
    this.region = (config.region || "de").toLowerCase();
    const host =
      this.region === "de" || this.region === "fsn"
        ? "storage.bunnycdn.com"
        : `${this.region}.storage.bunnycdn.com`;
    this.storageBaseUrl = `https://${host}/${config.storageZone}`;
    this.cdnBaseUrl = config.cdnUrl.replace(/\/+$/, "");
    this.originalRetentionDays = config.originalRetentionDays ?? 30;
  }

  async createDirectUploadSession(
    params: CreateUploadSessionParams
  ): Promise<UploadStrategy> {
    const keys = buildMediaStorageKeys({
      userId: params.userId,
      projectId: params.projectId,
      mediaId: params.mediaId,
      filename: params.filename,
    });

    // Write original retention policy sidecar
    await this.putBuffer({
      key: keys.retentionMetaKey,
      data: Buffer.from(
        JSON.stringify({
          ...(params.userId ? { userId: params.userId } : {}),
          projectId: params.projectId,
          mediaId: params.mediaId,
          originalKey: keys.originalKey,
          retentionDays: this.originalRetentionDays,
          expiresAt: new Date(
            Date.now() + this.originalRetentionDays * 86_400_000
          ).toISOString(),
        })
      ),
      contentType: "application/json",
    }).catch(() => {});

    // Option 1: Bunny Stream TUS resumable direct browser upload
    if (this.config.streamLibraryId && this.config.streamApiKey) {
      const createRes = await fetch(
        `https://video.bunnycdn.com/library/${this.config.streamLibraryId}/videos`,
        {
          method: "POST",
          headers: {
            AccessKey: this.config.streamApiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ title: params.filename }),
        }
      );
      if (createRes.ok) {
        const created = (await createRes.json()) as { guid?: string };
        if (created.guid) {
          const expiration = Math.floor(Date.now() / 1000) + 3600;
          const signature = createHash("sha256")
            .update(
              `${this.config.streamLibraryId}${this.config.streamApiKey}${expiration}${created.guid}`
            )
            .digest("hex");
          return {
            kind: "bunny-tus",
            tusEndpoint: "https://video.bunnycdn.com/tusupload",
            libraryId: this.config.streamLibraryId,
            videoId: created.guid,
            authorizationSignature: signature,
            authorizationExpire: expiration,
            objectKey: keys.originalKey,
            cdnUrl: this.getCdnUrl(keys.originalKey),
          };
        }
      }
    }

    // Option 2: Bunny Storage S3-compatible AWS SigV4 pre-signed PUT URL
    if (this.config.s3AccessKeyId && this.config.s3SecretAccessKey) {
      const s3Endpoint =
        this.config.s3Endpoint ||
        `https://${this.region}-s3.storage.bunnycdn.com`;
      const uploadUrl = createPresignedS3PutUrl({
        endpoint: s3Endpoint,
        bucket: this.config.storageZone,
        key: keys.originalKey,
        accessKeyId: this.config.s3AccessKeyId,
        secretAccessKey: this.config.s3SecretAccessKey,
        region: this.region,
      });
      return {
        kind: "presigned-put",
        uploadUrl,
        method: "PUT",
        headers: {
          "Content-Type": params.mimeType || "application/octet-stream",
        },
        objectKey: keys.originalKey,
        cdnUrl: this.getCdnUrl(keys.originalKey),
      };
    }

    // Option 3: Chunked resumable upload relayed via bavk keeping Bunny AccessKey server-only
    const uploadId = `up_${randomUUID().slice(0, 12)}`;
    const base = (params.baseServerUrl || "").replace(/\/+$/, "");
    return {
      kind: "chunked-server",
      uploadId,
      chunkUrl: `${base}/api/media/upload-chunk`,
      completeUrl: `${base}/api/media/upload-complete`,
      chunkSizeBytes: 5 * 1024 * 1024,
      objectKey: keys.originalKey,
      cdnUrl: this.getCdnUrl(keys.originalKey),
    };
  }

  async putObject({
    key,
    filePath,
    contentType,
  }: {
    key: string;
    filePath: string;
    contentType: string;
  }): Promise<StorageObjectMetadata> {
    const data = await readFileBytes(filePath);
    return this.putBuffer({
      key,
      data,
      contentType,
    });
  }

  async putBuffer({
    key,
    data,
    contentType,
  }: {
    key: string;
    data: Uint8Array;
    contentType: string;
  }): Promise<StorageObjectMetadata> {
    return this.upload(key, data as BodyInit, data.byteLength, contentType);
  }

  async putStream(key: string, stream: ReadableStream<Uint8Array>, size: number, contentType: string) {
    return this.upload(key, stream, size, contentType);
  }

  private async upload(key: string, body: BodyInit, size: number, contentType: string) {
    const cleanKey = key.replace(/^\/+/, "");
    const res = await fetch(`${this.storageBaseUrl}/${cleanKey}`, {
      method: "PUT",
      headers: {
        AccessKey: this.config.accessKey,
        "Content-Type": contentType || "application/octet-stream",
      },
      body,
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => "");
      throw new Error(
        `Bunny Storage PUT failed (${res.status}) for ${cleanKey}: ${msg.slice(0, 200)}`
      );
    }
    return {
      key: cleanKey,
      size,
      cdnUrl: this.getCdnUrl(cleanKey),
    };
  }

  async getObjectResponse(key: string, range?: string): Promise<Response | null> {
    const cleanKey = key.replace(/^\/+/, "");
    const res = await fetch(`${this.storageBaseUrl}/${cleanKey}`, {
      headers: {
        AccessKey: this.config.accessKey,
        ...(range ? { Range: range } : {}),
      },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(
        `Bunny Storage GET failed (${res.status}) for ${cleanKey}`
      );
    }
    return res;
  }

  async headObject(key: string): Promise<{ size: number; contentType?: string } | null> {
    const cleanKey = key.replace(/^\/+/, "");
    // Bunny Edge Storage rejects HTTP HEAD with 401; a 1-byte Range GET returns 206 + Content-Range (or 200 for empty files, 404 when absent).
    const res = await fetch(`${this.storageBaseUrl}/${cleanKey}`, {
      headers: {
        AccessKey: this.config.accessKey,
        Range: "bytes=0-0",
      },
    });
    await res.body?.cancel().catch(() => {});
    if (res.status === 404) return null;
    if (res.status === 416) {
      const rangeHeader = res.headers.get("content-range") || "";
      const totalMatch = /\/(\d+)$/.exec(rangeHeader.trim());
      const size = totalMatch ? Number(totalMatch[1]) : 0;
      return {
        size: Number.isFinite(size) ? size : 0,
        contentType: res.headers.get("content-type") || undefined,
      };
    }
    if (!res.ok) {
      throw new Error(`Bunny Storage stat failed (${res.status}) for ${cleanKey}`);
    }
    let size = Number(res.headers.get("content-length") || 0);
    if (res.status === 206) {
      const totalMatch = /\/(\d+)$/.exec((res.headers.get("content-range") || "").trim());
      if (totalMatch) {
        size = Number(totalMatch[1]);
      }
    }
    return {
      size: Number.isFinite(size) ? size : 0,
      contentType: res.headers.get("content-type") || undefined,
    };
  }

  async getObjectToFile({
    key,
    destPath,
  }: {
    key: string;
    destPath: string;
  }): Promise<string> {
    const res = await this.getObjectResponse(key);
    if (!res) {
      throw new Error(`Bunny Storage object not found: ${key.replace(/^\/+/, "")}`);
    }
    mkdirSync(dirname(destPath), { recursive: true });
    await writeFileData(destPath, await res.arrayBuffer());
    return destPath;
  }

  async objectExists(key: string): Promise<boolean> {
    return Boolean(await this.headObject(key).catch(() => null));
  }

  getCdnUrl(key: string): string {
    return `${this.cdnBaseUrl}/${key.replace(/^\/+/, "")}`;
  }

  async deleteObject(key: string): Promise<void> {
    const cleanKey = key.replace(/^\/+/, "");
    await fetch(`${this.storageBaseUrl}/${cleanKey}`, {
      method: "DELETE",
      headers: { AccessKey: this.config.accessKey },
    }).catch(() => {});
  }

  private async listDirectoryEntries(prefix: string): Promise<
    Array<{ ObjectName?: string; IsDirectory?: boolean }>
  > {
    const normalized = prefix.replace(/^\/+/, "").replace(/\/+$/, "");
    const url = normalized
      ? `${this.storageBaseUrl}/${normalized}/`
      : `${this.storageBaseUrl}/`;
    const res = await fetch(url, {
      headers: {
        AccessKey: this.config.accessKey,
        Accept: "application/json",
      },
    }).catch(() => null);
    if (!res || !res.ok) return [];
    const entries = (await res.json().catch(() => [])) as Array<{
      ObjectName?: string;
      IsDirectory?: boolean;
    }>;
    return Array.isArray(entries) ? entries : [];
  }

  private async collectAllKeysRecursively(prefix = ""): Promise<string[]> {
    const cleanPrefix = prefix.replace(/^\/+/, "").replace(/\/+$/, "");
    const entries = await this.listDirectoryEntries(cleanPrefix);
    const keys: string[] = [];
    for (const entry of entries) {
      if (!entry.ObjectName) continue;
      const entryKey = cleanPrefix
        ? `${cleanPrefix}/${entry.ObjectName}`
        : entry.ObjectName;
      if (entry.IsDirectory) {
        const nested = await this.collectAllKeysRecursively(entryKey);
        keys.push(...nested);
      } else {
        keys.push(entryKey);
      }
    }
    return keys;
  }

  async deleteProjectDerivedFiles(
    projectId: string,
    userId?: string
  ): Promise<{
    deletedKeys: string[];
    originalRetentionDays: number;
  }> {
    const safeProject = sanitizeStorageSegment(projectId);
    const prefixes = userId?.trim()
      ? [
          `users/${sanitizeStorageSegment(userId.trim())}/projects/${safeProject}/media`,
          `projects/${safeProject}/media`,
        ]
      : [`projects/${safeProject}/media`];
    const deletedKeys: string[] = [];

    for (const mediaPrefix of prefixes) {
      const mediaFolders = await this.listDirectoryEntries(mediaPrefix);
      for (const folder of mediaFolders) {
        if (!folder.ObjectName || !folder.IsDirectory) continue;
        const folderPath = `${mediaPrefix}/${folder.ObjectName}`;
        const files = await this.listDirectoryEntries(folderPath);
        for (const f of files) {
          if (!f.ObjectName || f.IsDirectory) continue;
          if (
            f.ObjectName.startsWith("proxy_") ||
            f.ObjectName.startsWith("audio_")
          ) {
            const key = `${folderPath}/${f.ObjectName}`;
            await this.deleteObject(key);
            deletedKeys.push(key);
          }
        }
      }
    }

    return {
      deletedKeys,
      originalRetentionDays: this.originalRetentionDays,
    };
  }

  async deleteProjectAllFiles(
    projectId: string,
    userId?: string
  ): Promise<{ deletedKeys: string[] }> {
    const safeProject = sanitizeStorageSegment(projectId);
    const prefixes = userId?.trim()
      ? [
          `users/${sanitizeStorageSegment(userId.trim())}/projects/${safeProject}`,
          `projects/${safeProject}`,
        ]
      : [`projects/${safeProject}`];
    const deletedKeys: string[] = [];

    for (const prefix of prefixes) {
      const keys = await this.collectAllKeysRecursively(prefix);
      for (const key of keys) {
        await this.deleteObject(key);
        deletedKeys.push(key);
      }
      await fetch(`${this.storageBaseUrl}/${prefix}/`, {
        method: "DELETE",
        headers: { AccessKey: this.config.accessKey },
      }).catch(() => {});
    }

    return { deletedKeys };
  }

  async purgeAllObjects(prefix = ""): Promise<{
    deletedCount: number;
    deletedKeys: string[];
  }> {
    const cleanPrefix = prefix.replace(/^\/+/, "").replace(/\/+$/, "");
    const keys = await this.collectAllKeysRecursively(cleanPrefix);
    for (const key of keys) {
      await this.deleteObject(key);
    }
    const topEntries = await this.listDirectoryEntries(cleanPrefix);
    for (const entry of topEntries) {
      if (!entry.ObjectName || !entry.IsDirectory) continue;
      const dirPath = cleanPrefix
        ? `${cleanPrefix}/${entry.ObjectName}/`
        : `${entry.ObjectName}/`;
      await fetch(`${this.storageBaseUrl}/${dirPath}`, {
        method: "DELETE",
        headers: { AccessKey: this.config.accessKey },
      }).catch(() => {});
    }
    return { deletedCount: keys.length, deletedKeys: keys };
  }
}

// ============================================================================
// Local Disk Fallback Provider (implements identical StorageProvider contract)
// ============================================================================

export class LocalStorageProvider implements StorageProvider {
  readonly name = "local" as const;
  private readonly rootDir: string;
  private readonly originalRetentionDays: number;

  constructor(rootDir = getUploadRoot()) {
    this.rootDir = rootDir;
    this.originalRetentionDays = Number(
      process.env.BUNNY_ORIGINAL_RETENTION_DAYS || 30
    );
    mkdirSync(this.rootDir, { recursive: true });
  }

  private resolveSafePath(key: string): string {
    const clean = normalize(key.replace(/^\/+/, "")).replace(/^(\.\.[/\\])+/, "");
    return join(this.rootDir, clean);
  }

  async createDirectUploadSession(
    params: CreateUploadSessionParams
  ): Promise<UploadStrategy> {
    const keys = buildMediaStorageKeys({
      userId: params.userId,
      projectId: params.projectId,
      mediaId: params.mediaId,
      filename: params.filename,
    });
    await this.putBuffer({
      key: keys.retentionMetaKey,
      contentType: "application/json",
      data: new TextEncoder().encode(JSON.stringify({
        ...(params.userId ? { userId: params.userId } : {}),
        projectId: params.projectId,
        mediaId: params.mediaId,
        originalKey: keys.originalKey,
        retentionDays: this.originalRetentionDays,
        expiresAt: new Date(
          Date.now() + this.originalRetentionDays * 86_400_000
        ).toISOString(),
      })),
    });

    const uploadId = `up_${randomUUID().slice(0, 12)}`;
    const base = (params.baseServerUrl || "").replace(/\/+$/, "");
    return {
      kind: "chunked-server",
      uploadId,
      chunkUrl: `${base}/api/media/upload-chunk`,
      completeUrl: `${base}/api/media/upload-complete`,
      chunkSizeBytes: 5 * 1024 * 1024,
      objectKey: keys.originalKey,
      cdnUrl: this.getCdnUrl(keys.originalKey),
    };
  }

  async putObject({
    key,
    filePath,
    contentType,
  }: {
    key: string;
    filePath: string;
    contentType: string;
  }): Promise<StorageObjectMetadata> {
    return this.putBuffer({ key, data: await readFileBytes(filePath), contentType });
  }

  async putBuffer({
    key,
    data,
    contentType,
  }: {
    key: string;
    data: Uint8Array;
    contentType: string;
  }): Promise<StorageObjectMetadata> {
    const bucket = workerMediaBucket.getStore();
    if (bucket) {
      await bucket.put(key, data, { httpMetadata: { contentType } });
      return { key, size: data.byteLength, cdnUrl: this.getCdnUrl(key) };
    }
    const dest = this.resolveSafePath(key);
    mkdirSync(dirname(dest), { recursive: true });
    await writeFileData(dest, data);
    return {
      key: key.replace(/^\/+/, ""),
      size: data.byteLength,
      cdnUrl: this.getCdnUrl(key),
    };
  }

  async getObjectToFile({
    key,
    destPath,
  }: {
    key: string;
    destPath: string;
  }): Promise<string> {
    const bucket = workerMediaBucket.getStore();
    if (bucket) {
      const object = await bucket.get(key);
      if (!object) throw new Error("Media object not found.");
      await writeFileData(destPath, await object.arrayBuffer());
      return destPath;
    }
    const src = this.resolveSafePath(key);
    if (!existsSync(src)) {
      throw new Error(`Local storage object not found: ${key}`);
    }
    if (src === destPath) return destPath;
    mkdirSync(dirname(destPath), { recursive: true });
    await writeFileData(destPath, await readFileBytes(src));
    return destPath;
  }

  async objectExists(key: string): Promise<boolean> {
    const bucket = workerMediaBucket.getStore();
    if (bucket) return Boolean(await bucket.head(key));
    return existsSync(this.resolveSafePath(key));
  }

  getLocalFilePath(key: string): string {
    return this.resolveSafePath(key);
  }

  getCdnUrl(key: string): string {
    return `/api/media/cdn/${key.replace(/^\/+/, "")}`;
  }

  async deleteObject(key: string): Promise<void> {
    const bucket = workerMediaBucket.getStore();
    if (bucket) return bucket.delete(key);
    const target = this.resolveSafePath(key);
    if (existsSync(target)) {
      rmSync(target, { force: true });
    }
  }

  private async deleteBucketFiles(bucket: R2Bucket, prefix: string, derivedOnly = false) {
    const deleted: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix, cursor });
      const keys = page.objects.map(object => object.key)
        .filter(key => !derivedOnly || /\/(proxy_|audio_)[^/]+$/.test(key));
      if (keys.length) await bucket.delete(keys);
      deleted.push(...keys);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return deleted;
  }

  private collectLocalFilesRecursively(dir: string, relBase = ""): string[] {
    if (!existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of readdirSync(dir)) {
      const fullPath = join(dir, entry);
      const relKey = relBase ? `${relBase}/${entry}` : entry;
      if (statSync(fullPath).isDirectory()) {
        results.push(...this.collectLocalFilesRecursively(fullPath, relKey));
      } else {
        results.push(relKey);
      }
    }
    return results;
  }

  async deleteProjectDerivedFiles(
    projectId: string,
    userId?: string
  ): Promise<{
    deletedKeys: string[];
    originalRetentionDays: number;
  }> {
    const safeProject = sanitizeStorageSegment(projectId);
    const prefixes = userId?.trim()
      ? [
          `users/${sanitizeStorageSegment(userId.trim())}/projects/${safeProject}/media`,
          `projects/${safeProject}/media`,
        ]
      : [`projects/${safeProject}/media`];
    const deletedKeys: string[] = [];

    for (const mediaPrefix of prefixes) {
      const bucket = workerMediaBucket.getStore();
      if (bucket) {
        deletedKeys.push(...await this.deleteBucketFiles(bucket, mediaPrefix + "/", true));
        continue;
      }
      const mediaDir = this.resolveSafePath(mediaPrefix);
      if (!existsSync(mediaDir)) continue;
      for (const mediaFolder of readdirSync(mediaDir)) {
        const folderPath = join(mediaDir, mediaFolder);
        if (!statSync(folderPath).isDirectory()) continue;
        for (const entry of readdirSync(folderPath)) {
          if (entry.startsWith("proxy_") || entry.startsWith("audio_")) {
            const fullPath = join(folderPath, entry);
            rmSync(fullPath, { force: true });
            deletedKeys.push(`${mediaPrefix}/${mediaFolder}/${entry}`);
          }
        }
      }
    }

    return {
      deletedKeys,
      originalRetentionDays: this.originalRetentionDays,
    };
  }

  async deleteProjectAllFiles(
    projectId: string,
    userId?: string
  ): Promise<{ deletedKeys: string[] }> {
    const safeProject = sanitizeStorageSegment(projectId);
    const prefixes = userId?.trim()
      ? [
          `users/${sanitizeStorageSegment(userId.trim())}/projects/${safeProject}`,
          `projects/${safeProject}`,
        ]
      : [`projects/${safeProject}`];
    const deletedKeys: string[] = [];

    for (const prefix of prefixes) {
      const bucket = workerMediaBucket.getStore();
      if (bucket) {
        deletedKeys.push(...await this.deleteBucketFiles(bucket, prefix + "/"));
        continue;
      }
      const dir = this.resolveSafePath(prefix);
      if (!existsSync(dir)) continue;
      deletedKeys.push(...this.collectLocalFilesRecursively(dir, prefix));
      rmSync(dir, { recursive: true, force: true });
    }

    return { deletedKeys };
  }

  async purgeAllObjects(prefix = ""): Promise<{
    deletedCount: number;
    deletedKeys: string[];
  }> {
    const cleanPrefix = prefix.replace(/^\/+/, "").replace(/\/+$/, "");
    const bucket = workerMediaBucket.getStore();
    if (bucket) {
      const deletedKeys = await this.deleteBucketFiles(bucket, cleanPrefix ? cleanPrefix + "/" : "");
      return { deletedCount: deletedKeys.length, deletedKeys };
    }
    const targetDir = cleanPrefix ? this.resolveSafePath(cleanPrefix) : this.rootDir;
    const deletedKeys = this.collectLocalFilesRecursively(targetDir, cleanPrefix);
    if (cleanPrefix) {
      rmSync(targetDir, { recursive: true, force: true });
    } else if (existsSync(this.rootDir)) {
      for (const entry of readdirSync(this.rootDir)) {
        rmSync(join(this.rootDir, entry), { recursive: true, force: true });
      }
    }
    return { deletedCount: deletedKeys.length, deletedKeys };
  }
}

let cachedProvider: StorageProvider | null = null;
let cachedEnvSignature = "";

const PLACEHOLDER_BUNNY_VALUES = new Set([
  "your-storage-zone-name",
  "your-storage-zone-rw-password",
  "https://your-pull-zone.b-cdn.net",
  "your-bunny-s3-key",
  "your-bunny-s3-secret",
  "your-stream-api-key",
]);

function readConfiguredEnv(name: string): string {
  const val = (process.env[name] || "").trim();
  if (!val || PLACEHOLDER_BUNNY_VALUES.has(val)) return "";
  return val;
}

export function getStorageProvider(): StorageProvider {
  const zone = readConfiguredEnv("BUNNY_STORAGE_ZONE");
  const accessKey = readConfiguredEnv("BUNNY_STORAGE_ACCESS_KEY");
  const rawCdnUrl = readConfiguredEnv("BUNNY_CDN_URL");
  const cdnUrl =
    rawCdnUrl && !/^https?:\/\//i.test(rawCdnUrl)
      ? `https://${rawCdnUrl}`
      : rawCdnUrl;
  const region = (process.env.BUNNY_STORAGE_REGION || "de").trim() || "de";
  const s3Key = readConfiguredEnv("BUNNY_S3_ACCESS_KEY_ID");
  const s3Secret = readConfiguredEnv("BUNNY_S3_SECRET_ACCESS_KEY");
  const sig = `${zone}|${accessKey}|${cdnUrl}|${region}|${s3Key}`;

  if (cachedProvider && cachedEnvSignature === sig) {
    return cachedProvider;
  }
  cachedEnvSignature = sig;

  if (zone && accessKey && cdnUrl) {
    cachedProvider = new BunnyStorageProvider({
      storageZone: zone,
      accessKey,
      cdnUrl,
      region,
      s3Endpoint: process.env.BUNNY_S3_ENDPOINT?.trim() || undefined,
      s3AccessKeyId: s3Key || undefined,
      s3SecretAccessKey: s3Secret || undefined,
      streamLibraryId: readConfiguredEnv("BUNNY_STREAM_LIBRARY_ID") || undefined,
      streamApiKey: readConfiguredEnv("BUNNY_STREAM_API_KEY") || undefined,
      originalRetentionDays: Number(
        process.env.BUNNY_ORIGINAL_RETENTION_DAYS || 30
      ),
    });
  } else {
    cachedProvider = new LocalStorageProvider();
  }

  return cachedProvider;
}
