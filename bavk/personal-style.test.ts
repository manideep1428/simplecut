import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { join } from "node:path";
import type { Content, GoogleGenAI, Part } from "@google/genai";
import { z } from "zod";
import { initAgentExtensions } from "./agent-plugins";
import { INSTALLED_PLUGINS } from "./plugins";
import * as auth from "./auth-context";
import * as convex from "./convex-client";
import * as runtime from "./runtime-io";
import * as studio from "./gemini-studio";
import * as vertex from "./gemini-veo-client";
import { createDecisionRunner } from "./gemini-decision";
import { executeReservedWorkflow, geminiRoutes, resolveChatSessionPriorHistory } from "./gemini-routes";
import { REFERENCE_VIDEO_EDIT_PROMPT } from "./prompt";

const saved = {
  ownerId: "alice", skillId: "style-1", name: "My style", isActive: false,
  description: "One creator's preferences", instructions: "Teal captions. @2d-animations",
  triggers: [], updatedAt: 0,
};
const once = { name: "One-off reference", instructions: "Amber captions" };
const project = { projectId: "p", ownerId: saved.ownerId };

function post(body: object, path = "/chat", accept = "application/json") {
  return geminiRoutes.request(path, {
    method: "POST", headers: { "content-type": "application/json", accept },
    body: JSON.stringify({
      projectId: project.projectId, text: "How should I edit this?", attachments: [],
      thinkingLevel: "low", ...body,
    }),
  });
}

describe("personal style selection", () => {
  const requests: { contents: Content[]; config: { systemInstruction: string } }[] = [];
  const rounds: Part[] = [];
  beforeEach(() => {
    initAgentExtensions({ plugins: INSTALLED_PLUGINS, skillsDir: join(import.meta.dir, "skills") });
    requests.length = 0;
    rounds.length = 0;
    const client = {
      models: {
        async *generateContentStream(request: typeof requests[number]) {
          requests.push(structuredClone({ contents: request.contents, config: { systemInstruction: request.config.systemInstruction } }));
          const functionCall = { name: "reply_without_edit", args: { reason: "question", message: "Try tighter cuts." } };
          yield { candidates: [{ content: { parts: [rounds.shift() ?? { functionCall }] } }] };
        },
      },
    } as unknown as GoogleGenAI;
    spyOn(studio, "hasGeminiCredentials").mockReturnValue(true);
    spyOn(studio, "getGeminiClient").mockReturnValue(client);
    spyOn(vertex, "getGoogleGenAiClient").mockReturnValue(client);
    spyOn(auth, "getRequestUserContext").mockReturnValue({ userId: saved.ownerId, authToken: "session" });
    spyOn(convex, "convexGetProjectOwner").mockResolvedValue(saved.ownerId);
    spyOn(convex, "convexListMediaRecords").mockResolvedValue([]);
    spyOn(convex, "convexListProjectMediaJobs").mockResolvedValue([]);
  });
  afterEach(() => mock.restore());

  test("chooses an inactive saved style by owner and ID, only on the requested turn", async () => {
    const lookup = spyOn(convex, "convexGetUserSkill").mockResolvedValue(saved);
    const previousInteractionId = crypto.randomUUID();
    const userSkill = { skillId: saved.skillId, ...once };
    const stream = await post({ text: "How about @my-style?", previousInteractionId, usePersonalStyle: true, userSkill });
    expect(await stream.text()).toContain('"type":"done"');
    expect(lookup).toHaveBeenCalledWith("session", saved.skillId);
    const first = requests[0]!;
    expect(first.contents.at(-1)?.parts?.[0]?.text).toContain(saved.instructions);
    expect(JSON.stringify(first)).not.toContain(once.instructions);
    expect(first.config.systemInstruction).not.toContain(saved.instructions);
    expect(first.config.systemInstruction).not.toContain("Explicit user plugin choices");
    expect(JSON.stringify(resolveChatSessionPriorHistory({ ...project, previousInteractionId }))).not.toContain(saved.instructions);
    for (const fields of [{}, { userSkill }, { userSkill, usePersonalStyle: false }, { usePersonalStyle: true }]) {
      expect(await (await post({ previousInteractionId, ...fields })).text()).toContain('"type":"done"');
      expect(JSON.stringify(requests.at(-1))).not.toContain(saved.instructions);
    }
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  test("adds the reference-video directive only when the selected style has reference videos", async () => {
    spyOn(convex, "convexGetUserSkill").mockResolvedValue({
      ...saved,
      sourceVideos: [{
        storageKey: "users/alice/onboarding/style-samples/a.mp4",
        fileName: "a.mp4",
        mimeType: "video/mp4",
        sizeBytes: 1024,
        cdnUrl: "https://cdn.example.test/a.mp4",
      }],
    });
    const savedResponse = await post({
      text: "Make the next cut match @my-style.",
      usePersonalStyle: true,
      userSkill: { skillId: saved.skillId },
    });
    expect(await savedResponse.text()).toContain('"type":"done"');
    const savedTurn = requests.at(-1)!.contents.at(-1)?.parts?.[0]?.text ?? "";
    expect(savedTurn).toContain(REFERENCE_VIDEO_EDIT_PROMPT);
    expect(requests.at(-1)!.config.systemInstruction).not.toContain(REFERENCE_VIDEO_EDIT_PROMPT);
    expect(savedTurn).not.toContain("storageKey");
    expect(savedTurn).not.toContain("a.mp4");
    expect(savedTurn).not.toContain("cdn.example.test");

    const onceResponse = await post({
      text: "Try this with my upload.",
      usePersonalStyle: true,
      userSkill: { ...once, hasReferenceVideo: true },
    });
    expect(await onceResponse.text()).toContain('"type":"done"');
    expect(requests.at(-1)!.contents.at(-1)?.parts?.[0]?.text).toContain(REFERENCE_VIDEO_EDIT_PROMPT);

    await post({ text: "Use the style without a reference.", usePersonalStyle: true, userSkill: once });
    expect(requests.at(-1)!.contents.at(-1)?.parts?.[0]?.text).not.toContain(REFERENCE_VIDEO_EDIT_PROMPT);
  });

  test("a one-off style works with a real plugin mention and does not activate a saved style", async () => {
    const lookup = spyOn(convex, "convexGetUserSkill").mockResolvedValue(saved);
    const response = await post({ text: "How does @audio-mix work?", usePersonalStyle: true, userSkill: once });
    expect(await response.text()).toContain('"type":"done"');
    expect(lookup).not.toHaveBeenCalled();
    expect(requests[0]!.contents[0]?.parts?.[0]?.text).toContain(once.instructions);
    expect(requests[0]!.config.systemInstruction).toContain("Explicit user plugin choices");
    expect(requests[0]!.config.systemInstruction).not.toContain(once.instructions);
  });

  test("missing or foreign styles cannot fall back to submitted instructions or enqueue a job", async () => {
    const lookup = spyOn(convex, "convexGetUserSkill").mockResolvedValue(null);
    const reserve = spyOn(convex, "convexStartEditJob").mockRejectedValue(new Error("unexpected enqueue"));
    const body = { usePersonalStyle: true, userSkill: { skillId: saved.skillId, ...once } };
    expect((await post(body)).status).toBe(409);
    lookup.mockResolvedValue({ ...saved, ownerId: "bob" });
    expect((await post(body, "/edit-jobs/start")).status).toBe(409);
    lookup.mockRejectedValue(new Error("offline"));
    expect((await post(body)).status).toBe(503);
    expect((await post({ userSkill: { skillId: "", ...once }, usePersonalStyle: true })).status).toBe(400);
    expect(reserve).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  test("local edits keep the style through planning, execution and reply, outside job progress and history", async () => {
    const jobId = crypto.randomUUID();
    const previousInteractionId = crypto.randomUUID();
    const tool = "open_studio_editor";
    rounds.push(
      { functionCall: { name: "plan_edit", args: { steps: [{ tool, skills: [] }] } } },
      { functionCall: { name: tool, args: {} } },
      { text: "Studio is open." },
    );
    spyOn(convex, "convexStartEditJob").mockResolvedValue({
      created: true, job: { ...project, jobId, status: "queued" },
    });
    spyOn(convex, "syncTransformJobToConvex").mockResolvedValue();
    spyOn(convex, "convexUpdateEditJob").mockResolvedValue({ jobId, stopped: false });
    const response = await post({
      jobId, previousInteractionId, usePersonalStyle: true, userSkill: once, text: "Open Studio.",
    }, "/edit-jobs/start", "text/event-stream");
    const stream = await response.text();
    expect(stream).toContain('"type":"done"');
    expect(stream).not.toContain(once.instructions);
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(request.contents[0]?.parts?.[0]?.text).toContain(once.instructions);
      expect(request.config.systemInstruction).not.toContain(once.instructions);
    }
    expect(JSON.stringify(resolveChatSessionPriorHistory({ ...project, previousInteractionId }))).not.toContain(once.instructions);
  });

  for (const [kind, userSkill, expected] of [
    ["saved", { skillId: saved.skillId }, saved.instructions],
    ["one-off", once, once.instructions],
  ] as const) {
    test(kind + " guidance survives durable retries without embedding tokens or looking up the style again", async () => {
      spyOn(runtime, "isWorkersRuntime").mockReturnValue(true);
      const lookup = spyOn(convex, "convexGetUserSkill").mockResolvedValue(saved);
      const jobId = crypto.randomUUID();
      const reserve = spyOn(convex, "convexStartEditJob").mockResolvedValue({
        created: false, job: { ...project, jobId, status: "running" },
      });
      const response = await post({ jobId, userSkill, usePersonalStyle: true }, "/edit-jobs/start");
      expect(response.status).toBe(200);
      const { workflowInput, workerKey } = reserve.mock.calls[0]![1];
      expect(workflowInput).toContain(expected);
      expect(workflowInput).not.toContain('"session"');
      expect(workflowInput).not.toContain('"userSkill"');
      lookup.mockRejectedValue(new Error("session expired"));
      spyOn(convex, "takeEditWorkflowInput").mockResolvedValue(workflowInput!);
      const update = spyOn(convex, "convexUpdateEditJob").mockResolvedValue({ jobId, stopped: false });
      await executeReservedWorkflow({ jobId, workerKey }, 2);
      expect(update.mock.calls.at(-1)?.[0].status).toBe("completed");
      expect(requests[0]?.contents.at(-1)?.parts?.[0]?.text).toContain(expected);
      expect(lookup).toHaveBeenCalledTimes(kind === "saved" ? 1 : 0);
    });
  }
});

test("animation decisions receive style guidance as user data only for storyboard and review", async () => {
  const calls: { contents: Content[]; config: { systemInstruction: string } }[] = [];
  const client = { models: { async generateContent(request: typeof calls[number]) {
    calls.push(request);
    return { text: '{"ok":true}' };
  } } } as unknown as GoogleGenAI;
  const decide = createDecisionRunner({
    client, model: "test", signal: new AbortController().signal, recordId: "test",
    instructions: "Return JSON", personalStyle: once.instructions, audio: async () => ({ text: "speech" }),
  });
  for (const stage of ["transcript", "storyboard", "review"] as const) {
    await decide({ stage, task: stage, schema: z.object({ ok: z.boolean() }) });
    const request = calls.at(-1)!;
    expect(JSON.stringify(request.contents).includes(once.instructions)).toBe(stage !== "transcript");
    expect(request.config.systemInstruction).not.toContain(once.instructions);
  }
});
