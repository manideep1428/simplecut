import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { BUNDLED_TEXT_ASSETS } from "../../bundled-assets";
import { getE2BConfig, runMediaTaskInE2B } from "../e2b-sandbox";

type TemplateControl =
  | { key: string; label: string; kind: "select"; options: string[]; initial: string }
  | { key: string; label: string; kind: "number"; min: number; max: number; step: number; initial: number }
  | { key: string; label: string; kind: "text"; initial: string };

export interface HtmlMotionTemplate {
  id: string;
  name: string;
  parts: readonly string[];
  sourcePath: string;
  bundledAssetKey?: string;
  controls?: TemplateControl[];
}

const templates = new Map<string, HtmlMotionTemplate>();
const htmlMotionDir = typeof import.meta.dir === "string" ? import.meta.dir : "";

/** Registers developer-installed HTML with a deterministic window.renderFrame function. */
export function registerHtmlMotionTemplate(template: HtmlMotionTemplate): void {
  if (!/^[a-z][a-z0-9-]{0,59}$/.test(template.id) || templates.has(template.id)) {
    throw new Error("Invalid or duplicate HTML animation template: " + template.id);
  }
  templates.set(template.id, template);
}

registerHtmlMotionTemplate({
  id: "paris",
  name: "Paris landmark and dotted route",
  parts: ["scene", "tower", "route"],
  sourcePath: htmlMotionDir ? join(htmlMotionDir, "templates", "paris.html") : "",
  bundledAssetKey: "html-motion/templates/paris.html",
  controls: [{ key: "routeStyle", label: "Route style", kind: "select", options: ["dotted", "solid"], initial: "dotted" }],
});
registerHtmlMotionTemplate({
  id: "brush-underline",
  name: "Hand-drawn caption underline",
  parts: ["scene"],
  sourcePath: htmlMotionDir ? join(htmlMotionDir, "templates", "brush-underline.html") : "",
  bundledAssetKey: "html-motion/templates/brush-underline.html",
  controls: [{ key: "weight", label: "Brush weight", kind: "number", min: 0.5, max: 2, step: 0.25, initial: 1 }],
});

export function listHtmlMotionTemplates() {
  return [...templates.values()].map(({ id, name, parts, controls }) => ({ id, name, parts, controls }));
}

function validControls(template: HtmlMotionTemplate, parameters: Record<string, string | number>) {
  return Object.entries(parameters).every(([key, value]) => {
    const control = template.controls?.find((item) => item.key === key);
    if (!control) return false;
    if (control.kind === "number") return typeof value === "number" && value >= control.min && value <= control.max;
    if (control.kind === "select") return typeof value === "string" && control.options.includes(value);
    return typeof value === "string";
  });
}

export const htmlMotionRecipe = z.object({
  template: z.string().regex(/^[a-z][a-z0-9-]{0,59}$/),
  part: z.string().regex(/^[a-z][a-z0-9-]{0,59}$/).default("scene"),
  duration: z.number().min(0.5).max(8),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#ffe4a3"),
  speed: z.number().min(0.25).max(4).default(1),
  parameters: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,48}$/), z.union([z.string().max(200), z.number()])).optional(),
}).refine(({ template, part, parameters }) => {
  const definition = templates.get(template);
  return definition?.parts.includes(part) && validControls(definition, parameters ?? {});
}, {
  message: "Select an installed animation template and valid layer controls.",
});

export type HtmlMotionRecipe = z.infer<typeof htmlMotionRecipe>;
export const ATLAS = { width: 512, height: 288, fps: 12, columns: 8 } as const;

export async function renderHtmlMotion(recipe: HtmlMotionRecipe, destination: string) {
  const template = templates.get(recipe.template);
  if (!template) throw new Error("The animation template is unavailable.");
  const config = getE2BConfig();
  const sandboxTemplate = process.env.E2B_HTML_TEMPLATE?.trim() ||
    (config.defaultTemplate === "base" ? "desktop" : config.defaultTemplate);
  const python = "/workspace/html-venv/bin/python";
  const parameters = {
    ...Object.fromEntries(template.controls?.map((control) => [control.key, control.initial]) ?? []),
    ...recipe.parameters,
  };
  const setup = "[ -x /workspace/html-venv/bin/python ] || python3 -m venv --system-site-packages /workspace/html-venv || " +
    "(sudo -n apt-get update -qq && sudo -n apt-get install -y -qq --no-install-recommends python3-venv " +
    "&& python3 -m venv --clear --system-site-packages /workspace/html-venv)";
  const renderScriptPath = htmlMotionDir ? join(htmlMotionDir, "render.py") : "";
  const templateInput =
    template.sourcePath && existsSync(template.sourcePath)
      ? { localPath: template.sourcePath, remotePath: "/workspace/in/animation.html" }
      : { content: BUNDLED_TEXT_ASSETS[template.bundledAssetKey ?? ""] ?? "", remotePath: "/workspace/in/animation.html" };
  const scriptInput =
    renderScriptPath && existsSync(renderScriptPath)
      ? { localPath: renderScriptPath, remotePath: "/workspace/scripts/render.py" }
      : { content: BUNDLED_TEXT_ASSETS["html-motion/render.py"] ?? "", remotePath: "/workspace/scripts/render.py" };

  const result = await runMediaTaskInE2B({
    template: sandboxTemplate,
    inputs: [
      templateInput,
      scriptInput,
      { content: JSON.stringify({ ...recipe, parameters }), remotePath: "/workspace/in/animation.json" },
    ],
    commands: [
      setup,
      python + " -c 'import playwright.sync_api, PIL' 2>/dev/null || " +
        python + " -m pip install --quiet --no-input playwright Pillow",
      "command -v chromium >/dev/null || command -v chromium-browser >/dev/null || command -v google-chrome >/dev/null || " +
        "PLAYWRIGHT_BROWSERS_PATH=/ms-playwright " + python + " -c 'import os; from playwright.sync_api import sync_playwright; p=sync_playwright().start(); exe=p.chromium.executable_path; p.stop(); raise SystemExit(0 if os.path.exists(exe) else 1)' 2>/dev/null || " +
        "PLAYWRIGHT_BROWSERS_PATH=/ms-playwright " + python + " -m playwright install --with-deps chromium",
      "PLAYWRIGHT_BROWSERS_PATH=/ms-playwright " + python + " /workspace/scripts/render.py",
    ],
    outputRemotePath: "/workspace/out/atlas.png",
    outputLocalPath: destination,
  });
  if (!result.success) throw new Error(result.error || "The overlay could not be rendered.");
  return { ...ATLAS, frames: Math.round(recipe.duration * ATLAS.fps) };
}
