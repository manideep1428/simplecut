import { existsSync } from "node:fs";
import { join } from "node:path";
import { definePlugin } from "../../agent-plugins";
import { BUNDLED_PLUGIN_SKILLS } from "../../bundled-assets";
import { narrationTool } from "../story-animation";

const dir = typeof import.meta.dir === "string" ? join(import.meta.dir, "skills") : "";
export default definePlugin({
  name: "2d-animations", displayName: "2D Animations", version: "3.0.0",
  description: "Turn a voiceover into a vertical cartoon with animated characters, objects and timed captions.",
  rules: "Follow the actual narration. Review the illustrated contact sheet before rendering. Use only validated scene data.",
  tools: [narrationTool("short")],
  ...(dir && existsSync(dir) ? { skillsDir: dir } : {}),
  bundledSkills: BUNDLED_PLUGIN_SKILLS["2d-animations"],
});
