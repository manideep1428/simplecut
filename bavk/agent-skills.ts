/**
 * Agent Skills support for the Gemini agent workflow.
 *
 * Skills follow the Agent Skills open standard (https://agentskills.io/specification):
 * a folder that contains a SKILL.md file with YAML frontmatter (`name`, `description`, ...)
 * followed by Markdown instructions.
 *
 * Skills are written by the developers of this server and shipped with it. They are loaded
 * once at startup from the project `skills/` folder and from installed plugins. No API route
 * lets end users add or change skills.
 *
 * How Gemini uses them (progressive disclosure):
 *  1. Catalog: the name and description of every skill go into Gemini's system instruction.
 *  2. Activation: Gemini calls the `activate_skill` tool, or a trigger keyword in the prompt
 *     activates the skill up front. The SKILL.md body is then added to the conversation.
 *
 * bavk-specific frontmatter behaviour:
 *  - `allowed-tools` (space-separated): while the skill is active, Gemini can only call these tools.
 *  - `metadata.triggers` (comma-separated): keywords that activate the skill before keyword routing.
 *  - Selected skills include their checked-in references. Only registered plugin code can run scripts.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseBunYamlIfAvailable } from "./runtime-io";
import type { BundledSkillSource } from "./bundled-assets";

export type SkillSource = "project" | `plugin:${string}`;

export interface AgentSkill {
  name: string;
  description: string;
  /** Markdown body of SKILL.md (frontmatter removed). */
  instructions: string;
  references?: Record<string, string>;
  pluginRules?: string;
  /** Absolute path of the SKILL.md file. */
  location: string;
  source: SkillSource;
  /** Tools Gemini may call while this skill is active. Empty means every registered tool. */
  allowedTools: string[];
  /** Lowercase keywords that activate this skill when they appear in the prompt. */
  triggers: string[];
  metadata: Record<string, string>;
}

/** Name of the function Gemini calls to load a skill's full instructions. */
export const SKILL_ACTIVATION_TOOL_NAME = "activate_skill";

const SKILL_REGISTRY = new Map<string, AgentSkill>();
const SKILL_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function registerSkill(skill: AgentSkill): void {
  const existing = SKILL_REGISTRY.get(skill.name);
  if (existing) {
    console.warn(
      `[AgentSkills] Skill "${skill.name}" from ${skill.source} replaces the one from ${existing.source}.`
    );
  }
  SKILL_REGISTRY.set(skill.name, skill);
}

export function getSkill(name: string): AgentSkill | undefined {
  return SKILL_REGISTRY.get(name);
}

export function listSkills(): AgentSkill[] {
  return Array.from(SKILL_REGISTRY.values());
}

/**
 * Loads every `<dir>/<skill-name>/SKILL.md` and registers it.
 * A skill registered later replaces an earlier one with the same name.
 */
export function loadSkillsFromDir(dir: string, source: SkillSource): AgentSkill[] {
  if (!existsSync(dir)) return [];

  const loaded: AgentSkill[] = [];
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const location = join(dir, entry.name, "SKILL.md");
    if (!existsSync(location)) continue;
    const skill = parseSkillFile(location, source);
    if (skill) {
      registerSkill(skill);
      loaded.push(skill);
    }
  }
  return loaded;
}

export function loadBundledSkills(
  entries: BundledSkillSource[],
  source: SkillSource
): AgentSkill[] {
  const loaded: AgentSkill[] = [];
  for (const entry of entries) {
    const skill = parseSkillContent(entry.raw, entry.location, entry.name, source);
    if (skill) {
      skill.references = entry.references;
      registerSkill(skill);
      loaded.push(skill);
    }
  }
  return loaded;
}

/**
 * Parses one SKILL.md. Validation is lenient, as the Agent Skills guide recommends:
 * cosmetic problems log a warning, while a missing description or unreadable frontmatter skips the skill.
 */
export function parseSkillFile(location: string, source: SkillSource): AgentSkill | null {
  const dirName = basename(dirname(location));
  let raw: string;
  try {
    raw = readFileSync(location, "utf-8");
  } catch (err: any) {
    console.warn(`[AgentSkills] Skipping ${location}: ${err?.message || String(err)}`);
    return null;
  }
  const skill = parseSkillContent(raw, location, dirName, source);
  const refs = join(dirname(location), "references");
  if (skill && existsSync(refs)) {
    skill.references = Object.fromEntries(readdirSync(refs, { withFileTypes: true })
      .filter(f => f.isFile() && /^[\w.-]+\.md$/i.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(f => [f.name, readFileSync(join(refs, f.name), "utf8")]));
  }
  return skill;
}

export function parseSkillContent(
  raw: string,
  location: string,
  dirName: string,
  source: SkillSource
): AgentSkill | null {
  const parts = splitFrontmatter(raw);
  const data = parts ? parseFrontmatter(parts.yaml) : null;
  if (!parts || !data) {
    console.warn(`[AgentSkills] Skipping ${location}: missing or unreadable YAML frontmatter.`);
    return null;
  }

  const description = typeof data.description === "string" ? data.description.trim() : "";
  if (!description) {
    console.warn(`[AgentSkills] Skipping ${location}: "description" is required.`);
    return null;
  }

  const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : dirName;
  if (!SKILL_NAME_PATTERN.test(name) || name.length > 64) {
    console.warn(`[AgentSkills] ${location}: name "${name}" should be 1-64 lowercase letters, digits, and single hyphens.`);
  }
  if (name !== dirName) {
    console.warn(`[AgentSkills] ${location}: name "${name}" should match its folder name "${dirName}".`);
  }

  const metadata = toStringRecord(data.metadata);
  return {
    name,
    description,
    instructions: parts.body,
    location,
    source,
    allowedTools: toList(data["allowed-tools"], /\s+/),
    triggers: toList(metadata.triggers, ",").map((t) => t.toLowerCase()),
    metadata,
  };
}

/** Skills whose trigger keywords appear in the prompt (case-insensitive, whole words). */
export function matchSkillsByTrigger(prompt: string): AgentSkill[] {
  const text = (prompt || "").toLowerCase();
  return listSkills().filter((skill) =>
    skill.triggers.some((trigger) =>
      new RegExp(`(^|[^a-z0-9])${escapeRegExp(trigger)}($|[^a-z0-9])`).test(text)
    )
  );
}

/** Tier 1 of progressive disclosure: names and descriptions only. Empty string when there are no skills. */
export function buildSkillCatalog(skills: AgentSkill[]): string {
  if (skills.length === 0) return "";
  const entries = skills
    .map(
      (s) =>
        `  <skill>\n    <name>${escapeXml(s.name)}</name>\n    <description>${escapeXml(s.description)}</description>\n  </skill>`
    )
    .join("\n");
  return `The following skills provide specialized instructions for specific tasks.
Select skills by meaning. When plan_edit is available, include matching skills in its steps. Otherwise use ${SKILL_ACTIVATION_TOOL_NAME} to load instructions before acting.

<available_skills>
${entries}
</available_skills>`;
}

/** Tier 2 of progressive disclosure: the full instructions, wrapped so the model can tell them apart. */
export function renderSkillContent(skill: AgentSkill): string {
  return [
    `<skill_content name="${escapeXml(skill.name)}">`,
    ...(skill.pluginRules ? [`<plugin_rules>\n${skill.pluginRules}\n</plugin_rules>`] : []),
    skill.instructions,
    ...Object.entries(skill.references ?? {}).map(([name, body]) =>
      `<reference path="references/${escapeXml(name)}">\n${body}\n</reference>`),
    "</skill_content>",
  ].join("\n");
}

function splitFrontmatter(raw: string): { yaml: string; body: string } | null {
  const text = raw.replace(/^\uFEFF/, "");
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!match) return null;
  return { yaml: match[1] ?? "", body: (match[2] ?? "").trim() };
}

function parseFrontmatter(yaml: string): Record<string, unknown> | null {
  const parsed = parseBunYamlIfAvailable(yaml);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }

  // Lenient YAML parser (handles nested 2-space blocks such as metadata.triggers on Workers without Bun.YAML).
  const result: Record<string, unknown> = {};
  let currentNestedKey: string | null = null;
  for (const line of yaml.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const nested = /^[ \t]{2,}([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
    if (nested && currentNestedKey) {
      const subKey = nested[1];
      const subVal = (nested[2] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
      const container = result[currentNestedKey];
      if (subKey && container && typeof container === "object" && !Array.isArray(container)) {
        (container as Record<string, unknown>)[subKey] = subVal;
      }
      continue;
    }

    const top = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
    if (!top) {
      currentNestedKey = null;
      continue;
    }
    const key = top[1];
    const value = (top[2] ?? "").trim();
    if (!key) continue;
    if (!value) {
      result[key] = {};
      currentNestedKey = key;
    } else {
      result[key] = value.replace(/^(["'])(.*)\1$/, "$2");
      currentNestedKey = null;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record: Record<string, string> = {};
  for (const [key, v] of Object.entries(value)) {
    if (v !== null && v !== undefined) record[key] = String(v);
  }
  return record;
}

function toList(value: unknown, separator: string | RegExp): string[] {
  const items = Array.isArray(value) ? value.map(String) : typeof value === "string" ? value.split(separator) : [];
  return items.map((item) => item.trim()).filter(Boolean);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
