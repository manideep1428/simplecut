import { join } from "node:path";
import { definePlugin } from "../../agent-plugins";

/**
 * Example plugin. It ships the `vertical-short-video` skill and no new tools:
 * the skill tells Gemini how to use the built-in veo_video_generate, caption,
 * and create_music tools for 9:16 content.
 *
 * To add tools, pass `tools: [myTool]`, where each tool has the same shape as the
 * built-in tools in gemini-agent-workflow.ts (`AgentTool`).
 */
export default definePlugin({
  name: "social-video",
  version: "1.0.0",
  description: "Skills for vertical short-form video (TikTok, Reels, Shorts).",
  skillsDir: join(import.meta.dir, "skills"),
});
