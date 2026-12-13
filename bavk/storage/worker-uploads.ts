import { createHash } from "node:crypto";
import { BunnyStorageProvider, getStorageProvider } from "./provider";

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

export async function beginUpload(bucket: R2Bucket, prefix: string, input: Upload) {
  if (!Number.isSafeInteger(input.fileSize) || input.fileSize < 0) throw new Error("Invalid file size.");
  const created = await bucket.put(prefix + "session", JSON.stringify(input), { onlyIf: { etagDoesNotMatch: "*" } });
  if (!created) throw new Error("Upload ID already in use.");
}

async function readUpload(bucket: R2Bucket, prefix: string) {
  const obj = await bucket.get(prefix + "session");
  if (!obj) throw new Error("Upload session not found or expired.");
  return obj.json<Upload>();
}

export async function putUploadPart(bucket: R2Bucket, prefix: string, index: number, bytes: Uint8Array) {
  const upload = await readUpload(bucket, prefix);
  const count = Math.max(1, Math.ceil(upload.fileSize / upload.chunkSize));
  if (!Number.isSafeInteger(index) || index < 0 || index >= count ||
      bytes.byteLength !== Math.min(upload.chunkSize, upload.fileSize - index * upload.chunkSize)) {
    throw new Error("Upload part index or size differs from the declared file.");
  }
  if (upload.published) throw new Error("Upload session closed.");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const key = prefix + index;
  const put = await bucket.put(key, bytes, { onlyIf: { etagDoesNotMatch: "*" }, customMetadata: { digest } });
  if (!put && (await bucket.head(key))?.customMetadata?.digest !== digest) throw new Error("Conflicting upload part.");
}

export async function publishUpload(bucket: R2Bucket, prefix: string, totalChunks?: number) {
  const upload = await readUpload(bucket, prefix);
  const count = Math.max(1, Math.ceil(upload.fileSize / upload.chunkSize));
  if (totalChunks !== undefined && totalChunks !== count) throw new Error("Unexpected number of upload parts.");
  if (upload.published) return upload;

  let index = 0;
  const parts = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index === count) { controller.close(); return; }
      const part = await bucket.get(prefix + index++);
      if (!part) throw new Error("Upload incomplete. Retry missing parts.");
      controller.enqueue(new Uint8Array(await part.arrayBuffer()));
    },
  });
  // Workers uses this length for the outgoing Content-Length. Only one part needs to fit in memory.
  const pipe = new FixedLengthStream(upload.fileSize);
  const cancel = new AbortController();
  const transfer = parts.pipeTo(pipe.writable, { signal: cancel.signal });
  const storage = getStorageProvider();
  try {
    await Promise.all([transfer, storage instanceof BunnyStorageProvider
      ? storage.putStream(upload.objectKey, pipe.readable, upload.fileSize, upload.mimeType)
      : bucket.put(upload.objectKey, pipe.readable, { httpMetadata: { contentType: upload.mimeType } })]);
    await bucket.put(prefix + "session", JSON.stringify({ ...upload, published: true }));
  } catch (error) {
    cancel.abort();
    // An overlapping completion may already have published and cleaned its parts.
    if (!(await readUpload(bucket, prefix)).published) throw error;
  }
  for (let i = 0; i < count; i += 1000) {
    await bucket.delete(Array.from({ length: Math.min(1000, count - i) }, (_, n) => prefix + (i + n)));
  }
  return upload;
}
