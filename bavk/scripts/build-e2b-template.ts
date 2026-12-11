import { Sandbox } from "e2b";
import {
  buildSimpleCutE2BTemplate,
  SIMPLECUT_MEDIA_TEMPLATE_NAME,
} from "../plugins/e2b-sandbox/template";

async function main() {
  const name = process.argv[2]?.trim() || process.env.E2B_BUILD_TEMPLATE_NAME?.trim() || SIMPLECUT_MEDIA_TEMPLATE_NAME;
  console.log(`[E2B Build] Starting build for template "${name}"...`);

  const buildInfo = await buildSimpleCutE2BTemplate({
    name,
    skipCache: process.argv.includes("--no-cache"),
  });

  console.log("[E2B Build] Template ready:", {
    name: buildInfo.name,
    templateId: buildInfo.templateId,
    buildId: buildInfo.buildId,
    tags: buildInfo.tags,
  });

  console.log(`[E2B Verify] Booting live verification sandbox from "${buildInfo.name}"...`);
  const t0 = Date.now();
  const sandbox = await Sandbox.create(buildInfo.name, {
    apiKey: process.env.E2B_API_KEY?.trim(),
    timeoutMs: 3_600_000,
    requestTimeoutMs: 120_000,
  });

  try {
    const bootMs = Date.now() - t0;
    const checkCmd = [
      "ffmpeg -version | head -n 1",
      "HF_HOME=/workspace/.cache/huggingface /workspace/venv/bin/python -c \"import mediapipe, cv2, PIL, numpy, faster_whisper; print('PY_FX_WHISPER_OK')\"",
      "PLAYWRIGHT_BROWSERS_PATH=/ms-playwright /workspace/html-venv/bin/python -c \"import os; from playwright.sync_api import sync_playwright; p=sync_playwright().start(); exe=p.chromium.executable_path; p.stop(); print('HTML_CHROMIUM_OK', os.path.exists(exe), exe)\"",
      "df -h /workspace && free -m",
    ].join(" && ");

    const res = await sandbox.commands.run(checkCmd, { timeoutMs: 120_000 });
    console.log(`[E2B Verify] Cold boot + verify finished in ${bootMs}ms (exit=${res.exitCode}):`);
    if (res.stdout) console.log(res.stdout.trim());
    if (res.stderr) console.error(res.stderr.trim());
    if (res.exitCode !== 0) {
      process.exitCode = 1;
    }
  } finally {
    await sandbox.kill().catch(() => {});
  }
}

void main().catch((err) => {
  console.error("[E2B Build] Failed:", err?.message || err);
  process.exit(1);
});
