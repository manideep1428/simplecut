/**
 * Silent E2B Cloud Sandbox execution runtime (`e2b` SDK).
 *
 * Design principles:
 * - Internal infrastructure only: never injects noisy "Sandbox Started" chatter into the chat UI.
 * - Minimal staging: uploads ONLY the explicit media clip(s) and script assets required for a task.
 * - Warm idle reuse (1 hour idle keepalive, up to 24h Pro credit session limit) with automatic
 *   per-job `/workspace/in` + `/workspace/out` cleanup, keepalive heartbeats, generous video
 *   upload/download timeouts, compute sizing fallback, and automatic retry on transient E2B errors.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { basename, dirname, posix } from "node:path";
import { randomUUID } from "node:crypto";
import { CommandExitError, Sandbox, type SandboxOpts } from "e2b";
import { writeFileData } from "../../runtime-io";

export const DEFAULT_E2B_TEMPLATE = "simplecut-media";
/** Keep sandboxes idle up to 1 hour (Hobby limit & per-activity renewal window). */
export const DEFAULT_E2B_TIMEOUT_MS = 3_600_000;
export const MIN_E2B_TIMEOUT_MS = 10_000;
/** Maximum session lifetime supported on E2B Pro/credited accounts (24 hours). */
export const MAX_E2B_TIMEOUT_MS = 86_400_000;
export const DEFAULT_E2B_MAX_SESSION_MS = MAX_E2B_TIMEOUT_MS;
/** Generous 15-minute RPC/upload/download timeout so large videos never hit the SDK's 60s default. */
export const DEFAULT_E2B_REQUEST_TIMEOUT_MS = 15 * 60 * 1000;
export const DEFAULT_E2B_KEEPALIVE_INTERVAL_MS = 5 * 60 * 1000;
export const MAX_E2B_TASK_ATTEMPTS = 3;

const ENSURE_FFMPEG =
  "if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null; then " +
  "sudo -n apt-get update -qq && sudo -n apt-get install -y -qq --no-install-recommends ffmpeg; fi";

export function quoteSandboxArg(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

const PLACEHOLDER_API_KEYS = new Set([
  "your-e2b-api-key",
  "e2b_your_api_key",
  "e2b_***",
  "changeme",
]);

export interface E2BConfig {
  configured: boolean;
  apiKey?: string;
  defaultTemplate: string;
  defaultTimeoutMs: number;
  maxSessionMs: number;
  requestTimeoutMs: number;
  cpuCount?: number;
  memoryMB?: number;
  keepIdle: boolean;
  domain?: string;
}

export interface E2BStagedFile {
  /** Local host file path (uploaded selectively to `remotePath`). */
  localPath?: string;
  /** Inline UTF-8/binary content when staging a dynamic script or JSON plan. */
  content?: string | Uint8Array;
  /** Destination path inside the E2B sandbox (e.g. "/workspace/in/clip.mp4"). */
  remotePath: string;
}

export interface SandboxExecutionHandle {
  readonly sandboxId: string;
  readonly files: {
    write: (
      path: string,
      data: Uint8Array | string | AsyncIterable<Uint8Array>,
      opts?: { requestTimeoutMs?: number }
    ) => Promise<unknown>;
    /** Uploads several in-memory files in one request. */
    writeFiles?: (
      files: Array<{ path: string; data: Uint8Array | string }>,
      opts?: { requestTimeoutMs?: number }
    ) => Promise<unknown>;
    read: (
      path: string,
      opts: { format: "bytes"; requestTimeoutMs?: number }
    ) => Promise<Uint8Array>;
    readStream?: (
      path: string,
      opts?: { streamIdleTimeoutMs?: number; requestTimeoutMs?: number }
    ) => Promise<ReadableStream<Uint8Array>>;
  };
  readonly commands: {
    run: (
      cmd: string,
      opts?: { cwd?: string; timeoutMs?: number; requestTimeoutMs?: number }
    ) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
  };
  setTimeout?: (
    timeoutMs: number,
    opts?: { requestTimeoutMs?: number }
  ) => Promise<unknown>;
  isRunning?: (opts?: { requestTimeoutMs?: number }) => Promise<boolean>;
  kill: () => Promise<unknown>;
}

export type CreateSandboxHandleFn = (
  template: string,
  opts: SandboxOpts
) => Promise<SandboxExecutionHandle>;

export interface RunMediaTaskInE2BRequest {
  /** Selective local files or inline plans/scripts to upload into the sandbox. */
  inputs: E2BStagedFile[];
  /** Shell commands to execute sequentially inside the sandbox. */
  commands: string[];
  requiresFfmpeg?: boolean;
  /** Remote output artifact path to download back to the local backend. */
  outputRemotePath: string;
  /** Destination path in `bavk/uploads/...` where the rendered output is saved. */
  outputLocalPath: string;
  /** Optional E2B template override (defaults to `E2B_TEMPLATE` or `"base"`). */
  template?: string;
  /** Optional sandbox lifetime override in ms (up to 24h on Pro). */
  timeoutMs?: number;
  /** Optional vCPU target override (for resizable templates). */
  cpuCount?: number;
  /** Optional RAM MiB target override (for resizable templates). */
  memoryMB?: number;
  /** Force warm idle pooling behavior even during tests (internal). */
  keepIdle?: boolean;
  /** Command working directory inside sandbox (defaults to `/workspace`). */
  cwd?: string;
}

export interface RunMediaTaskInE2BResult {
  success: boolean;
  usedSandbox: boolean;
  outputLocalPath?: string;
  stagedRemotePaths: string[];
  stdout?: string;
  stderr?: string;
  errorCode?: "missing_api_key" | "missing_input" | "command_failed" | "e2b_error";
  error?: string;
  logs: string[];
}

export interface E2BOutputTarget {
  remotePath: string;
  localPath: string;
}

export interface RunMultiOutputTaskInE2BRequest {
  /** A trusted plugin can inspect intermediate output and continue in this isolated job. */
  interact?: (workspace: Pick<SandboxExecutionHandle, "files" | "commands">) => Promise<void>;
  signal?: AbortSignal;
  inputs: E2BStagedFile[];
  commands: string[];
  requiresFfmpeg?: boolean;
  outputs: E2BOutputTarget[];
  template?: string;
  timeoutMs?: number;
  cpuCount?: number;
  memoryMB?: number;
  keepIdle?: boolean;
  cwd?: string;
}

export interface RunMultiOutputTaskInE2BResult {
  success: boolean;
  usedSandbox: boolean;
  outputLocalPaths: string[];
  stagedRemotePaths: string[];
  stdout?: string;
  stderr?: string;
  errorCode?: "missing_api_key" | "missing_input" | "command_failed" | "e2b_error";
  error?: string;
  logs: string[];
}

interface PooledSandboxEntry {
  key: string;
  template: string;
  handle: SandboxExecutionHandle;
  createdAt: number;
  lastUsedAt: number;
  busy: boolean;
  idleEvictTimer?: ReturnType<typeof setTimeout>;
}

const idleSandboxPool = new Map<string, PooledSandboxEntry[]>();
const fixedSizeTemplates = new Set<string>();
const hobbyCapTemplates = new Set<string>();
const missingCustomTemplates = new Set<string>();

function parsePositiveIntEnv(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const num = Number(value.trim());
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Math.round(num);
}

function normalizeMemoryMB(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num < 512) return undefined;
  // E2B requires memoryMB steps of 128 MiB
  return Math.max(512, Math.min(65536, Math.round(num / 128) * 128));
}

function normalizeCpuCount(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num < 1) return undefined;
  return Math.max(1, Math.min(32, Math.round(num)));
}

export function normalizeE2BTimeoutMs(
  value: unknown,
  fallback = DEFAULT_E2B_TIMEOUT_MS
): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.max(MIN_E2B_TIMEOUT_MS, Math.min(MAX_E2B_TIMEOUT_MS, Math.round(numeric)));
}

function isPlaceholderSecret(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_API_KEYS.has(trimmed.toLowerCase())) return true;
  return /^e2b_\*+$/.test(trimmed);
}

/**
 * Reads E2B configuration from `process.env` without exposing secret values.
 */
export function getE2BConfig(): E2BConfig {
  const rawKey = (process.env.E2B_API_KEY ?? "").trim();
  const configured = !isPlaceholderSecret(rawKey) && process.env.E2B_DISABLED !== "1";
  const template = (process.env.E2B_TEMPLATE ?? "").trim() || DEFAULT_E2B_TEMPLATE;
  const domain = (process.env.E2B_DOMAIN ?? "").trim() || undefined;
  const defaultTimeoutMs = normalizeE2BTimeoutMs(
    process.env.E2B_TIMEOUT_MS,
    DEFAULT_E2B_TIMEOUT_MS
  );
  const maxSessionMs = normalizeE2BTimeoutMs(
    process.env.E2B_MAX_SESSION_MS,
    Math.max(DEFAULT_E2B_MAX_SESSION_MS, defaultTimeoutMs)
  );
  const requestTimeoutMs = Math.max(
    60_000,
    Math.min(
      3_600_000,
      parsePositiveIntEnv(process.env.E2B_REQUEST_TIMEOUT_MS) ?? DEFAULT_E2B_REQUEST_TIMEOUT_MS
    )
  );
  const cpuCount = normalizeCpuCount(process.env.E2B_CPU_COUNT);
  const memoryMB = normalizeMemoryMB(process.env.E2B_MEMORY_MB);
  const keepIdle = process.env.E2B_KEEP_IDLE !== "0";

  return {
    configured,
    ...(configured ? { apiKey: rawKey } : {}),
    defaultTemplate: template,
    defaultTimeoutMs,
    maxSessionMs,
    requestTimeoutMs,
    ...(cpuCount !== undefined ? { cpuCount } : {}),
    ...(memoryMB !== undefined ? { memoryMB } : {}),
    keepIdle,
    ...(domain ? { domain } : {}),
  };
}

export function isE2BConfigured(): boolean {
  return getE2BConfig().configured;
}

function redactApiKey(message: string, apiKey?: string): string {
  if (!apiKey) return message;
  return message.split(apiKey).join("[REDACTED_E2B_KEY]");
}

function wrapSdkSandbox(sandbox: Sandbox): SandboxExecutionHandle {
  return {
    sandboxId: sandbox.sandboxId,
    files: {
      write: (path, data, writeOpts) => sandbox.files.write(path, data, writeOpts),
      // In-memory data goes up as one multipart request, not one request per file.
      ...(typeof sandbox.files.writeFiles === "function"
        ? { writeFiles: (entries, writeOpts) => sandbox.files.writeFiles(entries, writeOpts) }
        : {}),
      read: (path, readOpts) => sandbox.files.read(path, readOpts),
      readStream: (path, streamOpts) =>
        sandbox.files.read(path, { format: "stream", ...streamOpts }),
    },
    commands: {
      run: async (cmd, cmdOpts) => {
        try {
          return await sandbox.commands.run(cmd, cmdOpts);
        } catch (error) {
          if (error instanceof CommandExitError) return error;
          throw error;
        }
      },
    },
    setTimeout: (ms, timeoutOpts) => sandbox.setTimeout(ms, timeoutOpts),
    isRunning: (runOpts) => sandbox.isRunning(runOpts),
    kill: () => sandbox.kill(),
  };
}

function isFixedComputeRejection(message: string): boolean {
  return /fixed[-\s]?size|maxCpuCount|maxMemoryMB|accepts? only its own|resizable templates|resize|cpuCount|memoryMB/i.test(
    message
  );
}

function isHobbyTimeoutRejection(message: string): boolean {
  return /3600|1\s*hour|hobby|max.*timeout|timeout.*exceed/i.test(message);
}

function certificateFailure(error: unknown): boolean {
  // Bun can put the TLS detail in the message. Node fetch often nests the code.
  for (let depth = 0; error && depth < 4; depth++) {
    const cause = error as { code?: string; message?: string; cause?: unknown };
    const detail = [cause.code, cause.message ?? String(error)].join(" ");
    if (/certificate|ERR_TLS_CERT_|CERT_HAS_EXPIRED|UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT/i.test(detail)) return true;
    error = cause.cause;
  }
  return false;
}

const defaultCreateSandbox: CreateSandboxHandleFn = async (template, opts) => {
  let activeTemplate = missingCustomTemplates.has(template) ? "base" : template;
  let cacheKey = `${activeTemplate}|${opts.domain ?? ""}`;
  let currentOpts: SandboxOpts = { ...opts };
  // The managed gateway routes by sandbox ID and port. Keep TLS and hostname
  // checks on the same host even when create returns an alternate domain.
  // Leave custom deployments and explicit SDK endpoints untouched.
  if (!opts.domain && !opts.sandboxUrl && !process.env.E2B_SANDBOX_URL && !process.env.E2B_API_URL) {
    currentOpts.sandboxUrl = "https://sandbox.e2b.app";
  }

  if (fixedSizeTemplates.has(cacheKey)) {
    delete currentOpts.cpuCount;
    delete currentOpts.memoryMB;
  }
  if (
    hobbyCapTemplates.has(cacheKey) &&
    currentOpts.timeoutMs &&
    currentOpts.timeoutMs > 3_600_000
  ) {
    currentOpts.timeoutMs = 3_600_000;
  }

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const sandbox = await Sandbox.create(activeTemplate, currentOpts);
      return wrapSdkSandbox(sandbox);
    } catch (error: any) {
      if (certificateFailure(error)) throw error;
      const msg = error?.message || String(error);
      if (
        activeTemplate !== "base" &&
        /template.*not found|not found|404/i.test(msg)
      ) {
        missingCustomTemplates.add(template);
        activeTemplate = "base";
        cacheKey = `${activeTemplate}|${opts.domain ?? ""}`;
        continue;
      }
      if (
        (currentOpts.cpuCount !== undefined || currentOpts.memoryMB !== undefined) &&
        isFixedComputeRejection(msg)
      ) {
        fixedSizeTemplates.add(cacheKey);
        const { cpuCount: _c, memoryMB: _m, ...rest } = currentOpts;
        currentOpts = rest;
        continue;
      }
      if (
        currentOpts.timeoutMs &&
        currentOpts.timeoutMs > 3_600_000 &&
        isHobbyTimeoutRejection(msg)
      ) {
        hobbyCapTemplates.add(cacheKey);
        currentOpts = { ...currentOpts, timeoutMs: 3_600_000 };
        continue;
      }
      throw error;
    }
  }

  const sandbox = await Sandbox.create(activeTemplate, currentOpts);
  return wrapSdkSandbox(sandbox);
}

function removeFromPool(entry: PooledSandboxEntry) {
  if (entry.idleEvictTimer) {
    clearTimeout(entry.idleEvictTimer);
    entry.idleEvictTimer = undefined;
  }
  const list = idleSandboxPool.get(entry.key);
  if (!list) return;
  const next = list.filter((item) => item !== entry);
  if (next.length === 0) {
    idleSandboxPool.delete(entry.key);
  } else {
    idleSandboxPool.set(entry.key, next);
  }
}

export async function disposeIdleE2BSandboxes(): Promise<void> {
  const allEntries = [...idleSandboxPool.values()].flat();
  idleSandboxPool.clear();
  await Promise.allSettled(
    allEntries.map(async (entry) => {
      if (entry.idleEvictTimer) clearTimeout(entry.idleEvictTimer);
      await entry.handle.kill();
    })
  );
}

async function leaseIdleSandbox({
  poolKey,
  idleTimeoutMs,
  maxSessionMs,
  requestTimeoutMs,
}: {
  poolKey: string;
  idleTimeoutMs: number;
  maxSessionMs: number;
  requestTimeoutMs: number;
}): Promise<PooledSandboxEntry | null> {
  const entries = idleSandboxPool.get(poolKey);
  if (!entries || entries.length === 0) return null;

  for (const entry of [...entries]) {
    if (entry.busy) continue;
    const age = Date.now() - entry.createdAt;
    if (age >= maxSessionMs - 5 * 60 * 1000) {
      removeFromPool(entry);
      void entry.handle.kill().catch(() => {});
      continue;
    }

    entry.busy = true;
    if (entry.idleEvictTimer) {
      clearTimeout(entry.idleEvictTimer);
      entry.idleEvictTimer = undefined;
    }

    try {
      if (entry.handle.isRunning) {
        const running = await entry.handle.isRunning({
          requestTimeoutMs: Math.min(30_000, requestTimeoutMs),
        });
        if (!running) {
          removeFromPool(entry);
          continue;
        }
      }
      if (entry.handle.setTimeout) {
        await entry.handle.setTimeout(idleTimeoutMs, {
          requestTimeoutMs: Math.min(30_000, requestTimeoutMs),
        });
      }
      entry.lastUsedAt = Date.now();
      return entry;
    } catch {
      removeFromPool(entry);
      void entry.handle.kill().catch(() => {});
    }
  }

  return null;
}

function isRetryableCommandFailure(stderr: string, stdout: string, exitCode: number): boolean {
  const combined = `${stderr}\n${stdout}`;
  if (
    /unable to fetch|temporary failure resolving|could not resolve|dpkg frontend lock|could not get lock|connection reset|broken pipe|timed out|timeout/i.test(
      combined
    )
  ) {
    return true;
  }
  return exitCode === 137 || exitCode === 143;
}

async function executeSingleSandboxAttempt({
  request,
  config,
  template,
  timeoutMs,
  requestTimeoutMs,
  useIdlePool,
  createImpl,
  log,
}: {
  request: RunMultiOutputTaskInE2BRequest;
  config: E2BConfig;
  template: string;
  timeoutMs: number;
  requestTimeoutMs: number;
  useIdlePool: boolean;
  createImpl: CreateSandboxHandleFn;
  log: (line: string) => void;
}): Promise<RunMultiOutputTaskInE2BResult & { retryable?: boolean }> {
  const stagedRemotePaths: string[] = [];
  const outputLocalPaths: string[] = [];
  const cwd = request.cwd || "/workspace";
  const remoteDirs = new Set([
    cwd,
    ...request.inputs.map(({ remotePath }) => posix.dirname(remotePath)),
    ...request.outputs.map(({ remotePath }) => posix.dirname(remotePath)),
  ]);
  const downloads: Array<{ temporaryPath: string; localPath: string }> = [];

  const cpuCount = normalizeCpuCount(request.cpuCount) ?? config.cpuCount;
  const memoryMB = normalizeMemoryMB(request.memoryMB) ?? config.memoryMB;
  const poolKey = `${template}|${config.domain ?? ""}|${config.apiKey!.slice(-8)}|c${cpuCount ?? "def"}|m${memoryMB ?? "def"}`;

  let poolEntry: PooledSandboxEntry | null = null;
  let sandbox: SandboxExecutionHandle | null = null;
  let keepaliveTimer: ReturnType<typeof setInterval> | undefined;
  let shouldKillSandbox = !useIdlePool;
  let closing: Promise<unknown> | undefined;
  const interrupt = () => {
    if (sandbox) closing ??= sandbox.kill().catch(() => {});
  };
  let lastStdout = "";
  let lastStderr = "";

  try {
    if (useIdlePool) {
      poolEntry = await leaseIdleSandbox({
        poolKey,
        idleTimeoutMs: timeoutMs,
        maxSessionMs: config.maxSessionMs,
        requestTimeoutMs,
      });
      if (poolEntry) {
        sandbox = poolEntry.handle;
        log(`Reusing idle warm sandbox ${sandbox.sandboxId} (idle deadline reset to ${Math.round(timeoutMs / 60000)}m).`);
      }
    }

    if (!sandbox) {
      const createOpts: SandboxOpts = {
        apiKey: config.apiKey!,
        timeoutMs,
        requestTimeoutMs: Math.min(requestTimeoutMs, 180_000),
        metadata: { source: "simplecut-worker" },
        ...(config.domain ? { domain: config.domain } : {}),
        ...(cpuCount !== undefined ? { cpuCount } : {}),
        ...(memoryMB !== undefined ? { memoryMB } : {}),
      };
      sandbox = await createImpl(template, createOpts);

      if (useIdlePool) {
        poolEntry = {
          key: poolKey,
          template,
          handle: sandbox,
          createdAt: Date.now(),
          lastUsedAt: Date.now(),
          busy: true,
        };
        const existing = idleSandboxPool.get(poolKey) ?? [];
        existing.push(poolEntry);
        idleSandboxPool.set(poolKey, existing);
        log(`Started warm sandbox ${sandbox.sandboxId} (timeout ${Math.round(timeoutMs / 60000)}m).`);
      }
    }

    request.signal?.addEventListener("abort", interrupt, { once: true });
    request.signal?.throwIfAborted();
    // Active heartbeat so long video uploads, renders, or downloads never hit an idle timeout
    if (sandbox.setTimeout) {
      const activeHandle = sandbox;
      keepaliveTimer = setInterval(() => {
        void activeHandle
          .setTimeout?.(timeoutMs, { requestTimeoutMs: 30_000 })
          .catch(() => {});
      }, DEFAULT_E2B_KEEPALIVE_INTERVAL_MS);
      keepaliveTimer.unref?.();
    }

    // Clean only transient job input/output folders between idle runs while preserving /workspace/venv & ffmpeg
    const setupDirs = await sandbox.commands.run(
      'if [ ! -w /workspace ]; then sudo -n mkdir -p /workspace && ' +
        'sudo -n chown "$(id -u):$(id -g)" /workspace || exit; fi; ' +
        'rm -rf /workspace/in/* /workspace/out/* 2>/dev/null || true; ' +
        `mkdir -p -- ${[...remoteDirs].map(quoteSandboxArg).join(" ")}`,
      { timeoutMs, requestTimeoutMs }
    );
    if (setupDirs.exitCode !== 0) {
      throw new Error(setupDirs.stderr.trim() || "Could not create sandbox directories.");
    }

    // A Worker on the Free plan may make only 50 requests per invocation, so
    // stage every in-memory file in one upload when the sandbox supports it.
    const inline = request.inputs.filter((item) => item.content !== undefined);
    const batched = sandbox.files.writeFiles && inline.length > 1 ? new Set(inline) : new Set<E2BStagedFile>();
    if (batched.size) {
      await sandbox.files.writeFiles!(
        inline.map((item) => ({ path: item.remotePath, data: item.content! })),
        { requestTimeoutMs }
      );
      stagedRemotePaths.push(...inline.map((item) => item.remotePath));
    }
    for (const item of request.inputs) {
      if (batched.has(item)) continue;
      let payload: Uint8Array | string | AsyncIterable<Uint8Array>;
      if (item.content !== undefined) {
        payload = item.content;
      } else if (item.localPath) {
        const size = statSync(item.localPath).size;
        log(`Staged ${basename(item.localPath)} (${size} bytes)`);
        payload = createReadStream(item.localPath);
      } else {
        continue;
      }
      await sandbox.files.write(item.remotePath, payload, { requestTimeoutMs });
      stagedRemotePaths.push(item.remotePath);
    }

    const commands = request.requiresFfmpeg
      ? [ENSURE_FFMPEG, ...request.commands]
      : request.commands;
    // An interactive workspace reads its own results, never this output, so
    // its setup runs as one request. Each part still runs in its own subshell.
    const runs = request.interact && commands.length > 1
      ? [commands.map((cmd) => "(" + cmd + ")").join(" && ")]
      : commands;
    for (const cmd of runs) {
      const res = await sandbox.commands.run(cmd, {
        cwd,
        timeoutMs,
        requestTimeoutMs,
      });
      lastStdout = redactApiKey(res.stdout, config.apiKey);
      lastStderr = redactApiKey(res.stderr, config.apiKey);
      if (res.exitCode !== 0) {
        const retryable = isRetryableCommandFailure(lastStderr, lastStdout, res.exitCode);
        if (retryable) {
          shouldKillSandbox = true;
        }
        const safeErr =
          lastStderr.trim().split("\n").at(-1) ||
          lastStdout.trim() ||
          `Exit ${res.exitCode}`;
        return {
          success: false,
          usedSandbox: true,
          outputLocalPaths,
          stagedRemotePaths,
          stdout: lastStdout,
          stderr: lastStderr,
          errorCode: "command_failed",
          error: `Render step failed: ${safeErr.slice(0, 400)}`,
          logs: [],
          retryable,
        };
      }
    }

    request.signal?.throwIfAborted();
    if (request.interact) await request.interact({ files: sandbox.files, commands: sandbox.commands });
    request.signal?.throwIfAborted();
    for (const out of request.outputs) {
      const temporaryPath = `${out.localPath}.${randomUUID()}.part`;
      downloads.push({ temporaryPath, localPath: out.localPath });
      await mkdir(dirname(out.localPath), { recursive: true });
      const bytes = sandbox.files.readStream
        ? await writeFileData(
            temporaryPath,
            new Response(
              await sandbox.files.readStream(out.remotePath, {
                streamIdleTimeoutMs: requestTimeoutMs,
                requestTimeoutMs,
              })
            )
          )
        : await writeFileData(
            temporaryPath,
            await sandbox.files.read(out.remotePath, {
              format: "bytes",
              requestTimeoutMs,
            })
          );
      if (bytes === 0) {
        throw new Error(`Sandbox returned an empty output for ${basename(out.localPath)}.`);
      }
      log(`Downloaded ${basename(out.localPath)} (${bytes} bytes).`);
    }
    for (const { temporaryPath, localPath } of downloads) {
      await rename(temporaryPath, localPath);
      outputLocalPaths.push(localPath);
    }

    return {
      success: true,
      usedSandbox: true,
      outputLocalPaths,
      stagedRemotePaths,
      stdout: lastStdout,
      stderr: lastStderr,
      logs: [],
    };
  } catch (err: any) {
    shouldKillSandbox = true;
    const tlsFailure = certificateFailure(err);
    const safeMsg = tlsFailure
      ? "E2B certificate verification failed. Check the trusted roots and gateway hostname."
      : redactApiKey(err?.message || String(err), config.apiKey);
    log(`Task notice: ${safeMsg}`);
    return {
      success: false,
      usedSandbox: Boolean(sandbox),
      outputLocalPaths,
      stagedRemotePaths,
      stdout: lastStdout,
      stderr: lastStderr,
      errorCode: "e2b_error",
      error: safeMsg,
      logs: [],
      // A new paid sandbox cannot correct a client certificate trust failure.
      retryable: !tlsFailure,
    };
  } finally {
    request.signal?.removeEventListener("abort", interrupt);
    if (keepaliveTimer) clearInterval(keepaliveTimer);
    await Promise.allSettled(
      downloads.map(({ temporaryPath }) => rm(temporaryPath, { force: true }))
    );

    if (sandbox) {
      const isOverSessionAge =
        poolEntry && Date.now() - poolEntry.createdAt >= config.maxSessionMs - 60_000;
      if (closing || shouldKillSandbox || !poolEntry || isOverSessionAge) {
        if (poolEntry) removeFromPool(poolEntry);
        try {
          await (closing ?? sandbox.kill());
        } catch {
          // Ignore cleanup errors on already-expired sandboxes
        }
      } else {
        // Keep warm sandbox idle for next job: scrub job media & reset 1h idle deadline
        try {
          await sandbox.commands.run("rm -rf /workspace/in/* /workspace/out/* 2>/dev/null || true", {
            timeoutMs: 30_000,
            requestTimeoutMs: 30_000,
          });
          if (sandbox.setTimeout) {
            await sandbox.setTimeout(timeoutMs, { requestTimeoutMs: 30_000 });
          }
          poolEntry.lastUsedAt = Date.now();
          poolEntry.busy = false;
          poolEntry.idleEvictTimer = setTimeout(() => {
            if (!poolEntry!.busy) {
              removeFromPool(poolEntry!);
              void poolEntry!.handle.kill().catch(() => {});
            }
          }, timeoutMs + 5_000);
          poolEntry.idleEvictTimer.unref?.();
        } catch {
          removeFromPool(poolEntry);
          await sandbox.kill().catch(() => {});
        }
      }
    }
  }
}

/**
 * Runs a sandboxed media job that produces one or more rendered files (such as video segment splits or concats),
 * staging only required inputs, keeping warm sandboxes idle up to 1 hour (within 24h session cap),
 * retrying transient sandbox failures until they succeed, and cleaning temporary job media between runs.
 */
export async function runMultiOutputTaskInE2B(
  request: RunMultiOutputTaskInE2BRequest,
  createImpl: CreateSandboxHandleFn = defaultCreateSandbox
): Promise<RunMultiOutputTaskInE2BResult> {
  const logs: string[] = [];
  const log = (line: string) => logs.push(`[${new Date().toISOString()}] ${line}`);

  const config = getE2BConfig();
  if (!config.configured || !config.apiKey) {
    return {
      success: false,
      usedSandbox: false,
      outputLocalPaths: [],
      stagedRemotePaths: [],
      errorCode: "missing_api_key",
      error: "E2B is unavailable. Configure E2B_API_KEY and enable E2B on the media backend.",
      logs,
    };
  }

  for (const item of request.inputs) {
    if (item.localPath && !existsSync(item.localPath)) {
      const error = `Required input file does not exist: ${basename(item.localPath)}`;
      log(error);
      return {
        success: false,
        usedSandbox: false,
        outputLocalPaths: [],
        stagedRemotePaths: [],
        errorCode: "missing_input",
        error,
        logs,
      };
    }
  }

  const template = request.template?.trim() || config.defaultTemplate;
  const timeoutMs = normalizeE2BTimeoutMs(request.timeoutMs, config.defaultTimeoutMs);
  const requestTimeoutMs = config.requestTimeoutMs;
  const isTestEnv = process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";
  const useIdlePool = !request.interact && (
    request.keepIdle === true ||
    (config.keepIdle && !isTestEnv && createImpl === defaultCreateSandbox));

  let lastResult: (RunMultiOutputTaskInE2BResult & { retryable?: boolean }) | null = null;
  for (let attempt = 1; attempt <= MAX_E2B_TASK_ATTEMPTS; attempt++) {
    request.signal?.throwIfAborted();
    const res = await executeSingleSandboxAttempt({
      request,
      config,
      template,
      timeoutMs,
      requestTimeoutMs,
      useIdlePool,
      createImpl,
      log,
    });
    lastResult = res;
    request.signal?.throwIfAborted();
    if (request.interact || res.success || !res.retryable || attempt === MAX_E2B_TASK_ATTEMPTS) {
      break;
    }
    const backoffMs = 600 * attempt;
    log(`Retrying E2B sandbox task (attempt ${attempt + 1}/${MAX_E2B_TASK_ATTEMPTS}) in ${backoffMs}ms...`);
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
  }

  const { retryable: _ignored, ...finalResult } = lastResult!;
  return {
    ...finalResult,
    logs,
  };
}

/**
 * Runs an isolated E2B media task, uploading only explicitly requested files,
 * executing editing commands, downloading the resulting output, and returning cleanly.
 */
export async function runMediaTaskInE2B(
  request: RunMediaTaskInE2BRequest,
  createImpl: CreateSandboxHandleFn = defaultCreateSandbox
): Promise<RunMediaTaskInE2BResult> {
  const multi = await runMultiOutputTaskInE2B(
    {
      inputs: request.inputs,
      commands: request.commands,
      requiresFfmpeg: request.requiresFfmpeg,
      outputs: [{ remotePath: request.outputRemotePath, localPath: request.outputLocalPath }],
      template: request.template,
      timeoutMs: request.timeoutMs,
      cpuCount: request.cpuCount,
      memoryMB: request.memoryMB,
      keepIdle: request.keepIdle,
      cwd: request.cwd,
    },
    createImpl
  );
  return {
    success: multi.success,
    usedSandbox: multi.usedSandbox,
    ...(multi.outputLocalPaths[0] ? { outputLocalPath: multi.outputLocalPaths[0] } : {}),
    stagedRemotePaths: multi.stagedRemotePaths,
    stdout: multi.stdout,
    stderr: multi.stderr,
    errorCode: multi.errorCode,
    error: multi.error,
    logs: multi.logs,
  };
}
