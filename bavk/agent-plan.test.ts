import { describe, expect, it, spyOn } from "bun:test";
import { join } from "node:path";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import type { Content, GoogleGenAI, Part } from "@google/genai";
import { initAgentExtensions } from "./agent-plugins";
import { parseEditPlan } from "./agent-plan";
import { matchSkillsByTrigger } from "./agent-skills";
import { getTool } from "./gemini-agent-workflow";
import { executeGeminiChatLoop } from "./gemini-routes";
import { INSTALLED_PLUGINS } from "./plugins";

initAgentExtensions({ plugins: INSTALLED_PLUGINS, skillsDir: join(import.meta.dir, "skills") });

const promptText = "Make it feel like the camera comes closer while the sound gradually disappears.";
const timeline = { sceneId: "scene", clips: [
  { trackId: "main", elementId: "v", type: "video" as const, startSeconds: 0,
    durationSeconds: 8, selected: true, atPlayhead: true, canMix: true },
] };
const zoom = { tool: "animate_clip_zoom", skills: ["slow-zoom"] };
const fade = { tool: "mix_clip_audio", skills: ["audio-fades"] };
const call = (name: string, args: Record<string, unknown>, id = name): Part => ({
  functionCall: { name, args, id }, thoughtSignature: "signature-" + id,
});
const plan = (...steps: object[]) => call("plan_edit", { steps });
const done = { text: "Prepared the edits." };

function run(rounds: Part[][]) {
  type Request = {
    config: { systemInstruction: string; tools?: { functionDeclarations: { name: string }[] }[] };
    contents: Content[];
  };
  const requests: Request[] = [];
  const results: string[] = [];
  const progress: { step: string; detail?: string; current?: number; total?: number }[] = [];
  const text: string[] = [];
  const client = { models: {
    async *generateContentStream({ config, contents }: Request) {
      const parts = rounds[requests.length];
      requests.push({ config, contents: structuredClone(contents) });
      if (!parts) throw new Error("Unexpected Gemini round");
      yield { candidates: [{ content: { parts }, finishReason: "STOP" }] };
    },
  } } as unknown as GoogleGenAI;
  const job = executeGeminiChatLoop({
    clientCandidates: [client], modelCandidates: ["gemini-3.8-flash"],
    targetVideoPath: import.meta.path,
    baseGenerationConfig: {}, baseInstruction: "Edit the project.", timeline,
    initialContents: [{ role: "user", parts: [{ text: promptText }] }],
    promptText, interactionId: crypto.randomUUID(), signal: new AbortController().signal,
    send(event) {
      if (event.type === "tool_result") results.push(event.toolName);
      if (event.type === "progress") progress.push(event);
      if (event.type === "text") text.push(event.text);
    },
  });
  return { job, requests, results, text, progress };
}

describe("Gemini edit planning", () => {
  it("answers an informational question in one constrained round", async () => {
    const answer = "A crossfade blends the end of one clip into the next.";
    const { job, text, requests, results } = run([[call("reply_without_edit", { reason: "question", message: answer })]]);
    await job;
    expect(requests).toHaveLength(1);
    expect(requests[0]!.config).toMatchObject({ toolConfig: { functionCallingConfig: { mode: "ANY" } } });
    expect(text).toEqual([answer]);
    expect(results).toHaveLength(0);
  });

  it("does not execute an incomplete function stream or claim success", async () => {
    const { job, results, text } = run([[plan(zoom)], [
      { functionCall: { name: zoom.tool, args: { motion: "push_in" }, willContinue: true } },
    ]]);
    await expect(job).rejects.toThrow("Incomplete tool arguments");
    expect(results).toEqual([]);
    expect(text).toEqual([]);
  });

  it("reports a saved video immediately without a final model request", async () => {
    const output = "verified-output-" + crypto.randomUUID() + ".mp4";
    const path = join(process.cwd(), "uploads", "video", output);
    const execute = spyOn(getTool("remove_audio")!, "execute").mockImplementation(async () => {
      writeFileSync(path, "fixture video");
      return { success: true, videoFilename: output, message: "Removed the audio track." };
    });
    try {
      const { job, results, text, requests } = run([[plan({ tool: "remove_audio" })], [call("remove_audio", {})]]);
      await job;
      expect(requests).toHaveLength(2);
      expect(requests[1]!.config).toMatchObject({ thinkingConfig: { thinkingLevel: "LOW" } });
      expect(results).toEqual(["remove_audio"]);
      expect(text).toEqual(["Removed the audio track."]);
    } finally {
      execute.mockRestore();
      if (existsSync(path)) unlinkSync(path);
    }
  });

  it("discards false completion and recovers with one real edit", async () => {
    const { job, text, results, requests } = run([
      [{ text: "Done, saved the entire video." }],
      [plan(zoom)],
      [{ text: "Already finished." }, call(zoom.tool, { motion: "push_in" })], [done],
    ]);
    await job;
    expect(results).toEqual([zoom.tool]);
    expect(text).toEqual([done.text]);
    expect(requests[1]!.config).toMatchObject({ toolConfig: { functionCallingConfig: { mode: "ANY" } } });
  });

  it("never finishes on an activation or an unsupported completion claim", async () => {
    for (const rounds of [
      [[{ text: "Done" }], [{ text: "Done" }]],
      [[call("activate_skill", { name: "slow-zoom" })], [{ text: "Done" }], [{ text: "Done" }]],
      [[call("reply_without_edit", { reason: "question", message: "Done!" })], [{ text: "Done" }]],
    ]) {
      const { job, text, results } = run(rounds);
      await expect(job).rejects.toThrow("No edit");
      expect(text).toEqual([]);
      expect(results).toEqual([]);
    }
  });

  it("requests missing media without claiming an edit or triggering a tool", async () => {
    const { job, results, text } = run([[call("reply_without_edit", { reason: "missing_input", message: "Please attach the narration." })]]);
    expect((await job).status).toBe("REPLIED");
    expect(text).toEqual(["No edit was made. Please attach the narration."]);
    expect(results).toEqual([]);
  });

  it("routes a paraphrase by description and supplies only each step's instructions and tool", async () => {
    expect(matchSkillsByTrigger(promptText)).toHaveLength(0);
    const { job, requests, results, progress } = run([
      [plan(zoom, fade)],
      [call(zoom.tool, { motion: "push_in" }, "z1")],
      [call(fade.tool, { operation: "fade_out", source: "video" })],
      [done],
    ]);
    await job;
    expect(results).toEqual([zoom.tool, fade.tool]);
    expect(progress.some(event => event.detail === "Step 2 of 2" && event.current === 1 && event.total === 2)).toBe(true);
    expect(progress.map(event => event.step + (event.detail ?? "")).join(" ")).not.toContain("animate_clip_zoom");
    expect(requests[0]!.config.systemInstruction).toContain("slow-zoom");
    expect(requests[0]!.config.systemInstruction).not.toContain("<skill_content");
    expect(requests[1]!.config.systemInstruction).toContain('<skill_content name="slow-zoom">');
    expect(requests[1]!.config.systemInstruction).not.toContain('<skill_content name="audio-fades">');
    expect(requests[1]!.config.tools![0]!.functionDeclarations.map(fn => fn.name)).toEqual([zoom.tool]);
    expect(requests[2]!.config.systemInstruction).toContain('<skill_content name="audio-fades">');
    expect(requests[2]!.contents.at(-2)!.parts![0]!.thoughtSignature).toBe("signature-z1");
    expect(requests[2]!.contents.at(-1)!.parts![0]!.functionResponse?.id).toBe("z1");
    expect(requests[3]!.config.tools).toBeUndefined();
    expect(requests[3]!.config).toMatchObject({ thinkingConfig: { thinkingLevel: "LOW" } });
  });

  it("validates the entire plan, plugin requirements, and allowed tools before running edits", () => {
    for (const step of [
      { tool: "missing" }, { tool: "list_available_effects" }, { tool: zoom.tool, skills: ["missing"] },
      { tool: zoom.tool, skills: fade.skills }, { tool: fade.tool, skills: [] },
    ]) expect(() => parseEditPlan({ steps: [zoom, step] })).toThrow();
    expect(() => parseEditPlan({ steps: Array(9).fill(zoom) })).toThrow();
    expect(parseEditPlan({ steps: [{ tool: "render_narrated_animation", skills: [] }] })[0]?.skills[0]?.name)
      .toBe("narrated-animation");
  });

  it("lets Gemini correct bad arguments once without replaying a completed step", async () => {
    const { job, results, requests } = run([
      [plan(zoom, fade)], [call(zoom.tool, { motion: "push_in" })],
      [call(fade.tool, { operation: "fade_out", source: "video", extra: "bad" })],
      [call(fade.tool, { operation: "fade_out", source: "video" })], [done],
    ]);
    await job;
    expect(requests[3]!.contents.at(-1)!.parts![0]!.functionResponse?.response).toMatchObject({ success: false });
    expect(results).toEqual([zoom.tool, fade.tool]);
  });

  it("answers every parallel call in order and blocks premature execution", async () => {
    const { job, results, requests } = run([
      [plan(zoom), call(zoom.tool, { motion: "push_in" }, "early")],
      [plan(zoom)], [call(zoom.tool, { motion: "push_in" })], [done],
    ]);
    await job;
    expect(requests[1]!.contents.at(-1)!.parts!.map(p => p.functionResponse?.id)).toEqual(["plan_edit", "early"]);
    expect(results).toEqual([zoom.tool]);
  });

  it("fails unfinished steps and does not silently accept a missing output", async () => {
    await expect(run([[plan(zoom)], [done]]).job).rejects.toThrow("stopped before step");
    const execute = spyOn(getTool("remove_audio")!, "execute").mockResolvedValue({
      success: true, videoFilename: "missing_" + crypto.randomUUID() + ".mp4",
    });
    try {
      await expect(run([[plan({ tool: "remove_audio" })], [call("remove_audio", {})]]).job)
        .rejects.toThrow("did not produce");
    } finally { execute.mockRestore(); }
  });

  it("chains rendered outputs and never retries a failed external operation by default", async () => {
    let output = "";
    const tool = getTool("remove_audio")!;
    const execute = spyOn(tool, "execute").mockImplementation(async (_, context) => {
      if (output) {
        expect(context.targetVideoPath).toBe(output);
        return { success: false, error: "render failed" };
      }
      const videoFilename = "agent_" + crypto.randomUUID() + ".mp4";
      output = join(context.videoDir, videoFilename);
      writeFileSync(output, "fixture");
      return { success: true, videoFilename };
    });
    try {
      const step = { tool: tool.name };
      const { job, results } = run([[plan(step, step)], [call(tool.name, {})], [call(tool.name, {})]]);
      await expect(job).rejects.toThrow("render failed");
      expect(execute).toHaveBeenCalledTimes(2);
      expect(results).toEqual([tool.name]);
    } finally {
      execute.mockRestore();
      if (output && existsSync(output)) unlinkSync(output);
    }
  });
});
