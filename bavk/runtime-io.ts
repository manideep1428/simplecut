/**
 * Cross-runtime I/O, filesystem scratchpad, and Cloudflare Workers execution helpers.
 *
 * Keeps Bun local dev fast (using Bun.file / Bun.write when available) while allowing
 * the exact same Hono app and services to bundle and execute inside Cloudflare Workers
 * (`nodejs_compat` VFS `/tmp` + `ctx.waitUntil` + `env` -> `process.env` bridge).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { open, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

type BunGlobalLike = {
  version?: string;
  file?: (path: string) => {
    exists: () => Promise<boolean>;
    size: number;
    type?: string;
    arrayBuffer: () => Promise<ArrayBuffer>;
    stream: () => ReadableStream<Uint8Array>;
    slice: (start?: number, end?: number) => {
      stream: () => ReadableStream<Uint8Array>;
    };
  };
  write?: (path: string, data: unknown) => Promise<number>;
  which?: (bin: string) => string | null;
  YAML?: { parse?: (yaml: string) => unknown };
};

function getBun(): BunGlobalLike | undefined {
  return (globalThis as { Bun?: BunGlobalLike }).Bun;
}

export function isWorkersRuntime(): boolean {
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
    return true;
  }
  return typeof getBun() === "undefined";
}

export function getRuntimeLabel(): string {
  const bun = getBun();
  if (bun?.version) {
    return `Bun ${bun.version}`;
  }
  return "Cloudflare Workers";
}

export function getUptimeSeconds(): number {
  try {
    if (typeof process !== "undefined" && typeof process.uptime === "function") {
      return process.uptime();
    }
  } catch {
    // Workers isolate may throw or omit uptime
  }
  return 0;
}

export function getUploadRoot(): string {
  const configured = process.env.BAVK_UPLOAD_ROOT?.trim();
  if (configured) return configured;
  if (isWorkersRuntime()) {
    return "/tmp/bavk-uploads";
  }
  return join(process.cwd(), "uploads");
}

export function ensureDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

export async function fileExists(filePath: string): Promise<boolean> {
  const bun = getBun();
  if (bun?.file) {
    return bun.file(filePath).exists();
  }
  return existsSync(filePath);
}

export function getFileSize(filePath: string): number {
  const bun = getBun();
  if (bun?.file) {
    return bun.file(filePath).size;
  }
  return statSync(filePath).size;
}

export async function readFileBytes(filePath: string): Promise<Uint8Array> {
  const bun = getBun();
  if (bun?.file) {
    return new Uint8Array(await bun.file(filePath).arrayBuffer());
  }
  const buf = await readFile(filePath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export async function writeFileData(
  filePath: string,
  data: string | Uint8Array | ArrayBuffer | Blob | Response | ReadableStream<Uint8Array>
): Promise<number> {
  ensureDir(dirname(filePath));
  const bun = getBun();
  if (bun?.write) {
    return bun.write(filePath, data);
  }

  let bytes: Uint8Array;
  if (typeof data === "string") {
    bytes = new TextEncoder().encode(data);
  } else if (data instanceof Uint8Array) {
    bytes = data;
  } else if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data);
  } else if (typeof Response !== "undefined" && data instanceof Response) {
    bytes = new Uint8Array(await data.arrayBuffer());
  } else if (typeof Blob !== "undefined" && data instanceof Blob) {
    bytes = new Uint8Array(await data.arrayBuffer());
  } else if (typeof ReadableStream !== "undefined" && data instanceof ReadableStream) {
    bytes = new Uint8Array(await new Response(data).arrayBuffer());
  } else {
    bytes = new Uint8Array(await new Response(data as BodyInit).arrayBuffer());
  }

  await writeFile(filePath, bytes);
  return bytes.byteLength;
}

export async function createFileResponse(
  filePath: string,
  options: {
    mimeType: string;
    status?: number;
    headers?: Record<string, string>;
    start?: number;
    end?: number;
  }
): Promise<Response> {
  const bun = getBun();
  const baseHeaders = {
    "Content-Type": options.mimeType,
    ...(options.headers ?? {}),
  };

  if (bun?.file) {
    const file = bun.file(filePath);
    if (options.start !== undefined && options.end !== undefined) {
      return new Response(file.slice(options.start, options.end + 1).stream(), {
        status: options.status ?? 206,
        headers: baseHeaders,
      });
    }
    return new Response(file.stream(), {
      status: options.status ?? 200,
      headers: baseHeaders,
    });
  }

  if (options.start !== undefined && options.end !== undefined) {
    const length = Math.max(0, options.end - options.start + 1);
    const chunk = Buffer.allocUnsafe(length);
    const handle = await open(filePath, "r");
    try {
      await handle.read(chunk, 0, length, options.start);
    } finally {
      await handle.close();
    }
    return new Response(chunk, {
      status: options.status ?? 206,
      headers: baseHeaders,
    });
  }

  const bytes = await readFileBytes(filePath);
  return new Response(bytes as unknown as BodyInit, {
    status: options.status ?? 200,
    headers: baseHeaders,
  });
}

export function scanFilesByExt(dir: string, exts: readonly string[]): string[] {
  if (!existsSync(dir)) return [];
  const lowerExts = exts.map((ext) => ext.toLowerCase());
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .filter((name) => lowerExts.some((ext) => name.toLowerCase().endsWith(ext)))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

// Bindings belong to their invocation; concurrent requests must keep their own handles.
export const workerMediaBucket = new AsyncLocalStorage<R2Bucket | undefined>();
export function withWorkerBindings<T>(env: Record<string, unknown>, run: () => T): T {
  syncWorkerEnvToProcess(env);
  return workerMediaBucket.run(env.MEDIA_BUCKET as R2Bucket | undefined, run);
}

export function syncWorkerEnvToProcess(env: unknown): void {
  if (!env || typeof env !== "object" || typeof process === "undefined" || !process.env) {
    return;
  }
  for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
    if (typeof value === "string") {
      process.env[key] = value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      process.env[key] = String(value);
    }
  }
}

export function scheduleBackgroundTask(
  contextLike: unknown,
  task: Promise<unknown>
): void {
  const safeTask = Promise.resolve(task).catch((err) => {
    console.error("[BackgroundTask] Unhandled async error:", err);
  });

  try {
    if (contextLike && typeof contextLike === "object") {
      const maybeCtx =
        "waitUntil" in contextLike && typeof (contextLike as { waitUntil?: unknown }).waitUntil === "function"
          ? (contextLike as { waitUntil: (p: Promise<unknown>) => void })
          : "executionCtx" in contextLike
            ? (contextLike as { executionCtx?: { waitUntil?: (p: Promise<unknown>) => void } }).executionCtx
            : undefined;
      if (maybeCtx && typeof maybeCtx.waitUntil === "function") {
        maybeCtx.waitUntil(safeTask);
      }
    }
  } catch {
    // Hono throws `This context has no ExecutionContext` outside Workers; run naturally on Bun/Node.
  }
}

export function parseBunYamlIfAvailable(yaml: string): unknown {
  const parser = getBun()?.YAML?.parse;
  if (typeof parser !== "function") return null;
  try {
    return parser(yaml);
  } catch {
    return null;
  }
}
