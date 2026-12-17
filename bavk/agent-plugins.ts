/**
 * Plugin support for the Gemini agent workflow.
 *
 * A plugin is a TypeScript module that bundles:
 *  - tools: executable functions Gemini can call (same `AgentTool` shape as the built-in tools), and/or
 *  - skills: a folder of SKILL.md files (see agent-skills.ts).
 *
 * Plugins are installed by developers in `plugins/index.ts` and loaded once at startup.
 * Nothing is loaded from user uploads or request data.
 */
import { TOOL_REGISTRY, registerTool, type AgentTool } from "./gemini-agent-workflow";
import {
  SKILL_ACTIVATION_TOOL_NAME,
  getSkill,
  listSkills,
  loadBundledSkills,
  loadSkillsFromDir,
} from "./agent-skills";
import type { BundledSkillSource } from "./bundled-assets";

export interface AgentPlugin {
  /** Unique kebab-case id, e.g. "social-video". */
  name: string;
  /** Human-readable @ mention. The registry ID stays stable across renames. */
  displayName?: string;
  version: string;
  description: string;
  /** Trusted instructions applied when a skill from this plugin is selected. */
  rules?: string;
  /** Tools the plugin adds. A tool can't reuse the name of a tool that is already registered. */
  tools?: AgentTool[];
  /** Absolute path of a folder with skill subfolders, each containing a SKILL.md. */
  skillsDir?: string;
  /** Bundled skill markdown entries used when filesystem paths are unavailable (Cloudflare Workers). */
  bundledSkills?: BundledSkillSource[];
}

export interface LoadedPlugin {
  name: string;
  displayName: string;
  version: string;
  description: string;
  tools: string[];
  skills: string[];
}

export interface AgentExtensionsConfig {
  plugins: AgentPlugin[];
  /** Project skills folder. Its skills replace plugin skills that have the same name. */
  skillsDir?: string;
  /** Bundled project skills fallback for Cloudflare Workers. */
  bundledSkills?: BundledSkillSource[];
}

const PLUGIN_REGISTRY = new Map<string, LoadedPlugin>();
// Gemini function names: letters, digits and underscores, starting with a letter or underscore.
const TOOL_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
let initialized = false;

/** Identity helper that gives plugin modules type checking. */
export function definePlugin(plugin: AgentPlugin): AgentPlugin {
  return plugin;
}

export function loadPlugin(plugin: AgentPlugin): LoadedPlugin | null {
  if (PLUGIN_REGISTRY.has(plugin.name)) {
    console.warn(`[AgentPlugins] Plugin "${plugin.name}" is already loaded; skipping the duplicate.`);
    return null;
  }

  const tools: string[] = [];
  for (const tool of plugin.tools ?? []) {
    if (!TOOL_NAME_PATTERN.test(tool.name) || [SKILL_ACTIVATION_TOOL_NAME, "plan_edit", "reply_without_edit"].includes(tool.name)) {
      console.warn(`[AgentPlugins] ${plugin.name}: skipping tool with invalid or reserved name "${tool.name}".`);
      continue;
    }
    if (TOOL_REGISTRY.has(tool.name)) {
      console.warn(`[AgentPlugins] ${plugin.name}: tool "${tool.name}" already exists; plugins can't replace tools.`);
      continue;
    }
    registerTool(tool);
    tools.push(tool.name);
  }

  const dirSkills = plugin.skillsDir
    ? loadSkillsFromDir(plugin.skillsDir, `plugin:${plugin.name}`).map((s) => s.name)
    : [];
  const skills =
    dirSkills.length > 0
      ? dirSkills
      : plugin.bundledSkills
        ? loadBundledSkills(plugin.bundledSkills, `plugin:${plugin.name}`).map((s) => s.name)
        : [];

  for (const name of skills) {
    const skill = getSkill(name);
    if (skill && plugin.rules) skill.pluginRules = plugin.rules;
  }
  const loaded: LoadedPlugin = {
    name: plugin.name,
    displayName: plugin.displayName ?? plugin.name.split("-").map(word =>
      word === "html" ? "HTML" : word.charAt(0).toUpperCase() + word.slice(1)).join(" "),
    version: plugin.version,
    description: plugin.description,
    tools,
    skills,
  };
  PLUGIN_REGISTRY.set(plugin.name, loaded);
  return loaded;
}

export function listPlugins(): LoadedPlugin[] {
  return Array.from(PLUGIN_REGISTRY.values());
}

// Match only the current user's message. Media, previous turns and file
// names are never parsed for plugin choices.
export function mentionedPlugins(text: string) {
  return listPlugins().filter(plugin => [plugin.displayName, plugin.name].some(name => {
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(?:^|\\s)@" + literal + "(?=$|[\\s,.:;!?])", "i").test(text);
  }));
}

/**
 * Loads plugins first, then project skills, so project skills win on name collisions.
 * Safe to call more than once; only the first call loads anything.
 */
export function initAgentExtensions(config: AgentExtensionsConfig): void {
  if (initialized) return;
  initialized = true;

  for (const plugin of config.plugins) loadPlugin(plugin);
  const projectLoaded = config.skillsDir ? loadSkillsFromDir(config.skillsDir, "project") : [];
  if (projectLoaded.length === 0 && config.bundledSkills) {
    loadBundledSkills(config.bundledSkills, "project");
  }

  for (const skill of listSkills()) {
    const unknown = skill.allowedTools.filter((name) => !TOOL_REGISTRY.has(name));
    if (unknown.length > 0) {
      console.warn(`[AgentSkills] Skill "${skill.name}" lists unknown allowed-tools: ${unknown.join(", ")}.`);
    }
  }

  console.log(
    `[AgentExtensions] Loaded ${PLUGIN_REGISTRY.size} plugin(s), ${listSkills().length} skill(s), ${TOOL_REGISTRY.size} tool(s).`
  );
}
