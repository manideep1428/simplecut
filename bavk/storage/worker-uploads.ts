import { createHash } from "node:crypto";
import { isWorkersRuntime, workerMediaBucket } from "../runtime-io";
import { BunnyStorageProvider, getStorageProvider } from "./provider";

export interface WorkerStoredObject {
  body: ReadableStream<Uint8Array>;
  size: number;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
  range?: { offset?: number; length?: number };
  arrayBuffer: () => Promise<ArrayBuffer>;
  json: <T>() => Promise<T>;
}

export interface WorkerObjectStore {
  get: (key: string, options?: { range?: Headers | string }) => Promise<WorkerStoredObject | null>;
  head: (key: string) => Promise<{ size?: number; customMetadata?: Record<string, string> } | null>;
  put: (
    key: string,
    value: string | Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>,
    options?: {
      onlyIf?: { etagDoesNotMatch?: string };
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    },
  ) => Promise<unknown | null>;
  delete: (keys: string | string[]) => Promise<void>;
}

function parseContentRangeHeader(
  header: string | null,
  fallbackLength: number,
): { offset: number; length: number; totalSize: number } | undefined {
  if (!header) return undefined;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  if (!match) return undefined;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === "*" ? start + fallbackLength : Number(match[3]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  return {
    offset: start,
    length: end - start + 1,
    totalSize: Number.isFinite(total) ? total : end - start + 1,
  };
}

/** Wraps BunnyStorageProvider so chunked worker uploads & attachments persist across Workers isolates without R2. */
export function createBunnyObjectStore(bunny: BunnyStorageProvider): WorkerObjectStore {
  return {
    async get(key, options) {
      const rangeHeader =
        typeof options?.range === "string"
          ? options.range
          : options?.range?.get("range") ?? undefined;
      const res = await bunny.getObjectResponse(key, rangeHeader);
      if (!res) return null;
      const contentLength = Number(res.headers.get("content-length") || 0);
      const parsedRange =
        res.status === 206
          ? parseContentRangeHeader(res.headers.get("content-range"), contentLength)
          : undefined;
      const size = parsedRange?.totalSize ?? (Number.isFinite(contentLength) ? contentLength : 0);
      return {
        body: res.body ?? new ReadableStream<Uint8Array>({ start(c) { c.close(); } }),
        size,
        httpMetadata: {
          contentType: res.headers.get("content-type") || undefined,
        },
        ...(parsedRange
          ? { range: { offset: parsedRange.offset, length: parsedRange.length } }
          : {}),
        arrayBuffer: () => res.arrayBuffer(),
        json: <T>() => res.json() as Promise<T>,
      };
    },
    async head(key) {
      const meta = await bunny.headObject(key);
      return meta ? { size: meta.size } : null;
    },
    async put(key, value, options) {
      if (options?.onlyIf?.etagDoesNotMatch === "*") {
        const existing = await bunny.headObject(key);
        if (existing) return null;
      }
      const contentType =
        options?.httpMetadata?.contentType ||
        (typeof value === "string" ? "application/json" : "application/octet-stream");
      let bytes: Uint8Array;
      if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof Uint8Array) {
        bytes = value;
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else {
        bytes = new Uint8Array(await new Response(value).arrayBuffer());
      }
      return bunny.putBuffer({ key, data: bytes, contentType });
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      // Clean up in small batches to respect Workers concurrent fetch limits.
      for (let i = 0; i < list.length; i += 4) {
        await Promise.all(list.slice(i, i + 4).map((k) => bunny.deleteObject(k)));
      }
    },
  };
}

/** Returns the active R2 bucket if bound, or Bunny Storage when running on Workers with Bunny configured. */
export function getWorkerObjectStore(): WorkerObjectStore | null {
  const bucket = workerMediaBucket.getStore();
  if (bucket) return bucket as unknown as WorkerObjectStore;
  if (isWorkersRuntime()) {
    const storage = getStorageProvider();
    if (storage instanceof BunnyStorageProvider) {
      return createBunnyObjectStore(storage);
    }
  }
  return null;
}

interface Upload {
  filename: string;
  mimeType: string;
  objectKey: string;
  fileSize: number;
  chunkSize: number;
  projectId?: string;
  mediaId?: string;
  published?: boolean;
}

export function uploadPrefix(kind: "media" | "style", owner: string | undefined, id: string) {
  if (!owner || !id) throw new Error("Upload session not found.");
  const hash = createHash("sha256").update(JSON.stringify([owner, id])).digest("hex");
  return `_uploads/${kind}/${hash}/`;
}

export async function beginUpload(store: WorkerObjectStore, prefix: string, input: Upload) {
  if (!Number.isSafeInteger(input.fileSize) || input.fileSize < 0) throw new Error("Invalid file size.");
  const created = await store.put(prefix + "session", JSON.stringify(input), { onlyIf: { etagDoesNotMatch: "*" } });
  if (!created) throw new Error("Upload ID already in use.");
}

async function readUpload(store: WorkerObjectStore, prefix: string) {
  const obj = await store.get(prefix + "session");
  if (!obj) throw new Error("Upload session not found or expired.");
  return obj.json<Upload>();
}

async function readExistingPartDigest(store: WorkerObjectStore, key: string): Promise<string | undefined> {
  const meta = await store.head(key);
  if (meta?.customMetadata?.digest) return meta.customMetadata.digest;
  const obj = await store.get(key);
  if (!obj) return undefined;
  return createHash("sha256").update(new Uint8Array(await obj.arrayBuffer())).digest("hex");
}

export async function putUploadPart(store: WorkerObjectStore, prefix: string, index: number, bytes: Uint8Array) {
  const upload = await readUpload(store, prefix);
  const count = Math.max(1, Math.ceil(upload.fileSize / upload.chunkSize));
  if (!Number.isSafeInteger(index) || index < 0 || index >= count ||
      bytes.byteLength !== Math.min(upload.chunkSize, upload.fileSize - index * upload.chunkSize)) {
    throw new Error("Upload part index or size differs from the declared file.");
  }
  if (upload.published) throw new Error("Upload session closed.");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const key = prefix + index;
  const put = await store.put(key, bytes, { onlyIf: { etagDoesNotMatch: "*" }, customMetadata: { digest } });
  if (!put && (await readExistingPartDigest(store, key)) !== digest) throw new Error("Conflicting upload part.");
}

export async function publishUpload(store: WorkerObjectStore, prefix: string, totalChunks?: number) {
  const upload = await readUpload(store, prefix);
  const count = Math.max(1, Math.ceil(upload.fileSize / upload.chunkSize));
  if (totalChunks !== undefined && totalChunks !== count) throw new Error("Unexpected number of upload parts.");
  if (upload.published) return upload;

  const storage = getStorageProvider();
  try {
    if (typeof FixedLengthStream === "function") {
      let index = 0;
      const parts = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (index === count) { controller.close(); return; }
          const part = await store.get(prefix + index++);
          if (!part) throw new Error("Upload incomplete. Retry missing parts.");
          controller.enqueue(new Uint8Array(await part.arrayBuffer()));
        },
      });
      // Workers uses this length for the outgoing Content-Length. Only one part needs to fit in memory.
      const pipe = new FixedLengthStream(upload.fileSize);
      const cancel = new AbortController();
      const transfer = parts.pipeTo(pipe.writable, { signal: cancel.signal });
      try {
        await Promise.all([
          transfer,
          storage instanceof BunnyStorageProvider
            ? storage.putStream(upload.objectKey, pipe.readable, upload.fileSize, upload.mimeType)
            : store.put(upload.objectKey, pipe.readable, { httpMetadata: { contentType: upload.mimeType } }),
        ]);
      } catch (err) {
        cancel.abort();
        throw err;
      }
    } else {
      const merged = new Uint8Array(upload.fileSize);
      let offset = 0;
      for (let i = 0; i < count; i++) {
        const part = await store.get(prefix + i);
        if (!part) throw new Error("Upload incomplete. Retry missing parts.");
        const chunk = new Uint8Array(await part.arrayBuffer());
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      await storage.putBuffer({
        key: upload.objectKey,
        data: merged,
        contentType: upload.mimeType,
      });
    }
    await store.put(prefix + "session", JSON.stringify({ ...upload, published: true }));
  } catch (error) {
    // An overlapping completion may already have published and cleaned its parts.
    if (!(await readUpload(store, prefix)).published) throw error;
  }
  for (let i = 0; i < count; i += 1000) {
    await store.delete(Array.from({ length: Math.min(1000, count - i) }, (_, n) => prefix + (i + n)));
  }
  return upload;
}
