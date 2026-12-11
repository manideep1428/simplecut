/**
 * One-time setup for the video effects engine: `bun run effects:setup`.
 * Creates plugins/video-effects/engine/.venv with numpy, opencv-python, pillow and mediapipe.
 * The server also does this on the first effects request, but that request then takes minutes.
 */
import { ensureEffectsEngine } from "./engine";

try {
  const python = await ensureEffectsEngine((line) => console.log(line));
  console.log(`READY: ${python}`);
} catch (err: any) {
  console.error(`FAILED: ${err?.message || String(err)}`);
  process.exit(1);
}
