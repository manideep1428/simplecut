import { expect, test, spyOn } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Sandbox } from "e2b";
import type { GoogleGenAI } from "@google/genai";
import { initAgentExtensions } from "../../agent-plugins";
import { BUNDLED_PLUGIN_SKILLS } from "../../bundled-assets";
import { executeGeminiChatLoop } from "../../gemini-routes";
import { INSTALLED_PLUGINS } from "../index";
import { speechWindows, validateStoryboard } from "./index";

initAgentExtensions({ plugins: INSTALLED_PLUGINS, skillsDir: join(import.meta.dir, "../../skills") });

const shot = { start: 0, motif: "city", title: "Welcome to Paris", caption: "A new beginning", palette: "paper" };
const { start, ...visual } = shot;
const scene = { ...shot, motif: "sunrise" };
const name = "render_narrated_animation";
const audio = Buffer.from("synthetic narration");
const stages = ["inspect", "preview", "preview", "render", "verify"];
const harness = async (scenario: "success" | "denied" | "invalid" | "cancel" | "local" | "fallback" | "malformed" | "forbidden" | "wrong_count") => {
  const local = scenario === "local";
  const dir = mkdtempSync(join(tmpdir(), "story-test-"));
  const source = join(dir, "narration.mp3");
  const voice = local ? readFileSync(process.env.SIMPLECUT_TEST_MP3!) : audio;
  writeFileSync(source, voice);
  const sandboxPath = (path: string) => join(dir, path.replace("/workspace/", ""));
  mkdirSync(join(dir, "in/references"), { recursive: true });
  mkdirSync(join(dir, "out"));
  const runs: string[] = [];
  const progress: string[] = [];
  const results: Record<string, unknown>[] = [];
  const text: string[] = [];
  const controller = new AbortController();
  const previous = { key: process.env.E2B_API_KEY, disabled: process.env.E2B_DISABLED };
  process.env.E2B_API_KEY = "offline-story-test";
  delete process.env.E2B_DISABLED;
  let kills = 0;
  const fakePng = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(128)]);
  const video = Buffer.from("verified video");
  const create = spyOn(Sandbox, "create").mockImplementation(async () => ({
    sandboxId: "test-workspace",
    files: {
      async write(path: string, data: string | Uint8Array) {
        writeFileSync(sandboxPath(path), data);
      },
      async read(path: string, options: { format: string }) {
        const bytes = local ? readFileSync(sandboxPath(path)) : path.endsWith("png") ? fakePng : video;
        return options.format === "stream" ? new Response(bytes).body : bytes;
      },
    },
    commands: {
      async run(command: string) {
        const action = command.match(/render\.py (inspect|preview|render|verify)$/)?.[1];
        let stdout = "";
        if (action) {
          runs.push(action);
          if (local) {
            const run = Bun.spawnSync(["python", join(dir, "in", "render.py"), action]);
            if (run.exitCode) throw new Error(run.stderr.toString());
            stdout = run.stdout.toString();
          } else if (action === "inspect") stdout = JSON.stringify({ duration: 2, pauses: [] });
          else if (action === "verify") stdout = JSON.stringify({
            duration: scenario === "invalid" ? 1 : 2, video: "h264", audio: "aac", width: 1280, height: 720, bytes: video.length,
          });
        }
        return { exitCode: 0, stdout, stderr: "" };
      },
    },
    async kill() { kills++; },
  } as unknown as Sandbox));
  let round = 0;
  let decisions = 0;
  const model = { models: {
    async *generateContentStream({ config }: any) {
      const call = ++round === 1
        ? { name: "plan_edit", args: { steps: [{ tool: name, skills: ["narrated-animation"] }] } }
        : { name, args: { brief: "Animate the voiceover." } };
      if (round === 1) {
        expect(config.systemInstruction).toContain("narrated-animation");
        expect(config.systemInstruction).not.toContain("<reference path=");
      } else {
        expect(config.systemInstruction).toContain("<plugin_rules>");
        expect(config.systemInstruction).toContain('path="references/storyboard.md"');
        expect(config.tools[0].functionDeclarations.map((d: any) => d.name)).toEqual([name]);
      }
      yield { candidates: [{ content: { parts: [{ functionCall: call }] } }] };
    },
    async generateContent({ model, contents, config }: any) {
      expect(config.systemInstruction).toContain("contact sheet");
      const parts = contents[0].parts;
      const task = parts.at(-1).text;
      const fallback = scenario === "fallback" || scenario === "malformed" || scenario === "wrong_count";
      if (fallback && decisions >= 2) {
        expect(config.responseJsonSchema).toBeUndefined();
        expect(config.responseMimeType).toBeUndefined();
        expect(task).toContain("Return one JSON object");
        if (scenario === "fallback") expect(model).toBe("gemini-3.8-flash");
      } else {
        expect(JSON.stringify(config.responseJsonSchema)).not.toMatch(/minLength|maxLength|additionalProperties|\$schema/);
        expect(config.responseMimeType).toBe("application/json");
      }
      decisions++;
      if (decisions === 1) {
        expect(parts[0].inlineData.mimeType).toBe("audio/mpeg");
        return { text: JSON.stringify({ lines: ["Welcome to Paris"] }) };
      }
      expect(parts.some((p: any) => p.inlineData?.mimeType === "audio/mpeg")).toBe(false);
      expect(task).toContain("Welcome to Paris");
      if (scenario === "forbidden" || (scenario === "fallback" && decisions === 2)) {
        throw Object.assign(new Error("provider private-data responseJsonSchema"), {
          status: scenario === "forbidden" ? 403 : 400,
        });
      }
      if (scenario === "malformed" && decisions === 2) return { text: "{" };
      if (scenario === "wrong_count" && decisions === 2) return { text: JSON.stringify({ scenes: [] }) };
      if (decisions === 2 || (fallback && decisions === 3)) {
        return { text: JSON.stringify({ scenes: [visual] }) };
      }
      expect(parts.at(-2).inlineData.mimeType).toBe("image/png");
      if (scenario === "cancel") controller.abort();
      const approved = decisions === (fallback ? 5 : 4) && scenario !== "denied";
      return { text: JSON.stringify({ approved, feedback: approved ? "Good" : "Revise",
        changes: approved ? [] : [{ ...visual, motif: "sunrise", number: 1 }] }) };
    },
  } } as unknown as GoogleGenAI;
  let output = "";
  try {
    const job = executeGeminiChatLoop({
      clientCandidates: [model], modelCandidates: ["story-fixture"], baseGenerationConfig: {},
      baseInstruction: "Use the selected plugin.", targetAudioPath: source,
      initialContents: [{ role: "user", parts: [{ inlineData: { mimeType: "audio/mpeg", data: voice.toString("base64") } }] }],
      promptText: "Draw what I'm saying in this recording", interactionId: crypto.randomUUID(),
      signal: controller.signal, send(event) {
        if (event.type === "progress") progress.push(event.step);
        if (event.type === "tool_result") results.push(event.result);
        if (event.type === "text") text.push(event.text);
      },
    });
    if (["success", "local", "malformed", "fallback", "wrong_count"].includes(scenario)) {
      await job;
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ tool: name, success: true, sceneCount: 1 });
      output = join(process.cwd(), "uploads/video", String(results[0]!.videoFilename));
      expect(readFileSync(output).length).toBeGreaterThan(0);
      expect(text.join("")).toContain("Rendered and verified");
      expect(runs).toEqual(stages);
      expect(progress).toContain("Checking revised scenes");
      expect(JSON.parse(readFileSync(join(dir, "in/story.json"), "utf8")).scenes).toEqual([scene]);
    } else {
      if (scenario === "forbidden") {
        await expect(job).rejects.toThrow("Gemini could not process the storyboard request (403 responseJsonSchema).");
        expect(decisions).toBe(2);
      } else {
        await expect(job).rejects.toThrow();
      }
      expect(results).toEqual([]);
      expect(text).toEqual([]);
      const expected = {
        invalid: stages, forbidden: ["inspect"], cancel: ["inspect", "preview"],
        denied: ["inspect", "preview", "preview", "preview"],
      };
      expect(runs).toEqual(expected[scenario as keyof typeof expected]);
    }
    expect(JSON.parse(readFileSync(join(dir, "in/transcript.json"), "utf8"))[0]).toMatchObject({ start: 0, text: "Welcome to Paris" });
    expect(readFileSync(join(dir, "in/voice"))).toEqual(voice);
    expect(readFileSync(join(dir, "in/SKILL.md"), "utf8")).toContain("Narrated animation");
    expect(readFileSync(join(dir, "in/rules.md"), "utf8")).toContain("actual narration");
    expect(readFileSync(join(dir, "in/references/storyboard.md"), "utf8")).toContain("Storyboard format");
    expect(create).toHaveBeenCalledTimes(1);
    expect(kills).toBe(1);
  } finally {
    create.mockRestore();
    if (previous.key === undefined) delete process.env.E2B_API_KEY;
    else process.env.E2B_API_KEY = previous.key;
    if (previous.disabled === undefined) delete process.env.E2B_DISABLED;
    else process.env.E2B_DISABLED = previous.disabled;
    if (output) rmSync(output, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
};

test("the Worker ships the references and rejects broken timing", () => {
  expect(BUNDLED_PLUGIN_SKILLS["story-animation"]?.[0]?.references?.["storyboard.md"]).toContain("Storyboard format");
  expect(() => validateStoryboard({ scenes: [shot, scene] }, 2)).toThrow();
  expect(() => validateStoryboard({ scenes: [shot] }, 40)).toThrow();
});
test("time ranges span the recording and snap to speech without accumulating drift", () => {
  const ranges = speechWindows(133.720813, [4.996, 9.472, 12.491]);
  expect(ranges).toHaveLength(27);
  expect(ranges[0]).toEqual({ start: 0, end: 4.996 });
  expect(ranges[1]).toEqual({ start: 4.996, end: 9.472 });
  expect(ranges.at(-1)!.end).toBe(133.720813);
  for (const length of [1, 7.4, 7.5, 30, 133.720813, 180]) {
    const windows = speechWindows(length, []);
    validateStoryboard({ scenes: windows.map(({ start }) => ({ ...shot, start })) }, length);
  }
});
for (const scenario of ["success", "denied", "invalid", "cancel", "fallback", "malformed", "forbidden", "wrong_count"] as const) {
  test("one narration workspace with preview review and cleanup – " + scenario, () => harness(scenario));
}
test.if(Boolean(process.env.SIMPLECUT_TEST_MP3))("actual Python renderer and FFmpeg with synthetic MP3", () => harness("local"), 60000);
