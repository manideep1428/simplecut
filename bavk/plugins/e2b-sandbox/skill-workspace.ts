import { getSkill, type AgentSkill } from "../../agent-skills";
import { runMultiOutputTaskInE2B, type RunMultiOutputTaskInE2BRequest } from "./client";

type SkillTask = Omit<RunMultiOutputTaskInE2BRequest, "interact" | "keepIdle"> & {
  skill: AgentSkill;
  interact: NonNullable<RunMultiOutputTaskInE2BRequest["interact"]>;
};

// Only a registered server tool can specify inputs and commands. References are
// mirrored at their documented paths. Model output is data, never a shell script.
export function runSkillWorkspace({ skill, inputs, ...request }: SkillTask) {
  if (getSkill(skill.name) !== skill) throw new Error("Unknown server skill.");
  const files = [
    { content: skill.instructions, remotePath: "/workspace/in/SKILL.md" },
    ...(skill.pluginRules ? [{ content: skill.pluginRules, remotePath: "/workspace/in/rules.md" }] : []),
    ...Object.entries(skill.references ?? {}).map(([name, content]) => {
      if (!/^[\w.-]+\.md$/i.test(name)) throw new Error("Invalid reference name.");
      return { content, remotePath: "/workspace/in/references/" + name };
    }),
    ...inputs,
  ];
  if (new Set(files.map(file => file.remotePath)).size !== files.length) throw new Error("Duplicate skill input.");
  return runMultiOutputTaskInE2B({ ...request, inputs: files, keepIdle: false });
}
