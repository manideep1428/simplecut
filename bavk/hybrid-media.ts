import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { isWorkersRuntime } from "./runtime-io";

const MAX_LOCAL_INPUT_BYTES = 64 * 1024 * 1024;
const MAX_LOCAL_TIME_MS = 15_000;
const MAX_LOCAL_JOBS = 2;
const LOCAL_FORMATS = new Map([
  [".mp4", "mov"], [".mov", "mov"], [".m4v", "mov"],
  [".webm", "matroska"], [".mkv", "matroska"], [".avi", "avi"],
  [".mp3", "mp3"], [".wav", "wav"], [".ogg", "ogg"], [".aac", "aac"],
]);
let localJobs = 0;

type LocalEdit =
  | { status: "deferred" }
  | { status: "failed"; error: string }
  | { status: "completed" };

/** Runs a bounded FFmpeg job using structured arguments and publishes a complete file. */
export async function tryLocalEdit({
  input,
  output,
  args,
}: {
  input: string;
  output: string;
  args: (temporaryOutput: string) => string[];
}): Promise<LocalEdit> {
  if (isWorkersRuntime() || process.env.MEDIA_EDIT_MODE === "e2b" || localJobs >= MAX_LOCAL_JOBS) {
    return { status: "deferred" };
  }
  const bun = (globalThis as { Bun?: { which?: (bin: string) => string | null; spawn?: typeof Bun.spawn } }).Bun;
  const ffmpeg = bun?.which?.("ffmpeg");
  const inputFormat = LOCAL_FORMATS.get(extname(input).toLowerCase());
  const info = await stat(input).catch(() => null);
  if (!info?.isFile()) return { status: "failed", error: "The input clip is unavailable." };
  if (!ffmpeg || !bun?.spawn || !inputFormat || info.size > MAX_LOCAL_INPUT_BYTES || localJobs >= MAX_LOCAL_JOBS) {
    return { status: "deferred" };
  }

  localJobs += 1;
  const temporaryOutput = output + "." + randomUUID() + extname(output);
  const timeout = AbortSignal.timeout(MAX_LOCAL_TIME_MS);
  try {
    await mkdir(dirname(output), { recursive: true });
    const proc = bun.spawn([
      ffmpeg, "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file,pipe",
      "-threads", "2", "-f", inputFormat, ...args(temporaryOutput),
    ], { signal: timeout, stdout: "ignore", stderr: "pipe" });
    const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
    if (timeout.aborted) return { status: "deferred" };
    if (exitCode !== 0) {
      if (/not currently supported in container|could not find tag for codec/i.test(stderr)) {
        return { status: "deferred" };
      }
      return { status: "failed", error: "FFmpeg could not process the selected clip. Check that it opens and has the requested media track." };
    }
    if (!(await stat(temporaryOutput)).size) {
      return { status: "failed", error: "The edit did not produce a media file." };
    }
    await rename(temporaryOutput, output);
    return { status: "completed" };
  } catch {
    return { status: "deferred" };
  } finally {
    localJobs -= 1;
    await rm(temporaryOutput, { force: true }).catch(() => {});
  }
}
