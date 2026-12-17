/**
 * Pre-baked E2B Sandbox Template definition for SimpleCut video/audio/effects/HTML rendering.
 *
 * Baking ffmpeg, ffprobe, libegl1/libgles2, MediaPipe/OpenCV/Pillow/Whisper venv,
 * and Playwright+Chromium into one E2B template avoids 1–3 minute cold apt/pip installs
 * so every task starts immediately inside a warm or pre-warmed sandbox.
 */
import { Template, defaultBuildLogger, type BuildInfo, type TemplateClass } from "e2b";

export const SIMPLECUT_MEDIA_TEMPLATE_NAME = "simplecut-media";

export interface SimpleCutTemplateBuildOptions {
  name?: string;
  apiKey?: string;
  domain?: string;
  cpuCount?: number;
  maxCpuCount?: number;
  memoryMB?: number;
  maxMemoryMB?: number;
  minFreeDiskMb?: number;
  skipCache?: boolean;
  onLog?: (line: string) => void;
}

export function buildSimpleCutMediaTemplateDefinition(): TemplateClass {
  return Template()
    .fromBaseImage()
    .aptInstall(
      [
        "ffmpeg",
        "libegl1",
        "libgles2",
        "libgl1",
        "libfontconfig1",
        "libglib2.0-0",
        "python3-venv",
        "python3-pip",
        "fonts-dejavu-core",
        "ca-certificates",
      ],
      { noInstallRecommends: true }
    )
    .setEnvs({
      PLAYWRIGHT_BROWSERS_PATH: "/ms-playwright",
      HF_HOME: "/workspace/.cache/huggingface",
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
    })
    .runCmd(
      [
        "mkdir -p /workspace /workspace/in /workspace/out /workspace/scripts /workspace/engine/scripts /workspace/engine/models /workspace/engine/fonts /workspace/.cache/huggingface /ms-playwright",
        "python3 -m venv --system-site-packages /workspace/venv",
        "/workspace/venv/bin/pip install --no-cache-dir -q --upgrade pip wheel",
        "/workspace/venv/bin/pip install --no-cache-dir -q numpy opencv-python-headless pillow mediapipe faster-whisper 'av<19' skia-python==138.0",
        "HF_HOME=/workspace/.cache/huggingface /workspace/venv/bin/python -c \"from faster_whisper import WhisperModel; WhisperModel('base', device='cpu', compute_type='int8'); import mediapipe, cv2, PIL, numpy; print('FX_AND_WHISPER_READY')\"",
        "python3 -m venv --system-site-packages /workspace/html-venv",
        "/workspace/html-venv/bin/pip install --no-cache-dir -q playwright Pillow",
        "PLAYWRIGHT_BROWSERS_PATH=/ms-playwright /workspace/html-venv/bin/python -m playwright install --with-deps chromium",
        "chmod -R a+rX /ms-playwright /workspace/venv /workspace/html-venv /workspace/.cache",
        "id user >/dev/null 2>&1 && chown -R user:user /workspace /ms-playwright || chmod -R 1777 /workspace",
        "rm -rf /tmp/* /root/.cache/pip",
      ],
      { user: "root" }
    )
    .setWorkdir("/workspace");
}

function isUnsupportedTemplateResizeError(message: string): boolean {
  return /maxCpuCount|maxMemoryMB|minFreeDisk|resizable|cpuCount|memoryMB|pro|hobby|limit|quota|400|invalid/i.test(
    message
  );
}

/**
 * Builds and deploys `simplecut-media` to E2B Cloud, gracefully falling back across
 * compute/disk profiles if the E2B account tier constrains resizable options.
 */
export async function buildSimpleCutE2BTemplate(
  options: SimpleCutTemplateBuildOptions = {}
): Promise<BuildInfo> {
  const name = options.name?.trim() || SIMPLECUT_MEDIA_TEMPLATE_NAME;
  const apiKey = options.apiKey?.trim() || (process.env.E2B_API_KEY ?? "").trim();
  const domain = options.domain?.trim() || (process.env.E2B_DOMAIN ?? "").trim() || undefined;
  if (!apiKey) {
    throw new Error("E2B_API_KEY is required to build an E2B template.");
  }

  const template = buildSimpleCutMediaTemplateDefinition();
  const logger = defaultBuildLogger({ minLevel: "info" });

  const candidates = [
    {
      label: `${options.cpuCount ?? 4} vCPU / ${options.memoryMB ?? 4096} MiB RAM (resizable up to ${options.maxCpuCount ?? 8} vCPU / ${options.maxMemoryMB ?? 8192} MiB, ${options.minFreeDiskMb ?? 15360} MiB free disk)`,
      cpuCount: options.cpuCount ?? 4,
      maxCpuCount: options.maxCpuCount ?? 8,
      memoryMB: options.memoryMB ?? 4096,
      maxMemoryMB: options.maxMemoryMB ?? 8192,
      minFreeDiskMb: options.minFreeDiskMb ?? 15360,
    },
    {
      label: `${options.cpuCount ?? 4} vCPU / ${options.memoryMB ?? 4096} MiB RAM (${options.minFreeDiskMb ?? 12288} MiB free disk)`,
      cpuCount: options.cpuCount ?? 4,
      memoryMB: options.memoryMB ?? 4096,
      minFreeDiskMb: options.minFreeDiskMb ?? 12288,
    },
    {
      label: "4 vCPU / 4096 MiB RAM",
      cpuCount: 4,
      memoryMB: 4096,
    },
    {
      label: "2 vCPU / 2048 MiB RAM (standard fallback)",
      cpuCount: 2,
      memoryMB: 2048,
    },
    {
      label: "E2B account default sizing",
    },
  ];

  let lastError: unknown;
  for (const profile of candidates) {
    options.onLog?.(`Building E2B template "${name}" with ${profile.label}...`);
    try {
      const buildInfo = await Template.build(template, name, {
        apiKey,
        ...(domain ? { domain } : {}),
        ...(options.skipCache ? { skipCache: true } : {}),
        ...(profile.cpuCount !== undefined ? { cpuCount: profile.cpuCount } : {}),
        ...(profile.maxCpuCount !== undefined ? { maxCpuCount: profile.maxCpuCount } : {}),
        ...(profile.memoryMB !== undefined ? { memoryMB: profile.memoryMB } : {}),
        ...(profile.maxMemoryMB !== undefined ? { maxMemoryMB: profile.maxMemoryMB } : {}),
        ...(profile.minFreeDiskMb !== undefined ? { minFreeDiskMb: profile.minFreeDiskMb } : {}),
        onBuildLogs: (entry) => {
          logger(entry);
          options.onLog?.(`[${entry.level}] ${entry.message}`);
        },
      });
      return buildInfo;
    } catch (error: any) {
      lastError = error;
      const msg = error?.message || String(error);
      if (!isUnsupportedTemplateResizeError(msg)) {
        throw error;
      }
      options.onLog?.(`Profile "${profile.label}" not accepted by tier (${msg}); trying next profile...`);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
