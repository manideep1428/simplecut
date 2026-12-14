import { describe, expect, it, spyOn } from "bun:test";
import { GoogleGenAI } from "@google/genai/web";
import * as auth from "./auth-context";
import { geminiRoutes } from "./gemini-routes";
import * as studio from "./gemini-studio";
import * as vertex from "./gemini-veo-client";
import * as runtime from "./runtime-io";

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
  it("sends the original MP3 bytes and filename through the web SDK", async () => {
    const worker = spyOn(runtime, "isWorkersRuntime").mockReturnValue(true);
    const ai = spyOn(studio, "getGeminiClient").mockReturnValue(webClient());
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
      const res = await postAudio(audio);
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
