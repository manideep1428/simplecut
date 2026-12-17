import { describe, expect, it, spyOn } from "bun:test";
import { Hono } from "hono";
import { GoogleGenAI } from "@google/genai/web";
import * as auth from "./auth-context";
import { geminiRoutes, resolveChatSessionPriorHistory } from "./gemini-routes";
import { initAgentExtensions } from "./agent-plugins";
import { INSTALLED_PLUGINS } from "./plugins";
import * as studio from "./gemini-studio";
import * as vertex from "./gemini-veo-client";
import * as runtime from "./runtime-io";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getTool } from "./gemini-agent-workflow";
import * as convex from "./convex-client";
import * as storage from "./storage/provider";
import { mediaAndCaptionRoutes } from "./captions-routes";

const audio = Uint8Array.of(0x49, 0x44, 0x33, 0, 0xff, 0x80);
const filename = "Voice - Henry, sample.mp3";

function webClient() {
  // The Node and web entry points have distinct private SDK types.
  return new GoogleGenAI({ apiKey: "offline-test" }) as unknown as NonNullable<
    ReturnType<typeof studio.getGeminiClient>
  >;
}

function postAudio(body: Uint8Array, headers: Record<string, string> = {}) {
  return geminiRoutes.request("/files", {
    method: "POST",
    headers: {
      "content-type": "audio/mpeg",
      "x-file-name": encodeURIComponent(filename),
      ...headers,
    },
    body,
  });
}

describe("Gemini uploads on Cloudflare", () => {
  it("uses the prior MP3 and reference exactly once for a plugin follow-up after a failed review", async () => {
    initAgentExtensions({ plugins: INSTALLED_PLUGINS, skillsDir: join(import.meta.dir, "skills") });
    const id = "interaction-" + crypto.randomUUID();
    const video = Uint8Array.of(11, 12, 13, 14);
    const uploads = new Map([
      ["_attachments/owner/files/savedvoice", { bytes: audio, mime: "audio/mpeg" }],
      ["_attachments/owner/files/savedstyle", { bytes: video, mime: "video/mp4" }],
    ]);
    const bucket = {
      async get(key: string) {
        const item = uploads.get(key);
        return item && { body: new Response(item.bytes).body, size: item.bytes.length, httpMetadata: { contentType: item.mime } };
      },
      async put() { return {}; },
    };
    const historyTurns = [
      { role: "user", text: "Use this audio and the reference video" },
      { role: "model", text: "[Error: Gemini could not process the review request (403).]" },
    ];
    const text = "@2D Animations make into a 2d";
    const attachments = [{ name: "files/savedvoice" }, { name: "files/savedstyle" }];
    let calls = 0;
    const model = {
      files: { async get() { throw Object.assign(new Error("File expired"), { status: 404 }); } },
      models: {
        async *generateContentStream({ contents }: any) {
          if (!calls) {
            expect(contents).toHaveLength(3);
            expect(contents[0].parts[0].text).toBe(historyTurns[0]!.text);
            expect(contents[2].parts.map((part: any) => part.inlineData?.mimeType ?? part.text))
              .toEqual(["audio/mpeg", "video/mp4", text]);
          }
          const functionCall = calls++ === 0
            ? { name: "plan_edit", args: { steps: [{ tool: "render_2d_short", skills: [] }] } }
            : { name: "render_2d_short", args: { brief: "Animate the narration" } };
          yield { candidates: [{ content: { parts: [{ functionCall }] } }] };
        },
      },
    } as unknown as ReturnType<typeof webClient>;
    using identity = spyOn(auth, "getRequestUserContext").mockReturnValue({ userId: "owner" });
    using api = spyOn(studio, "getGeminiClient").mockReturnValue(model);
    using vertexClient = spyOn(vertex, "getGoogleGenAiClient").mockReturnValue(model);
    using project = spyOn(convex, "convexGetProjectOwner").mockResolvedValue("owner");
    using sync = spyOn(convex, "syncTransformJobToConvex").mockResolvedValue(undefined);
    using cdn = spyOn(convex, "syncCdnMediaToConvex").mockResolvedValue({ ok: true });
    using store = spyOn(storage, "getStorageProvider").mockReturnValue(new storage.LocalStorageProvider());
    const paths: string[] = [];
    using render = spyOn(getTool("render_2d_short")!, "execute").mockImplementation(async (_, ctx) => {
      const videoFilename = ctx.recordId + ".mp4";
      const output = join(ctx.videoDir, videoFilename);
      paths.push(ctx.targetAudioPath!, ctx.targetVideoPath!, output);
      expect(new Uint8Array(readFileSync(ctx.targetAudioPath!))).toEqual(audio);
      expect(new Uint8Array(readFileSync(ctx.targetVideoPath!))).toEqual(video);
      writeFileSync(output, video);
      return { success: true, videoFilename, message: "Saved animation" };
    });
    const run = () => runtime.withWorkerBindings({ MEDIA_BUCKET: bucket }, async () => {
      const response = await geminiRoutes.request("/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, attachments, historyTurns, previousInteractionId: id, thinkingLevel: "low", projectId: "p1" }),
      });
      return { status: response.status, body: await response.text() };
    });
    try {
      expect((await run()).body).toContain('"type":"done"');
      expect(render).toHaveBeenCalledTimes(1);
      const session = { previousInteractionId: id, projectId: "p1", ownerId: "owner" };
      expect(JSON.stringify(resolveChatSessionPriorHistory(session))).toContain("Saved animation");
      expect(JSON.stringify(resolveChatSessionPriorHistory(session))).not.toContain("inlineData");
      expect(resolveChatSessionPriorHistory({ ...session, projectId: "p2" })).toEqual([]);
      expect(resolveChatSessionPriorHistory({ ...session, ownerId: "other" })).toEqual([]);
      expect(resolveChatSessionPriorHistory({ ...session, historyTurns: [] })).toEqual([]);
      expect(resolveChatSessionPriorHistory({ ...session, historyTurns: [{ role: "user", text: "Updated" }] }))
        .toEqual([{ role: "user", parts: [{ text: "Updated" }] }]);
      identity.mockReturnValue({ userId: "other" });
      project.mockResolvedValue("other");
      expect((await run()).status).toBe(409);
      expect(render).toHaveBeenCalledTimes(1);
    } finally {
      for (const path of paths) if (path && existsSync(path)) unlinkSync(path);
    }
  });

  it("previews a saved Files API upload from the owner's storage without calling Google", async () => {
    const owner = spyOn(auth, "getRequestUserContext").mockReturnValue({ userId: "owner" });
    const network = spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected network request"));
    const bucket = {
      async get(key: string) {
        return key === "_attachments/owner/files/voice"
          ? { body: new Response(audio).body, size: audio.length, httpMetadata: { contentType: "audio/mpeg" } }
          : null;
      },
    };
    const preview = () => runtime.withWorkerBindings({ MEDIA_BUCKET: bucket }, () =>
      geminiRoutes.request("/files/content?source=upload&name=files%2Fvoice"));
    try {
      const result = await preview();
      expect(result.status).toBe(200);
      expect(result.headers.get("content-type")).toBe("audio/mpeg");
      expect(result.headers.get("cache-control")).toContain("no-store");
      expect(new Uint8Array(await result.arrayBuffer())).toEqual(audio);
      owner.mockReturnValue({ userId: "other" });
      expect((await preview()).status).toBe(404);
      owner.mockReturnValue({});
      expect((await preview()).status).toBe(401);
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
      owner.mockRestore();
    }
  });

  it("serves saved edit ranges via the local origin only for their owner", async () => {
    const provider = new storage.BunnyStorageProvider({
      storageZone: "fixture", accessKey: "test", cdnUrl: "https://example.invalid",
    });
    using source = spyOn(storage, "getStorageProvider").mockReturnValue(provider);
    using identity = spyOn(auth, "getRequestUserContext").mockReturnValue({ userId: "other" });
    using read = spyOn(provider, "getObjectResponse").mockImplementation(async () => new Response("abc", {
      status: 206, headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-2/6" },
    }));
    const api = new Hono().route("/api", mediaAndCaptionRoutes);
    const key = "users/owner/projects/proj/edits/neon_1234-ab/animation.mp4";
    const play = () => api.request("/api/media/cdn/" + key, { headers: { Range: "bytes=0-2" } });
    expect((await play()).status).toBe(404);
    expect(read).not.toHaveBeenCalled();
    identity.mockReturnValue({ userId: "owner" });
    const response = await play();
    expect(read).toHaveBeenCalledWith(key, "bytes=0-2");
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 0-2/6");
    expect(await response.text()).toBe("abc");
  });

  it("restores the right MP3 for tools, saves output and plays it on a separate authorized request", async () => {
    const name = "files/voice";
    const objects = new Map<string, Uint8Array>([["_attachments/owner/" + name, audio]]);
    const bucket = {
      async get(key: string) {
        const data = objects.get(key);
        return data && { body: new Response(data).body, size: data.length, httpMetadata: { contentType: "audio/wav" } };
      },
      async put(key: string, data: Uint8Array) { objects.set(key, data); return {}; },
    };
    const model = {
      files: { get: async () => ({ displayName: filename, state: "ACTIVE", mimeType: "audio/mpeg", uri: "https://example.test/voice" }) },
      models: {
        async *generateContentStream() {
          const part = [
            { functionCall: { name: "plan_edit", args: { steps: [{ tool: "caption", skills: [] }] } } },
            { functionCall: { name: "caption", args: {} } },
            { text: "Caption cues prepared." },
          ][round++];
          yield { candidates: [{ content: { parts: [part] } }] };
        },
      },
    } as unknown as ReturnType<typeof webClient>;
    let round = 0;
    let source = "";
    let output = "";
    const identity = spyOn(auth, "getRequestUserContext").mockReturnValue({ userId: "owner" });
    const mocks = [
      identity,
      spyOn(runtime, "isWorkersRuntime").mockReturnValue(true),
      spyOn(studio, "hasGeminiCredentials").mockReturnValue(true),
      spyOn(studio, "getGeminiClient").mockReturnValue(model),
      spyOn(vertex, "getServiceAccountPath").mockReturnValue(null),
      spyOn(vertex, "getGoogleGenAiClient").mockReturnValue(model),
      spyOn(convex, "convexGetProjectOwner").mockResolvedValue("owner"),
      spyOn(convex, "syncTransformJobToConvex").mockResolvedValue(undefined),
      spyOn(convex, "syncCdnMediaToConvex").mockResolvedValue({ ok: true }),
      spyOn(storage, "getStorageProvider").mockReturnValue(new storage.LocalStorageProvider()),
      spyOn(getTool("caption")!, "execute").mockImplementation(async (_, context) => {
        source = context.targetAudioPath!;
        expect(context.targetVideoPath).toBeUndefined();
        expect(new Uint8Array(readFileSync(source))).toEqual(audio);
        const audioFilename = context.recordId + ".wav";
        output = join(context.audioDir, audioFilename);
        writeFileSync(output, "rendered");
        return { success: true, captions: [{ text: "Hi" }], audioFilename, audioUrl: "/api/stream/audio/" + audioFilename };
      }),
    ];
    const worker = <T>(run: () => T) => runtime.withWorkerBindings({ MEDIA_BUCKET: bucket }, run);
    try {
      const sse = await worker(async () => (await geminiRoutes.request("/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Transcribe this", attachments: [{ name }], thinkingLevel: "low", projectId: "p1" }),
      })).text());
      expect(sse).toContain('"type":"done"');
      const key = [...objects.keys()].find(key => key.startsWith("users/owner/projects/p1/edits/"));
      expect(key).toBeDefined();
      expect(sse).toContain("/api/media/cdn/" + key);
      unlinkSync(output);
      const api = new Hono().route("/api", mediaAndCaptionRoutes);
      const play = () => worker(() => api.request("/api/media/cdn/" + key));
      expect(await (await play()).text()).toBe("rendered");
      identity.mockReturnValue({ userId: "other" });
      expect((await play()).status).toBe(404);
    } finally {
      for (const mock of mocks) mock.mockRestore();
      for (const path of [source, output]) if (path && existsSync(path)) unlinkSync(path);
    }
  });

  it("sends the original MP3 bytes and filename through the web SDK", async () => {
    const worker = spyOn(runtime, "isWorkersRuntime").mockReturnValue(true);
    const ai = spyOn(studio, "getGeminiClient").mockReturnValue(webClient());
    const owner = spyOn(auth, "getRequestUserContext").mockReturnValue({ userId: "upload-user" });
    const stored = new Map<string, Uint8Array>();
    const bucket = {
      async put(key: string, body: ReadableStream<Uint8Array>) {
        stored.set(key, new Uint8Array(await new Response(body).arrayBuffer()));
        return {};
      },
    };
    const file = {
      name: "files/testaudio",
      uri: "https://example.test/files/testaudio",
      mimeType: "audio/mpeg",
      state: "ACTIVE",
    };
    const requests: Request[] = [];
    const network = spyOn(globalThis, "fetch").mockImplementation((async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      if (request.headers.get("x-goog-upload-command") === "start") {
        return new Response(null, {
          headers: { "x-goog-upload-url": "https://example.test/upload" },
        });
      }
      return Response.json({ file }, { headers: { "x-goog-upload-status": "final" } });
    }) as typeof fetch);
    try {
      const res = await runtime.withWorkerBindings({ MEDIA_BUCKET: bucket }, () => postAudio(audio));
      expect(stored.get("_attachments/upload-user/" + file.name)).toEqual(audio);
      expect(await res.json()).toEqual(file);
      expect(res.status).toBe(200);
      expect(requests).toHaveLength(2);
      const [start, finish] = requests;
      expect(start!.headers.get("x-goog-upload-header-content-type")).toBe("audio/mpeg");
      expect(start!.headers.get("x-goog-upload-header-content-length")).toBe(String(audio.length));
      expect(await start!.json()).toMatchObject({ file: { displayName: filename } });
      expect(finish!.headers.get("x-goog-upload-command")).toBe("upload, finalize");
      expect(new Uint8Array(await finish!.arrayBuffer())).toEqual(audio);
    } finally {
      network.mockRestore();
      owner.mockRestore();
      ai.mockRestore();
      worker.mockRestore();
    }
  });

  it("rejects empty, oversized, and unsupported files before contacting Gemini", async () => {
    const worker = spyOn(runtime, "isWorkersRuntime").mockReturnValue(true);
    const client = webClient();
    const upload = spyOn(client.files, "upload").mockRejectedValue(new Error("Unexpected upload"));
    const ai = spyOn(studio, "getGeminiClient").mockReturnValue(client);
    try {
      expect((await postAudio(new Uint8Array())).status).toBe(400);
      expect((await postAudio(audio, { "content-length": String(studio.GEMINI_MAX_FILE_BYTES + 1) })).status).toBe(413);
      expect((await postAudio(audio, { "content-type": "application/octet-stream" })).status).toBe(415);
      expect(upload).not.toHaveBeenCalled();
    } finally {
      upload.mockRestore();
      ai.mockRestore();
      worker.mockRestore();
    }
  });

  it("stores the original bytes under the owner's key when Vertex needs the fallback", async () => {
    const client = webClient();
    const mocks = [
      spyOn(runtime, "isWorkersRuntime").mockReturnValue(true),
      spyOn(auth, "getRequestUserContext").mockReturnValue({ userId: "upload-user" }),
      spyOn(studio, "getGeminiClient").mockReturnValue(client),
      spyOn(client.files, "upload").mockRejectedValue(Object.assign(new Error("Unavailable"), { status: 503 })),
      spyOn(vertex, "getServiceAccountPath").mockReturnValue("offline-test"),
      spyOn(vertex, "getGoogleGenAiClient").mockReturnValue(client),
    ];
    const writes: Array<{ key: string; data: Uint8Array; contentType: string }> = [];
    const bucket = {
      async put(key: string, data: ArrayBuffer, options: { httpMetadata: { contentType: string } }) {
        writes.push({ key, data: new Uint8Array(data), contentType: options.httpMetadata.contentType });
        return {};
      },
    };
    try {
      const res = await runtime.withWorkerBindings({ MEDIA_BUCKET: bucket }, () => postAudio(audio));
      expect(res.status).toBe(200);
      const info = await res.json() as { name: string };
      expect(info.name).toMatch(/^bavk-files\/audio\/.+\.mp3$/);
      expect(writes).toEqual([{
        key: `_attachments/upload-user/${info.name}`,
        data: audio,
        contentType: "audio/mpeg",
      }]);
    } finally {
      for (const mock of mocks) mock.mockRestore();
    }
  });
});
