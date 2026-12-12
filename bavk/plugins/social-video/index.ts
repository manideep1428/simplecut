import { existsSync } from "node:fs";
import { join } from "node:path";
import { definePlugin } from "../../agent-plugins";
import { BUNDLED_PLUGIN_SKILLS } from "../../bundled-assets";

const localSkillsDir = typeof import.meta.dir === "string" ? join(import.meta.dir, "skills") : "";

export default definePlugin({
  name: "social-video",
  version: "1.0.0",
  description: "Skills for vertical short-form video (TikTok, Reels, Shorts).",
  ...(localSkillsDir && existsSync(localSkillsDir) ? { skillsDir: localSkillsDir } : {}),
  bundledSkills: BUNDLED_PLUGIN_SKILLS["social-video"],
});
