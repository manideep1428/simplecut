/**
 * Silent E2B Cloud Sandbox execution runtime (`e2b` SDK).
 *
 * Design principles:
 * - Internal infrastructure only: never injects noisy "Sandbox Started" chatter into the chat UI.
 * - Minimal staging: uploads ONLY the explicit media clip(s) and script assets required for a task.
 * - Deterministic cleanup: always kills ephemeral sandboxes in `finally` when finished.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { basename, dirname, posix } from "node:path";
import { randomUUID } from "node:crypto";
import { CommandExitError, Sandbox, type SandboxOpts } from "e2b";

export const DEFAULT_E2B_TEMPLATE = "base";
export const DEFAULT_E2B_TIMEOUT_MS = 300_000;
export const MIN_E2B_TIMEOUT_MS = 10_000;
export const MAX_E2B_TIMEOUT_MS = 3_600_000;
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
    write: (path: string, data: Uint8Array | string | AsyncIterable<Uint8Array>) => Promise<unknown>;
    read: (
      path: string,
      opts: { format: "bytes" }
    ) => Promise<Uint8Array>;
    readStream?: (path: string) => Promise<ReadableStream<Uint8Array>>;
  };
  readonly commands: {
    run: (
      cmd: string,
      opts?: { cwd?: string; timeoutMs?: number }
    ) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
  };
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
  /** Optional sandbox lifetime override in ms. */
  timeoutMs?: number;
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
  inputs: E2BStagedFile[];
  commands: string[];
  requiresFfmpeg?: boolean;
  outputs: E2BOutputTarget[];
  template?: string;
  timeoutMs?: number;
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

  return {
    configured,
    ...(configured ? { apiKey: rawKey } : {}),
    defaultTemplate: template,
    defaultTimeoutMs,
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

const defaultCreateSandbox: CreateSandboxHandleFn = async (template, opts) => {
  const sandbox = await Sandbox.create(template, opts);
  return {
    sandboxId: sandbox.sandboxId,
    files: {
      write: (path, data) => sandbox.files.write(path, data),
      read: (path, readOpts) => sandbox.files.read(path, readOpts),
      readStream: (path) => sandbox.files.read(path, { format: "stream" }),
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
    kill: () => sandbox.kill(),
  };
};

/**
 * Runs a sandboxed media job that produces one or more rendered files (such as video segment splits or concats),
 * staging only required inputs, downloading requested outputs, and deterministically killing the sandbox.
 */
export async function runMultiOutputTaskInE2B(
  request: RunMultiOutputTaskInE2BRequest,
  createImpl: CreateSandboxHandleFn = defaultCreateSandbox
): Promise<RunMultiOutputTaskInE2BResult> {
  const logs: string[] = [];
  const log = (line: string) => logs.push(`[${new Date().toISOString()}] ${line}`);
  const stagedRemotePaths: string[] = [];
  const outputLocalPaths: string[] = [];

  const config = getE2BConfig();
  if (!config.configured || !config.apiKey) {
    return {
      success: false,
      usedSandbox: false,
      outputLocalPaths,
      stagedRemotePaths,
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
        outputLocalPaths,
        stagedRemotePaths,
        errorCode: "missing_input",
        error,
        logs,
      };
    }
  }

  const template = request.template?.trim() || config.defaultTemplate;
  const timeoutMs = normalizeE2BTimeoutMs(request.timeoutMs, config.defaultTimeoutMs);
  const cwd = request.cwd || "/workspace";
  const remoteDirs = new Set([
    cwd,
    ...request.inputs.map(({ remotePath }) => posix.dirname(remotePath)),
    ...request.outputs.map(({ remotePath }) => posix.dirname(remotePath)),
  ]);
  const downloads: Array<{ temporaryPath: string; localPath: string }> = [];

  let sandbox: SandboxExecutionHandle | null = null;
  let lastStdout = "";
  let lastStderr = "";

  try {
    sandbox = await createImpl(template, {
      apiKey: config.apiKey,
      timeoutMs,
      metadata: { source: "simplecut-worker" },
      ...(config.domain ? { domain: config.domain } : {}),
    });

    // The base template starts commands as an unprivileged user and has no /workspace.
    const setupDirs = await sandbox.commands.run(
      'if [ ! -w /workspace ]; then sudo -n mkdir -p /workspace && ' +
        'sudo -n chown "$(id -u):$(id -g)" /workspace || exit; fi; ' +
        `mkdir -p -- ${[...remoteDirs].map(quoteSandboxArg).join(" ")}`,
      { timeoutMs }
    );
    if (setupDirs.exitCode !== 0) {
      throw new Error(setupDirs.stderr.trim() || "Could not create sandbox directories.");
    }

    for (const item of request.inputs) {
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
      await sandbox.files.write(item.remotePath, payload);
      stagedRemotePaths.push(item.remotePath);
    }

    const commands = request.requiresFfmpeg ? [ENSURE_FFMPEG, ...request.commands] : request.commands;
    for (const cmd of commands) {
      const res = await sandbox.commands.run(cmd, { cwd, timeoutMs });
      lastStdout = redactApiKey(res.stdout, config.apiKey);
      lastStderr = redactApiKey(res.stderr, config.apiKey);
      if (res.exitCode !== 0) {
        const safeErr = lastStderr.trim().split("\n").at(-1) || lastStdout.trim() || `Exit ${res.exitCode}`;
        return {
          success: false,
          usedSandbox: true,
          outputLocalPaths,
          stagedRemotePaths,
          stdout: lastStdout,
          stderr: lastStderr,
          errorCode: "command_failed",
          error: `Render step failed: ${safeErr.slice(0, 400)}`,
          logs,
        };
      }
    }

    for (const out of request.outputs) {
      const temporaryPath = `${out.localPath}.${randomUUID()}.part`;
      downloads.push({ temporaryPath, localPath: out.localPath });
      await mkdir(dirname(out.localPath), { recursive: true });
      const bytes = sandbox.files.readStream
        ? await Bun.write(temporaryPath, new Response(await sandbox.files.readStream(out.remotePath)))
        : await Bun.write(temporaryPath, await sandbox.files.read(out.remotePath, { format: "bytes" }));
      if (bytes === 0) throw new Error(`Sandbox returned an empty output for ${basename(out.localPath)}.`);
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
      logs,
    };
  } catch (err: any) {
    const safeMsg = redactApiKey(err?.message || String(err), config.apiKey);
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
      logs,
    };
  } finally {
    await Promise.allSettled(downloads.map(({ temporaryPath }) => rm(temporaryPath, { force: true })));
    if (sandbox) {
      try {
        await sandbox.kill();
      } catch {
        // Ignore cleanup errors on already-expired sandboxes
      }
    }
  }
}

/**
 * Silently spins up an isolated E2B sandbox, uploads ONLY the explicitly requested files,
 * executes editing commands, extracts only the resulting output file, and kills the sandbox.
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
