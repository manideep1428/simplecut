/**
 * Plugins installed into the Gemini agent. Developers add plugins here; there is no
 * API route for end users to install or change them.
 *
 * Skill name collisions: a later plugin's skill replaces an earlier one, and skills
 * in the project `skills/` folder replace plugin skills.
 */
import type { AgentPlugin } from "../agent-plugins";
import socialVideoPlugin from "./social-video";
import videoEffectsPlugin from "./video-effects";
import htmlMotionPlugin from "./html-motion";
import clipMotionPlugin from "./clip-motion";
import audioMixPlugin from "./audio-mix";
import storyAnimationPlugin from "./story-animation";
import shortsPlugin from "./2d-animations";

export const INSTALLED_PLUGINS: AgentPlugin[] = [
  socialVideoPlugin,
  videoEffectsPlugin,
  htmlMotionPlugin,
  clipMotionPlugin,
  audioMixPlugin,
  storyAnimationPlugin,
  shortsPlugin,
];
