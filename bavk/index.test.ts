import * as convex from "./convex-client";
import * as studioClient from "./gemini-studio";
import * as vertexClient from "./gemini-veo-client";
import { getTranscriptionProvider } from "./transcribe-service";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, spyOn } from "bun:test";
import { Sandbox } from "e2b";
import server from "./index.ts";
import { getSkill, matchSkillsByTrigger } from "./agent-skills.ts";
import {
  parseCaptionActionsHeuristically,
  resolveCaptionSkillArchetype,
} from "./captions-routes.ts";
import { parseEffectAiActionsHeuristically } from "./effects-routes.ts";
import {
  type CaptionResult, type MusicResult, type RemoveAudioResult, type WorkflowResponse,
  applyTimelineEffectTool,
  buildFfmpegTransformPlan,
  captionTool,
  editTimelineTimingTool,
  getNeonToolBundle,
  honoTransformTool,
  listAvailableEffectsTool,
  openLivePreviewTool,
  openStudioEditorTool,
  planAgentToolCall,
  soundEffectsTool,
  styleCaptionsTool,
  undoLastEditTool,
  veoGenerateTool,
} from "./gemini-agent-workflow.ts";
import {
  buildOpenverseAudioSearchUrl,
  isAllowedAudioStreamUrl,
  searchOpenverseAudio,
} from "./openverse-routes.ts";
import { getStorageProvider } from "./storage/provider.ts";
import {
  getE2BConfig,
  runMediaTaskInE2B,
} from "./plugins/e2b-sandbox/index.ts";
import {
  buildOmniVideoCreatePayload,
  computeVideoSegmentPlan,
  decideVideoPipeline,
  generateVeoVideo,
  getServiceAccountPath,
  isGenerativeVideoEditPrompt,
  type OmniProgressEvent,
} from "./gemini-veo-client.ts";

type UploadedMedia = { mimeType: string; size: number; streamUrl: string; downloadUrl: string };

// These route tests exercise handler behavior after authentication. Keep
// unauthenticated requests and ownership tests on the real app directly.
async function fetchAsEditor(request: Request) {
  const old = process.env.BAVK_INTERNAL_SECRET;
  process.env.BAVK_INTERNAL_SECRET = "test-editor-session";
  try {
    request.headers.set("x-bavk-internal-secret", "test-editor-session");
    request.headers.set("x-workos-user-id", "test-editor");
    return await server.fetch(request);
  } finally {
    if (old === undefined) delete process.env.BAVK_INTERNAL_SECRET;
    else process.env.BAVK_INTERNAL_SECRET = old;
  }
}

// Muting requires a selected video. Keep media execution local to the test
// by substituting the E2B process, just as for the transform route.
async function requestMutedVideo(path: string) {
  const previous = { ...process.env };
  process.env.E2B_API_KEY = "test-mute";
  process.env.MEDIA_EDIT_MODE = "e2b";
  delete process.env.E2B_DISABLED;
  const commands: string[] = [];
  const create = spyOn(Sandbox, "create").mockImplementation(async () => ({
    sandboxId: "test-mute",
    files: {
      write: async () => {},
      read: async () => new Response(Uint8Array.of(9, 8, 7)).body,
    },
    commands: {
      run: async (command: string) => {
        commands.push(command);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    },
    kill: async () => {},
  } as unknown as Sandbox));
  try {
    const data = new FormData();
    data.set("video", new File(["clip"], "clip.mp4", { type: "video/mp4" }));
    data.set("prompt", "Remove audio and mute this video completely");
    data.set("mode", "remove_audio");
    const response = await fetchAsEditor(new Request("http://localhost:3000" + path, {
      method: "POST", body: data,
    }));
    expect(commands.join(" ")).toContain("-map 0:v:0");
    return response;
  } finally {
    create.mockRestore();
    for (const key of ["E2B_API_KEY", "MEDIA_EDIT_MODE", "E2B_DISABLED"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

describe("Hono Media Backend Tests", () => {
  it("GET /api/health should return ok status", async () => {
    const res = await server.fetch(new Request("http://localhost:3000/api/health"));
    expect(res.status).toBe(200);
    const body = await res.json() as { status: string; runtime: string };
    expect(body.status).toBe("ok");
    expect(body.runtime).toContain("Bun");
  });

  it("POST /api/upload should validate missing files", async () => {
    const formData = new FormData();
    formData.append("title", "Empty Title");

    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/upload", {
        method: "POST",
        body: formData,
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json() as { success: boolean };
    expect(body.success).toBe(false);
  });

  it("POST /api/upload should accept video, audio, and basic inputs", async () => {
    const formData = new FormData();
    formData.append("title", "Test Podcast Clip");
    formData.append("description", "A sample video and audio clip");
    formData.append("metadata", JSON.stringify({ category: "tech", author: "Antigravity" }));

    // Mock video file
    const fakeVideoBytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const videoFile = new File([fakeVideoBytes], "sample.mp4", { type: "video/mp4" });
    formData.append("video", videoFile);

    // Mock audio file
    const fakeAudioBytes = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00, 0x00, 0x00]);
    const audioFile = new File([fakeAudioBytes], "sample.mp3", { type: "audio/mpeg" });
    formData.append("audio", audioFile);

    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/upload", {
        method: "POST",
        body: formData,
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json() as { success: boolean; data: { title: string; video: UploadedMedia; audio: UploadedMedia } };
    expect(body.success).toBe(true);
    expect(body.data.title).toBe("Test Podcast Clip");
    expect(body.data.video).toBeDefined();
    expect(body.data.video.mimeType).toBe("video/mp4");
    expect(body.data.video.size).toBe(fakeVideoBytes.length);
    expect(body.data.audio).toBeDefined();
    expect(body.data.audio.mimeType).toBe("audio/mpeg");
    expect(body.data.audio.size).toBe(fakeAudioBytes.length);

    // Test Streaming Route: Full Video (200 OK)
    const streamVideoRes = await fetchAsEditor(
      new Request(`http://localhost:3000${body.data.video.streamUrl}`)
    );
    expect(streamVideoRes.status).toBe(200);
    expect(streamVideoRes.headers.get("Content-Type")).toBe("video/mp4");
    expect(streamVideoRes.headers.get("Accept-Ranges")).toBe("bytes");
    const videoData = new Uint8Array(await streamVideoRes.arrayBuffer());
    expect(videoData.length).toBe(fakeVideoBytes.length);

    // Test Streaming Route: HTTP Range Partial Content (206 Partial Content)
    const rangeRes = await fetchAsEditor(
      new Request(`http://localhost:3000${body.data.video.streamUrl}`, {
        headers: { Range: "bytes=0-3" },
      })
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("Content-Range")).toBe(`bytes 0-3/${fakeVideoBytes.length}`);
    expect(rangeRes.headers.get("Content-Length")).toBe("4");
    const chunkData = new Uint8Array(await rangeRes.arrayBuffer());
    expect(chunkData.length).toBe(4);
    expect(chunkData[0]).toBe(fakeVideoBytes[0]);

    // Test Streaming Route: Full Audio (200 OK)
    const streamAudioRes = await fetchAsEditor(
      new Request(`http://localhost:3000${body.data.audio.streamUrl}`)
    );
    expect(streamAudioRes.status).toBe(200);
    expect(streamAudioRes.headers.get("Content-Type")).toBe("audio/mpeg");

    // Test Download Route
    const downloadRes = await fetchAsEditor(
      new Request(`http://localhost:3000${body.data.video.downloadUrl}`)
    );
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get("Content-Disposition")).toContain("attachment; filename=");

    // Test List Route
    const listRes = await fetchAsEditor(new Request("http://localhost:3000/api/list"));
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json() as { success: boolean; count: number };
    expect(listBody.success).toBe(true);
    expect(listBody.count).toBeGreaterThan(0);
  });

  it("POST /api/transform returns the artifact rendered in E2B", async () => {
    const formData = new FormData();
    formData.append("title", "Clip Trim");
    formData.append("prompt", "Trim from 0s to 1s");
    formData.append("mode", "transform");

    const fakeVideoBytes = new Uint8Array([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]);
    formData.append("video", new File([fakeVideoBytes], "night_scene.mp4", { type: "video/mp4" }));

    const originalKey = process.env.E2B_API_KEY;
    const originalDisabled = process.env.E2B_DISABLED;
    const originalMode = process.env.MEDIA_EDIT_MODE;
    process.env.E2B_API_KEY = "e2b_test_key";
    process.env.MEDIA_EDIT_MODE = "e2b";
    delete process.env.E2B_DISABLED;
    const editedBytes = Uint8Array.of(9, 8, 7, 6);
    const staged: string[] = [];
    const commands: string[] = [];
    let killed = false;
    const create = spyOn(Sandbox, "create").mockImplementation(async () => ({
      sandboxId: "test-transform",
      files: {
        write: async (path: string) => { staged.push(path); },
        read: async (path: string) => {
          expect(path).toBe("/workspace/out/output.mp4");
          return new Response(editedBytes).body;
        },
      },
      commands: {
        run: async (command: string) => {
          commands.push(command);
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
      kill: async () => { killed = true; },
    } as unknown as Sandbox));
    try {
      const request = new Request("http://localhost:3000/api/transform", {
        method: "POST",
        body: formData,
      });
      const res = await fetchAsEditor(request);
      expect(res.status).toBe(200);
      const body = await res.json() as { success: boolean; mode: string; data: { streamUrl: string } };
      expect(body.success).toBe(true);
      expect(body.mode).toBe("hono_direct");
      expect(body.data.streamUrl).toStartWith("/api/stream/video/edit_");
      expect(staged).toEqual(["/workspace/in/input"]);
      expect(commands.at(-1)).toContain("-ss 0 -to 1");
      expect(killed).toBe(true);
      const stream = await fetchAsEditor(new Request("http://localhost:3000" + body.data.streamUrl));
      expect(new Uint8Array(await stream.arrayBuffer())).toEqual(editedBytes);
    } finally {
      create.mockRestore();
      if (originalKey === undefined) delete process.env.E2B_API_KEY;
      else process.env.E2B_API_KEY = originalKey;
      if (originalDisabled === undefined) delete process.env.E2B_DISABLED;
      else process.env.E2B_DISABLED = originalDisabled;
      if (originalMode === undefined) delete process.env.MEDIA_EDIT_MODE;
      else process.env.MEDIA_EDIT_MODE = originalMode;
    }
  });

  it("POST /api/transform with faceswap prompt SHOULD start Colab / Python pipeline", async () => {
    const formData = new FormData();
    formData.append("title", "Face Swap Test");
    formData.append("prompt", "Please perform faceswap with character and apply depth mask");

    const fakeVideoBytes = new Uint8Array([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]);
    formData.append("video", new File([fakeVideoBytes], "face_clip.mp4", { type: "video/mp4" }));

    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/transform", {
        method: "POST",
        body: formData,
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { success: boolean; mode: string; isFaceswap: boolean; pyStarted: boolean; colabStarted: boolean; jobId: string };
    expect(body.success).toBe(true);
    expect(body.mode).toBe("colab_faceswap");
    expect(body.isFaceswap).toBe(true);
    expect(body.pyStarted).toBe(true); // Python pipeline started!
    expect(body.colabStarted).toBe(true); // Colab started!
    expect(body.jobId).toBeDefined();

    // Verify job status endpoint
    const jobRes = await fetchAsEditor(
      new Request(`http://localhost:3000/api/transform/jobs/${body.jobId}`)
    );
    expect(jobRes.status).toBe(200);
    const jobBody = await jobRes.json() as { success: boolean; job: { id: string; type: string; pyStarted: boolean } };
    expect(jobBody.success).toBe(true);
    expect(jobBody.job.id).toBe(body.jobId);
    expect(jobBody.job.type).toBe("faceswap");
    expect(jobBody.job.pyStarted).toBe(true);
  });

  it("POST /api/transform with Veo video generation prompt should route to Veo via Gemini Agent", async () => {
    const formData = new FormData();
    formData.append("title", "Veo AI Generation");
    formData.append("prompt", "Generate a cinematic video of mountains at golden hour with drone shot using Veo");

    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/transform", {
        method: "POST",
        body: formData,
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { success: boolean; mode: string; decision: string; veoStarted: boolean; pyStarted: boolean; colabStarted: boolean; model: string; data: { streamUrl: string; downloadUrl: string } };
    expect(body.success).toBe(true);
    expect(body.mode).toBe("veo_generate");
    expect(body.decision).toBe("veo");
    expect(body.veoStarted).toBe(true);
    expect(body.pyStarted).toBe(false);
    expect(body.colabStarted).toBe(false);
    expect(body.model).toBe("gemini-omni-1.2-flash");
    expect(body.data.streamUrl).toContain("/api/stream/video/veo_");
    expect(body.data.downloadUrl).toContain("/api/download/video/veo_");
  }, 15000);

  it("GET /api/workflow/tools should return registered Agent tools", async () => {
    const res = await fetchAsEditor(new Request("http://localhost:3000/api/workflow/tools"));
    expect(res.status).toBe(200);
    const body = await res.json() as { success: boolean; count: number; tools: { name: string }[] };
    expect(body.success).toBe(true);
    expect(body.count).toBeGreaterThanOrEqual(3);
    const toolNames = body.tools.map((t) => t.name);
    expect(toolNames).toContain("face_swap");
    expect(toolNames).toContain("veo_video_generate");
    expect(toolNames).toContain("hono_media_transform");
  });

  it("POST /api/workflow/agent should execute face_swap tool and return masked video", async () => {
    const payload = {
      prompt: "Execute faceswap and extract human depth mask using Colab pipeline",
      mode: "faceswap",
    };

    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/workflow/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json() as WorkflowResponse;
    expect(body.success).toBe(true);
    expect(body.toolCalled).toBe("face_swap");
    expect(body.maskedVideoUrl).toContain("/api/stream/video/faceswap_");
    expect(body.maskedVideoDownloadUrl).toContain("/api/download/video/faceswap_");
    expect(body.audioUrl).toContain("/api/stream/audio/faceswap_audio_");
    expect(body.jobId).toBeDefined();
    expect(body.logs.length).toBeGreaterThan(0);
    expect(body.pipelineDetails.tool).toBe("face_swap");
  }, 15000);

  it("POST /api/workflow/agent should execute veo_video_generate tool for cinematic prompt", async () => {
    const payload = {
      prompt: "Generate a cinematic 4k drone flythrough of a futuristic cyberpunk city with neon lights",
      mode: "veo",
    };

    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/workflow/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json() as WorkflowResponse;
    expect(body.success).toBe(true);
    expect(body.toolCalled).toBe("veo_video_generate");
    expect(body.maskedVideoUrl).toContain("/api/stream/video/veo_");
    expect(body.toolResult.success).toBe(true);
  }, 15000);

  for (const endpoint of ["/api/workflow/agent", "/api/caption"]) {
    it(endpoint + " reports a missing source instead of generating sample captions", async () => {
      const res = await fetchAsEditor(new Request("http://localhost:3000" + endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Generate captions for selected clip", mode: "caption" }),
      }));
      expect(res.status).toBe(200);
      const body = await res.json() as WorkflowResponse | CaptionResult;
      expect(body.success).toBe(false);
      expect(body.captions).toEqual([]);
      expect(body.audioUrl).toBeUndefined();
      if ("agentResponse" in body) expect(body.agentResponse).toContain("attach audio");
    });
  }

  it("POST /api/workflow/agent should execute create_music tool via Lyria MusicFX", async () => {
    const payload = {
      prompt: "Create upbeat lo-fi hip hop background music for a coffee shop scene with 90 bpm",
      mode: "music",
    };

    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/workflow/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json() as WorkflowResponse;
    expect(body.success).toBe(true);
    expect(body.toolCalled).toBe("create_music");
    expect(body.audioUrl).toContain("/api/stream/audio/music_");
    expect(body.toolResult.success).toBe(true);
    expect(body.toolResult.model).toContain("Lyria");
  }, 15000);

  it("POST /api/music should generate background music via Lyria", async () => {
    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/music", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "Synthwave driving night music with retro drums",
          genre: "synthwave",
          mood: "energetic",
          tempo: 120,
          durationSeconds: 10,
        }),
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json() as MusicResult;
    expect(body.success).toBe(true);
    expect(body.tool).toBe("create_music");
    expect(body.model).toContain("Lyria");
    expect(body.audioUrl).toBeDefined();
    expect(body.genre).toBe("synthwave");
    expect(body.tempo).toBe(120);
  }, 15000);

  it("POST /api/workflow/agent should execute remove_audio tool to mute video", async () => {
    const res = await requestMutedVideo("/api/gemini/workflow");
    expect(res.status).toBe(200);
    const body = await res.json() as WorkflowResponse;
    expect(body.success).toBe(true);
    expect(body.toolCalled).toBe("remove_audio");
    expect(body.toolResult.success).toBe(true);
    expect(body.toolResult.audioRemoved).toBe(true);
    expect(body.toolResult.videoUrl).toContain("/api/stream/video/muted_");
  }, 15000);

  it("POST /api/remove-audio should strip audio from video", async () => {
    const res = await requestMutedVideo("/api/remove-audio");
    expect(res.status).toBe(200);
    const body = await res.json() as RemoveAudioResult;
    expect(body.success).toBe(true);
    expect(body.tool).toBe("remove_audio");
    expect(body.audioRemoved).toBe(true);
    expect(body.videoUrl).toBeDefined();
  }, 15000);

  it("POST /api/transform with music prompt should route to create_music", async () => {
    const res = await fetchAsEditor(
      new Request("http://localhost:3000/api/transform", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Generate ambient background music for study session" }),
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json() as { success: boolean; decision: string; audioUrl: string; model: string };
    expect(body.success).toBe(true);
    expect(body.decision).toBe("create_music");
    expect(body.audioUrl).toBeDefined();
    expect(body.model).toContain("Lyria");
  }, 15000);

  describe("Gemini Studio Routes (/api/gemini/*)", () => {
    const ENV_KEYS = [
      "GOOGLE_CLOUD_API_KEY",
      "GEMINI_API_KEY",
      "GOOGLE_GENERATIVE_AI_API_KEY",
      "GOOGLE_API_KEY",
    ] as const;

    function withEnv(overrides: Record<string, string | undefined>, fn: () => Promise<void>) {
      return async () => {
        const saved: Record<string, string | undefined> = {};
        for (const k of ENV_KEYS) {
          saved[k] = process.env[k];
          if (overrides[k] === undefined) {
            delete process.env[k];
          } else {
            process.env[k] = overrides[k];
          }
        }
        try {
          await fn();
        } finally {
          for (const k of ENV_KEYS) {
            if (saved[k] === undefined) {
              delete process.env[k];
            } else {
              process.env[k] = saved[k];
            }
          }
        }
      };
    }

    it(
      "returns 503 when Gemini API credentials are missing",
      withEnv({}, async () => {
        const res = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: "hello", attachments: [], thinkingLevel: "medium" }),
          })
        );
        expect(res.status).toBe(503);
        const body = (await res.json()) as { error: string };
        expect(body.error).toContain("Missing API key");
      })
    );

    it(
      "validates chat, edit, and files requests in bavk",
      withEnv({ GEMINI_API_KEY: "test-key" }, async () => {
        const chatNonJson = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/chat", {
            method: "POST",
            headers: { "Content-Type": "text/plain" },
            body: "hello",
          })
        );
        expect(chatNonJson.status).toBe(415);

        const chatEmpty = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: "   ", attachments: [], thinkingLevel: "medium" }),
          })
        );
        expect(chatEmpty.status).toBe(400);

        const editBadJson = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/edit", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{bad",
          })
        );
        expect(editBadJson.status).toBe(400);

        const filesBadMime = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/files", {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: new Uint8Array([1, 2, 3]),
          })
        );
        expect(filesBadMime.status).toBe(415);

        const filesBadName = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/files?name=bad-name")
        );
        expect(filesBadName.status).toBe(400);

        const filesDeleteBadName = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/files?name=bad-name", {
            method: "DELETE",
          })
        );
        expect(filesDeleteBadName.status).toBe(400);

        const contentBadName = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/files/content?name=bad-name")
        );
        expect(contentBadName.status).toBe(400);
      })
    );
  });

  describe("Captions, Bunny/Local Storage & Vertex AI Routes", () => {
    it("supports chunked upload session, Range CDN streaming, and project derived-file cleanup", async () => {
      const oldSecret = process.env.BAVK_INTERNAL_SECRET;
      process.env.BAVK_INTERNAL_SECRET = "upload-test-proxy";
      // Exercise the Hono range handler, never a real Bunny CDN from a local .env.
      const storageZone = process.env.BUNNY_STORAGE_ZONE;
      delete process.env.BUNNY_STORAGE_ZONE;
      const headers = { "x-workos-user-id": "upload-user", "x-bavk-internal-secret": "upload-test-proxy" };
      const owner = spyOn(convex, "convexGetProjectOwner").mockResolvedValue("upload-user");
      try {
        const initRes = await server.fetch(
          new Request("http://localhost:3000/api/media/upload-init", {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: "proj_cap_test",
              mediaId: "med_cap_1",
              filename: "sample.mp4",
              mimeType: "video/mp4",
              fileSize: 10,
            }),
          })
        );
        expect(initRes.status).toBe(200);
        const initBody = (await initRes.json()) as {
          success: boolean;
          strategy: { kind: string; uploadId: string; objectKey: string; cdnUrl: string };
        };
        expect(initBody.success).toBe(true);
        expect(initBody.strategy.objectKey).toBe(
          "users/upload-user/projects/proj_cap_test/media/med_cap_1/original/sample.mp4"
        );

        const chunkRes = await server.fetch(
          new Request(
            `http://localhost:3000/api/media/upload-chunk?uploadId=${initBody.strategy.uploadId}&chunkIndex=0`,
            {
              method: "PUT", headers,
              body: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
            }
          )
        );
        expect(chunkRes.status).toBe(200);

        const completeRes = await server.fetch(
          new Request("http://localhost:3000/api/media/upload-complete", {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ uploadId: initBody.strategy.uploadId, totalChunks: 1 }),
          })
        );
        expect(completeRes.status).toBe(200);

        const rangeUrl = initBody.strategy.cdnUrl.startsWith("http")
          ? initBody.strategy.cdnUrl
          : `http://localhost:3000${initBody.strategy.cdnUrl}`;
        const rangeRes = await server.fetch(new Request(rangeUrl, { headers: { ...headers, Range: "bytes=0-3" } }));
        expect(rangeRes.status).toBe(206);
        expect(rangeRes.headers.get("Content-Range")).toContain("bytes 0-3/");

        const cleanupRes = await server.fetch(
          new Request("http://localhost:3000/api/media/project/proj_cap_test", {
            method: "DELETE", headers,
          })
        );
        expect(cleanupRes.status).toBe(200);
        await getStorageProvider().deleteObject(initBody.strategy.objectKey).catch(() => {});
      } finally {
        owner.mockRestore();
        if (storageZone !== undefined) process.env.BUNNY_STORAGE_ZONE = storageZone;
        if (oldSecret === undefined) delete process.env.BAVK_INTERNAL_SECRET;
        else process.env.BAVK_INTERNAL_SECRET = oldSecret;
      }
    }, 20000);

    it("rejects video uploads on /api/captions/transcribe (only compact audio allowed)", async () => {
      const formData = new FormData();
      formData.append(
        "audio",
        new File([new Uint8Array([1, 2, 3, 4])], "raw_4k.mp4", { type: "video/mp4" })
      );
      const res = await fetchAsEditor(
        new Request("http://localhost:3000/api/captions/transcribe", {
          method: "POST",
          body: formData,
        })
      );
      expect(res.status).toBe(400);
    });

    it("generates ASS subtitles with BGR colors and reports unsupported rounded boxes", async () => {
      const res = await fetchAsEditor(
        new Request("http://localhost:3000/api/captions/ass", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chunks: [
              {
                startTime: 0,
                endTime: 1.5,
                text: "Hello world",
                words: [
                  { text: "Hello", start: 0, end: 0.7 },
                  { text: "world", start: 0.7, end: 1.5 },
                ],
              },
            ],
            style: {
              fontFamily: "Montserrat",
              fontSize: 5.8,
              fontWeight: 900,
              uppercase: true,
              textColor: "#FFFFFF",
              highlightColor: "#FACC15",
              outlineColor: "#000000",
              outlineWidth: 14,
              shadow: { enabled: true, blur: 8, offsetX: 0, offsetY: 4 },
              backgroundBox: { enabled: true, color: "rgba(0,0,0,0.75)", cornerRadius: 12 },
              highlightMode: "active-word",
              animation: "pop",
              position: { x: 0.5, y: 0.78 },
              alignment: "center",
            },
          }),
        })
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        success: boolean;
        ass: string;
        unsupportedEffects: string[];
      };
      expect(body.success).toBe(true);
      expect(body.ass).toContain("&H0015CCFA"); // #FACC15 in BGR
      expect(body.unsupportedEffects.length).toBeGreaterThan(0);
    });

    it("parses natural-language AI caption edit requests into structured actions", async () => {
      const res = await fetchAsEditor(
        new Request("http://localhost:3000/api/captions/ai-actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: "Use the Hormozi style, make it bigger and yellow, show only two words at a time, and move the captions to the top",
            currentStyle: { fontSize: 5.5 },
          }),
        })
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        success: boolean;
        actions: Array<{ type: string; [key: string]: unknown }>;
      };
      expect(body.success).toBe(true);
      expect(body.actions.some((a) => a.type === "applyPreset")).toBe(true);
    }, 15000);
  });

  describe("Convex Backend & Neon Tool-Calling Routes", () => {
    it("GET /api/convex/health connects bavk to the configured Convex deployment", async () => {
      const res = await server.fetch(new Request("http://localhost:3000/api/convex/health"));
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        configured: boolean;
        url: string | null;
        counts?: { projects: number };
      };
      expect(body.ok).toBe(true);
      expect(body.configured).toBe(true);
      expect(body.url).toContain(".convex.cloud");
      expect(typeof body.counts?.projects).toBe("number");
    }, 15000);

    it("requires a session to list Convex projects", async () => {
      const res = await server.fetch(new Request("http://localhost:3000/api/convex/projects"));
      expect(res.status).toBe(401);
    });

    it("POST /api/gemini/chat streams SSE tool_result for Gemini tool calls by default", async () => {
      const parts = [
        { functionCall: { name: "plan_edit", args: { steps: [{ tool: "create_music", skills: [] }] } } },
        { functionCall: { name: "create_music", args: { prompt: "Ambient sci-fi", durationSeconds: 5 } } },
        { text: "Created the soundtrack." },
      ];
      const model = { models: {
        async *generateContentStream() {
          const part = parts.shift();
          if (!part) throw new Error("Unexpected additional Gemini request");
          yield { candidates: [{ content: { role: "model", parts: [part] } }] };
        },
      } } as unknown as ReturnType<typeof vertexClient.getGoogleGenAiClient>;
      using credentials = spyOn(studioClient, "hasGeminiCredentials").mockReturnValue(true);
      using developer = spyOn(studioClient, "getGeminiClient").mockReturnValue(model);
      using vertex = spyOn(vertexClient, "getGoogleGenAiClient").mockReturnValue(model);
      const res = await fetchAsEditor(
        new Request("http://localhost:3000/api/gemini/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: "Generate ambient sci-fi background music for 5 seconds",
            attachments: [],
            thinkingLevel: "low",
          }),
        })
      );
      expect(res.status).toBe(200);
      const sse = await res.text();
      expect(sse).toContain('"type":"interaction"');
      expect(sse).toContain('"type":"tool_result"');
      expect(sse).toContain('"toolName":"create_music"');
      expect(sse).toContain('"toolName":"plan_edit"');
      expect(parts).toHaveLength(0);
      expect(sse).toContain('"type":"done"');
    }, 70000);

    it("requires a session to read or write Convex media", async () => {
      for (const method of ["GET", "POST"]) {
        const res = await server.fetch(new Request("http://localhost:3000/api/convex/media", { method }));
        expect(res.status).toBe(401);
      }
    });

    it("lists records for the signed-in user and validates media registration", async () => {
      const oldSecret = process.env.BAVK_INTERNAL_SECRET;
      process.env.BAVK_INTERNAL_SECRET = "list-test-proxy";
      const headers = { "x-workos-user-id": "viewer", "x-bavk-internal-secret": "list-test-proxy" };
      const projects = spyOn(convex, "convexListProjects").mockResolvedValue([]);
      const media = spyOn(convex, "convexListMediaRecords").mockResolvedValue([{ mediaId: "clip" }]);
      try {
        const list = await server.fetch(new Request("http://localhost/api/convex/projects", { headers }));
        expect(await list.json()).toMatchObject({ count: 0, projects: [] });
        const records = await server.fetch(new Request("http://localhost/api/convex/media", { headers }));
        expect(await records.json()).toMatchObject({ count: 1, media: [{ mediaId: "clip" }] });
        expect(media).toHaveBeenCalledWith(undefined, "viewer");
        const invalid = await server.fetch(new Request("http://localhost/api/convex/media", {
          method: "POST", headers, body: "{}",
        }));
        expect(invalid.status).toBe(400);
      } finally {
        media.mockRestore();
        projects.mockRestore();
        if (oldSecret === undefined) delete process.env.BAVK_INTERNAL_SECRET;
        else process.env.BAVK_INTERNAL_SECRET = oldSecret;
      }
    });

    it("POST /api/media/upload-register returns CDN objectKey and storageProvider", async () => {
      const oldSecret = process.env.BAVK_INTERNAL_SECRET;
      process.env.BAVK_INTERNAL_SECRET = "register-test-proxy";
      const owner = spyOn(convex, "convexGetProjectOwner").mockResolvedValue("upload-user");
      try {
        const res = await server.fetch(
          new Request("http://localhost:3000/api/media/upload-register", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-workos-user-id": "upload-user", "x-bavk-internal-secret": "register-test-proxy" },
            body: JSON.stringify({
              projectId: "proj_test_bunny",
              mediaId: "med_bunny_1",
              filename: "sample.mp4",
            }),
          })
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          success: boolean;
          objectKey: string;
          cdnUrl: string;
          storageProvider: string;
        };
        expect(body.success).toBe(true);
        expect(body.objectKey).toContain("proj_test_bunny/media/med_bunny_1/original/sample.mp4");
        expect(body.cdnUrl).toContain("sample.mp4");
        expect(["bunny", "local"]).toContain(body.storageProvider);
      } finally {
        owner.mockRestore();
        if (oldSecret === undefined) delete process.env.BAVK_INTERNAL_SECRET;
        else process.env.BAVK_INTERNAL_SECRET = oldSecret;
      }
    });

    it("getStorageProvider normalizes Bunny CDN URL when configured and safely ignores placeholders", () => {
      const prevZone = process.env.BUNNY_STORAGE_ZONE;
      const prevKey = process.env.BUNNY_STORAGE_ACCESS_KEY;
      const prevCdn = process.env.BUNNY_CDN_URL;
      try {
        process.env.BUNNY_STORAGE_ZONE = "your-storage-zone-name";
        process.env.BUNNY_STORAGE_ACCESS_KEY = "your-storage-zone-rw-password";
        process.env.BUNNY_CDN_URL = "https://your-pull-zone.b-cdn.net";
        expect(getStorageProvider().name).toBe("local");

        process.env.BUNNY_STORAGE_ZONE = "my-test-zone";
        process.env.BUNNY_STORAGE_ACCESS_KEY = "rw-secret-key";
        process.env.BUNNY_CDN_URL = "my-test-zone.b-cdn.net/";
        const bunny = getStorageProvider();
        expect(bunny.name).toBe("bunny");
        expect(bunny.getCdnUrl("projects/p1/media/m1/original/clip.mp4")).toBe(
          "https://my-test-zone.b-cdn.net/projects/p1/media/m1/original/clip.mp4"
        );
      } finally {
        if (prevZone === undefined) delete process.env.BUNNY_STORAGE_ZONE;
        else process.env.BUNNY_STORAGE_ZONE = prevZone;
        if (prevKey === undefined) delete process.env.BUNNY_STORAGE_ACCESS_KEY;
        else process.env.BUNNY_STORAGE_ACCESS_KEY = prevKey;
        if (prevCdn === undefined) delete process.env.BUNNY_CDN_URL;
        else process.env.BUNNY_CDN_URL = prevCdn;
        getStorageProvider();
      }
    });

    it("POST /api/gemini/edit plan uses Vertex AI instead of blocked generativelanguage.googleapis.com", async () => {
      const res = await fetchAsEditor(
        new Request("http://localhost:3000/api/gemini/edit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "plan",
            prompt: "Lower volume to 0.5",
            element: {
              type: "video",
              name: "clip.mp4",
              properties: [
                { key: "volume", label: "Volume", type: "number", value: 1, min: 0, max: 2 },
              ],
            },
            canvas: { width: 1280, height: 720 },
            area: { kind: "whole" },
          }),
        })
      );
      expect(res.status).toBe(200);
      const sse = await res.text();
      expect(sse).not.toContain("API_KEY_SERVICE_BLOCKED");
      expect(sse).toContain('"type":"plan"');
      expect(sse).toContain('"type":"done"');

      // Also verify /api/gemini/edit mode="generate" (video) never falls back to blocked PredictionService.PredictLongRunning
      const uploadDir = join(process.cwd(), "uploads", "video");
      mkdirSync(uploadDir, { recursive: true });
      const testVidName = `test_repaint_${Date.now()}.mp4`;
      const testVidPath = join(uploadDir, testVidName);
      writeFileSync(testVidPath, Buffer.from("mock-video-bytes"));
      try {
        const genRes = await fetchAsEditor(
          new Request("http://localhost:3000/api/gemini/edit", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: "generate",
              elementType: "video",
              editPrompt: "make it anime",
              canvas: { width: 1280, height: 720 },
              area: { kind: "whole" },
              source: { name: `bavk-files/video/${testVidName}`, width: 1280, height: 720, durationSeconds: 5 },
            }),
          })
        );
        expect(genRes.status).toBe(200);
        const genSse = await genRes.text();
        expect(genSse).not.toContain("PredictLongRunning");
        expect(genSse).not.toContain("API_KEY_SERVICE_BLOCKED");
        expect(genSse).toContain("malformed or corrupted");
      } finally {
        rmSync(testVidPath, { force: true });
      }
    }, 60000);

    it("POST /api/captions/ai-actions handles generic color prompts like 'can captions clors'", async () => {
      const res = await fetchAsEditor(
        new Request("http://localhost:3000/api/captions/ai-actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: "can captions clors",
            currentStyle: { fontSize: 5.5 },
          }),
        })
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        success: boolean;
        actions: Array<{ type: string; field?: string }>;
      };
      expect(body.success).toBe(true);
      expect(
        body.actions.some(
          (a) =>
            a.type === "setStyleField" &&
            (a.field === "highlightColor" ||
              a.field === "textColor" ||
              a.field === "rotatingHighlightColors" ||
              a.field === "multiColorWords")
        )
      ).toBe(true);
    }, 15000);
  });

  describe("Effects Planner, FFmpeg Filter Chain & AI Actions (/api/effects/*)", () => {
    it("GET /api/effects/registry returns all effect definitions with MIT licences", async () => {
      const res = await server.fetch(new Request("http://localhost:3000/api/effects/registry"));
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        success: boolean;
        effects: Array<{ id: string; licence?: { spdx?: string } }>;
      };
      expect(body.success).toBe(true);
      expect(body.effects.length).toBeGreaterThanOrEqual(20);
      for (const ef of body.effects) {
        expect(ef.licence?.spdx).toBe("MIT");
      }
    });

    it("POST /api/effects/plan skips disabled effects, fills defaults, and partitions ffmpeg vs shader passes", async () => {
      const res = await fetchAsEditor(
        new Request("http://localhost:3000/api/effects/plan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            effects: [
              { effectId: "blur", start: 1, end: 4, params: { intensity: 25 }, enabled: true },
              { effectId: "vignette", start: 2, end: 6, enabled: true },
              { effectId: "sharpen", start: 0, end: 2, enabled: false },
              { effectId: "glitch", start: 3, end: 5, params: { intensity: 0.7 }, enabled: true },
            ],
          }),
        })
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        success: boolean;
        ffmpegFilters: string[];
        shaderPasses: Array<{ effectId: string; params: Record<string, unknown> }>;
      };
      expect(body.success).toBe(true);
      expect(body.ffmpegFilters.length).toBe(2);
      expect(body.ffmpegFilters[0]).toContain("gblur=sigma=5.00:enable='between(t,1,4)'");
      expect(body.ffmpegFilters[1]).toContain("vignette=");
      expect(body.shaderPasses.length).toBe(1);
      expect(body.shaderPasses[0]?.effectId).toBe("glitch");
    });

    it("POST /api/effects/ai-actions translates zoom punch, glitch boost, and remove blur requests cleanly", async () => {
      for (const [prompt, expectedType, expectedEffect] of [
        ["add a zoom punch on the beat at 12 seconds", "addEffect", "zoom-punch"],
        ["make the glitch stronger", "updateEffectParam", "glitch"],
        ["remove all blur", "removeEffect", "blur"],
      ] as const) {
        const res = await fetchAsEditor(
          new Request("http://localhost:3000/api/effects/ai-actions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt }),
          })
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          success: boolean;
          actions: Array<{ type: string; effectType?: string; startSeconds?: number; multiplier?: number }>;
        };
        expect(body.success).toBe(true);
        expect(body.actions.length).toBeGreaterThan(0);
        expect(body.actions[0]?.type).toBe(expectedType);
        expect(body.actions[0]?.effectType).toBe(expectedEffect);
        if (expectedEffect === "zoom-punch") {
          expect(body.actions[0]?.startSeconds).toBe(12);
        }
      }
    }, 30000);

    it("POST /api/effects/render applies FFmpeg blur + vignette filters onto a real MP4", async () => {
      const { mkdirSync, unlinkSync } = await import("node:fs");
      const { join } = await import("node:path");
      const videoDir = join(process.cwd(), "uploads", "video");
      mkdirSync(videoDir, { recursive: true });
      const sampleName = "test_fx_render_input.mp4";
      const samplePath = join(videoDir, sampleName);

      // Generate a 1s 320x240 color test MP4 with real ffmpeg
      const gen = Bun.spawn([
        "ffmpeg",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=320x240:d=1",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        samplePath,
      ]);
      await gen.exited;

      let outFileToClean: string | null = null;
      try {
        const res = await fetchAsEditor(
          new Request("http://localhost:3000/api/effects/render", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              filename: sampleName,
              effects: [
                { effectId: "blur", start: 0, end: 1, params: { intensity: 15 }, enabled: true },
                { effectId: "vignette", start: 0, end: 1, params: { intensity: 0.5 }, enabled: true },
              ],
            }),
          })
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          success: boolean;
          filename: string;
          ffmpegFilters: string[];
        };
        expect(body.success).toBe(true);
        expect(body.ffmpegFilters.length).toBe(2);
        outFileToClean = join(videoDir, body.filename);
      } finally {
        try {
          unlinkSync(samplePath);
        } catch {}
        if (outFileToClean) {
          try {
            unlinkSync(outFileToClean);
          } catch {}
        }
      }
    }, 20000);

    it("registers apply_timeline_effect and list_available_effects in Gemini tool bundle with all 23 effects", async () => {
      const bundle = getNeonToolBundle({
        activeSkills: [],
        baseInstruction: "You are a helpful editor assistant.",
      });
      const names = bundle.functionDeclarations.map((fn) => fn.name);
      expect(names).toContain("apply_timeline_effect");
      expect(names).toContain("list_available_effects");

      const listRes = (await listAvailableEffectsTool.execute(
        {},
        { videoDir: "", audioDir: "", recordId: "test_list" },
      )) as { success: boolean; count: number; effects: Array<{ id: string }> };
      expect(listRes.success).toBe(true);
      expect(listRes.count).toBe(23);

      const rangeRes = (await applyTimelineEffectTool.execute(
        {
          operation: "add",
          effectType: "glitch",
          target: "timeline_range",
          startSeconds: 2,
          endSeconds: 6,
          intensity: 0.75,
        },
        { videoDir: "", audioDir: "", recordId: "test_fx_range" },
      )) as {
        success: boolean;
        decision: string;
        effectActions: Array<{
          type: string;
          effectType: string;
          target?: string;
          startSeconds?: number;
          endSeconds?: number;
          durationSeconds?: number;
          params?: Record<string, number>;
        }>;
      };
      expect(rangeRes.success).toBe(true);
      expect(rangeRes.decision).toBe("effect");
      expect(rangeRes.effectActions[0]?.type).toBe("addEffect");
      expect(rangeRes.effectActions[0]?.effectType).toBe("glitch");
      expect(rangeRes.effectActions[0]?.target).toBe("timeline_range");
      expect(rangeRes.effectActions[0]?.startSeconds).toBe(2);
      expect(rangeRes.effectActions[0]?.endSeconds).toBe(6);
      expect(rangeRes.effectActions[0]?.durationSeconds).toBe(4);
      expect(rangeRes.effectActions[0]?.params?.intensity).toBe(0.75);

      const allClipsRes = (await applyTimelineEffectTool.execute(
        {
          operation: "add",
          effectType: "vignette",
          target: "all_clips",
          intensity: 0.6,
        },
        { videoDir: "", audioDir: "", recordId: "test_fx_all" },
      )) as {
        success: boolean;
        effectActions: Array<{ target?: string; effectType: string }>;
      };
      expect(allClipsRes.success).toBe(true);
      expect(allClipsRes.effectActions[0]?.target).toBe("all_clips");
      expect(allClipsRes.effectActions[0]?.effectType).toBe("vignette");

      const plan = await planAgentToolCall({
        prompt: "add zoom punch on the beat",
        modeOverride: "auto",
      });
      expect(plan.toolName).toBe("apply_timeline_effect");
    });

    it("POST /api/effects/ai-actions parses timeline ranges and all-clips targets heuristically", async () => {
      const heuristicRange = parseEffectAiActionsHeuristically("add glitch from 2 to 6 seconds");
      expect(heuristicRange.actions[0]?.type).toBe("addEffect");
      if (heuristicRange.actions[0]?.type === "addEffect") {
        expect(heuristicRange.actions[0].effectType).toBe("glitch");
        expect(heuristicRange.actions[0].target).toBe("timeline_range");
        expect(heuristicRange.actions[0].startSeconds).toBe(2);
        expect(heuristicRange.actions[0].endSeconds).toBe(6);
        expect(heuristicRange.actions[0].durationSeconds).toBe(4);
      }
      const heuristicAll = parseEffectAiActionsHeuristically("add vignette across all clips");
      if (heuristicAll.actions[0]?.type === "addEffect") {
        expect(heuristicAll.actions[0].effectType).toBe("vignette");
        expect(heuristicAll.actions[0].target).toBe("all_clips");
      }

      const rangeReq = await fetchAsEditor(
        new Request("http://localhost:3000/api/effects/ai-actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: "add glitch from 2 to 6 seconds" }),
        }),
      );
      expect(rangeReq.status).toBe(200);
      const rangeBody = (await rangeReq.json()) as {
        success: boolean;
        actions: Array<{
          type: string;
          effectType: string;
          target?: string;
          startSeconds?: number;
          endSeconds?: number;
          durationSeconds?: number;
        }>;
      };
      expect(rangeBody.success).toBe(true);
      expect(rangeBody.actions[0]?.effectType).toBe("glitch");
      expect(rangeBody.actions[0]?.target).toBe("timeline_range");
      expect(rangeBody.actions[0]?.startSeconds).toBe(2);
      expect(rangeBody.actions[0]?.endSeconds).toBe(6);
      expect(rangeBody.actions[0]?.durationSeconds).toBe(4);

      const allReq = await fetchAsEditor(
        new Request("http://localhost:3000/api/effects/ai-actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: "add vignette across all clips" }),
        }),
      );
      expect(allReq.status).toBe(200);
      const allBody = (await allReq.json()) as {
        success: boolean;
        actions: Array<{ target?: string; effectType: string }>;
      };
      expect(allBody.success).toBe(true);
      expect(allBody.actions[0]?.effectType).toBe("vignette");
      expect(allBody.actions[0]?.target).toBe("all_clips");
    }, 30000);

    it("supports multi-color captions heuristic parsing and registers style_captions, undo_last_edit, edit_timeline_timing tools", async () => {
      const multi = parseCaptionActionsHeuristically("make captions multiple colors");
      const multiField = multi.actions.find(
        (a) => a.type === "setStyleField" && a.field === "multiColorWords",
      );
      expect(multiField).toBeDefined();
      expect((multiField as any).value).toBe(true);

      const named = parseCaptionActionsHeuristically("red blue green and yellow captions");
      const paletteField = named.actions.find(
        (a) => a.type === "setStyleField" && a.field === "rotatingHighlightColors",
      ) as { value: string[] } | undefined;
      expect(paletteField).toBeDefined();
      expect(paletteField!.value.length).toBeGreaterThanOrEqual(4);

      const bundle = getNeonToolBundle({
        activeSkills: [],
        baseInstruction: "Edit helper",
      });
      const toolNames = bundle.functionDeclarations.map((fn) => fn.name);
      expect(toolNames).toContain("style_captions");
      expect(toolNames).toContain("undo_last_edit");
      expect(toolNames).toContain("edit_timeline_timing");

      const styleRes = (await styleCaptionsTool.execute(
        { multiColorWords: true, rotatingHighlightColors: ["#EF4444", "#22C55E"] },
        { videoDir: "", audioDir: "", recordId: "test_style" },
      )) as { success: boolean; decision: string; captionActions: unknown[] };
      expect(styleRes.success).toBe(true);
      expect(styleRes.decision).toBe("caption_style");
      expect(styleRes.captionActions.length).toBe(2);

      const undoRes = (await undoLastEditTool.execute(
        { steps: 2 },
        { videoDir: "", audioDir: "", recordId: "test_undo" },
      )) as { success: boolean; decision: string; steps: number };
      expect(undoRes.success).toBe(true);
      expect(undoRes.decision).toBe("undo_edit");
      expect(undoRes.steps).toBe(2);

      const timingRes = (await editTimelineTimingTool.execute(
        { operation: "split", splitSeconds: 4.5 },
        { videoDir: "", audioDir: "", recordId: "test_timing" },
      )) as { success: boolean; decision: string; timingAction: { operation: string; splitSeconds: number } };
      expect(timingRes.success).toBe(true);
      expect(timingRes.decision).toBe("timeline_timing");
      expect(timingRes.timingAction.operation).toBe("split");
      expect(timingRes.timingAction.splitSeconds).toBe(4.5);
    });

    it("loads video-captions-and-sfx skill, matches caption triggers, and applies archetypes", async () => {
      const skill = getSkill("video-captions-and-sfx");
      expect(skill).toBeDefined();
      expect(skill?.name).toBe("video-captions-and-sfx");

      const matched = matchSkillsByTrigger("add captions and SFX for my podcast reel");
      expect(matched.some((s) => s.name === "video-captions-and-sfx")).toBe(true);

      const podcast = resolveCaptionSkillArchetype("high retention podcast captions");
      expect(podcast?.id).toBe("podcast");
      expect(podcast?.wordsPerChunk).toBe(3);

      const scrapbook = resolveCaptionSkillArchetype("aesthetic scrapbook captions");
      expect(scrapbook?.id).toBe("scrapbook");

      const dir = mkdtempSync(join(tmpdir(), "simplecut-caption-"));
      const input = join(dir, "source.mp3");
      const transcribe = spyOn(getTranscriptionProvider(), "transcribe").mockImplementation(async request => {
        expect(readFileSync(request.audioFilePath).subarray(0, 4).toString()).toBe("RIFF");
        return { provider: "fixture", model: "fixture", success: true, language: "en", fullText: "Hello",
          words: [{ id: "1", text: "Hello", start: 0.1, end: 0.5 }] };
      });
      try {
        const generated = Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=1", input]);
        expect(generated.exitCode).toBe(0);
        const context = { targetAudioPath: input, videoDir: dir, audioDir: dir, recordId: "test_cap_skill" };
        const capOut = await captionTool.execute(
          { prompt: "generate podcast captions", styleArchetype: "podcast" }, context);
        expect(capOut.success).toBe(true);
        expect(capOut.captions[0]).toMatchObject({ text: "Hello", startTime: 0.1, duration: 0.4 });
        expect(capOut.styleArchetype).toBe("podcast");
        expect(capOut.recommendedCaptionActions?.length).toBeGreaterThan(0);
        expect(capOut.sfxRecommendation).toContain("dBFS");
        transcribe.mockRejectedValueOnce(new Error("offline"));
        const failed = await captionTool.execute({ prompt: "caption" }, context);
        expect(failed.success).toBe(false);
        expect(failed.captions).toEqual([]);
      } finally {
        transcribe.mockRestore();
        rmSync(dir, { recursive: true, force: true });
      }
    }, 15000);

    it("loads doodle-video-editing skill, matches doodle triggers, and exposes it to Gemini bundles", async () => {
      const doodleSkill = getSkill("doodle-video-editing");
      expect(doodleSkill).toBeDefined();
      expect(doodleSkill?.name).toBe("doodle-video-editing");
      expect(doodleSkill?.instructions).toContain("The 6 FPS Line-Boil Principle");
      expect(doodleSkill?.instructions).toContain("Catmull-Rom");

      const matched = matchSkillsByTrigger("add 6 FPS hand-drawn doodles and rough pen scribbles");
      expect(matched.some((s) => s.name === "doodle-video-editing")).toBe(true);

      const bundle = getNeonToolBundle({
        activeSkills: matched,
        baseInstruction: "Doodle test",
      });
      expect(bundle.systemInstruction).toContain("doodle-video-editing");
      expect(bundle.systemInstruction).toContain("veo_video_generate");
    });

    it("registers and executes open_live_preview and open_studio_editor dual-mode tools", async () => {
      const bundle = getNeonToolBundle({
        activeSkills: [],
        baseInstruction: "Dual-mode coordinator",
      });
      const toolNames = bundle.functionDeclarations.map((fn) => fn.name);
      expect(toolNames).toContain("open_live_preview");
      expect(toolNames).toContain("open_studio_editor");

      const previewRes = (await openLivePreviewTool.execute(
        { autoplay: true, timestampSeconds: 3.5 },
        { videoDir: "", audioDir: "", recordId: "test_preview" },
      )) as {
        success: boolean;
        decision: string;
        autoplay: boolean;
        timestampSeconds?: number;
      };
      expect(previewRes.success).toBe(true);
      expect(previewRes.decision).toBe("open_preview");
      expect(previewRes.autoplay).toBe(true);
      expect(previewRes.timestampSeconds).toBe(3.5);

      const studioRes = (await openStudioEditorTool.execute(
        { reason: "Fine-tune keyframes" },
        { videoDir: "", audioDir: "", recordId: "test_studio" },
      )) as {
        success: boolean;
        decision: string;
        reason?: string;
      };
      expect(studioRes.success).toBe(true);
      expect(studioRes.decision).toBe("open_studio");
      expect(studioRes.reason).toBe("Fine-tune keyframes");

      const previewPlan = await planAgentToolCall({
        prompt: "show me the video preview",
        modeOverride: "preview",
      });
      expect(previewPlan.toolName).toBe("open_live_preview");

      const studioPlan = await planAgentToolCall({
        prompt: "open studio editor",
        modeOverride: "studio",
      });
      expect(studioPlan.toolName).toBe("open_studio_editor");
    });

    it("keeps existing edit plugins active, hides noisy sandbox tools, and runs selective staging + cleanup in E2B", async () => {
      // Only real editing plugins/skills stay exposed; no standalone sandbox-start noise
      const pluginsRes = await server.fetch(new Request("http://localhost:3000/api/workflow/plugins"));
      expect(pluginsRes.status).toBe(200);
      const pluginsJson = (await pluginsRes.json()) as {
        success: boolean;
        plugins: Array<{ name: string; tools: string[]; skills: string[] }>;
      };
      const pluginNames = pluginsJson.plugins.map((p) => p.name);
      expect(pluginNames).toContain("social-video");
      expect(pluginNames).toContain("video-effects");
      expect(pluginNames).not.toContain("e2b-sandbox");

      const bundle = getNeonToolBundle({
        activeSkills: [],
        baseInstruction: "Lean coordinator",
      });
      const toolNames = bundle.functionDeclarations.map((fn) => fn.name);
      expect(toolNames).not.toContain("e2b_start_sandbox");
      expect(toolNames).toContain("video_effects");
      expect(toolNames).toContain("hono_media_transform");
      expect(toolNames).toContain("remove_audio");
      expect(bundle.systemInstruction).toContain("mention internal sandbox startup");

      // Deterministic FFmpeg cut/trim/speed planning
      const trimPlan = buildFfmpegTransformPlan({
        prompt: "trim clip from 2s to 7s",
        inputPath: "/workspace/in/input.mp4",
        outputPath: "/workspace/out/output.mp4",
      });
      expect(trimPlan.op).toBe("trim");
      expect(trimPlan.shellCmd).toContain("-ss 2 -to 7");

      const cutPlan = buildFfmpegTransformPlan({
        prompt: "cut out 3s to 5s from middle",
        inputPath: "/workspace/in/input.mp4",
        outputPath: "/workspace/out/output.mp4",
      });
      expect(cutPlan.op).toBe("cut");
      expect(cutPlan.shellCmd).toContain("concat=n=2");

      // Selective staging + guaranteed sandbox kill() cleanup + key redaction
      const tempDir = mkdtempSync(join(tmpdir(), "bavk-e2b-stage-"));
      const sampleIn = join(tempDir, "clip.mp4");
      const sampleOut = join(tempDir, "out.mp4");
      writeFileSync(sampleIn, new Uint8Array([1, 2, 3, 4]));

      const prevKey = process.env.E2B_API_KEY;
      const prevMode = process.env.MEDIA_EDIT_MODE;
      try {
        process.env.E2B_API_KEY = "e2b_***";
        expect(getE2BConfig().configured).toBe(false);

        process.env.E2B_API_KEY = "e2b_test_secret_value_12345";
        expect(getE2BConfig().configured).toBe(true);

        let killedOnError = false;
        const failedRun = await runMediaTaskInE2B(
          {
            inputs: [{ localPath: sampleIn, remotePath: "/workspace/in/clip.mp4" }],
            commands: ["ffmpeg -i /workspace/in/clip.mp4 /workspace/out/out.mp4"],
            outputRemotePath: "/workspace/out/out.mp4",
            outputLocalPath: sampleOut,
          },
          async () => ({
            sandboxId: "sbx_err",
            files: { write: async () => {}, read: async () => new Uint8Array() },
            commands: {
              run: async (cmd) =>
                cmd.includes("mkdir")
                  ? { exitCode: 0, stdout: "", stderr: "" }
                  : { exitCode: 1, stdout: "", stderr: "Failed with e2b_test_secret_value_12345" },
            },
            kill: async () => {
              killedOnError = true;
            },
          })
        );
        expect(failedRun.success).toBe(false);
        expect(failedRun.error).not.toContain("e2b_test_secret_value_12345");
        expect(failedRun.error).toContain("[REDACTED_E2B_KEY]");
        expect(killedOnError).toBe(true);

        const stagedPaths: string[] = [];
        let killedAfterSuccess = false;
        const okRun = await runMediaTaskInE2B(
          {
            inputs: [{ localPath: sampleIn, remotePath: "/workspace/in/clip.mp4" }],
            commands: ["ffmpeg -y -i /workspace/in/clip.mp4 /workspace/out/out.mp4"],
            outputRemotePath: "/workspace/out/out.mp4",
            outputLocalPath: sampleOut,
          },
          async () => ({
            sandboxId: "sbx_ok",
            files: {
              write: async (path) => {
                stagedPaths.push(path);
              },
              read: async () => new Uint8Array([9, 8, 7, 6]),
            },
            commands: {
              run: async () => ({ exitCode: 0, stdout: "ok", stderr: "" }),
            },
            kill: async () => {
              killedAfterSuccess = true;
            },
          })
        );
        expect(okRun.success).toBe(true);
        expect(okRun.usedSandbox).toBe(true);
        expect(stagedPaths).toEqual(["/workspace/in/clip.mp4"]);
        expect(killedAfterSuccess).toBe(true);
        expect(existsSync(sampleOut)).toBe(true);
        expect(Array.from(readFileSync(sampleOut))).toEqual([9, 8, 7, 6]);

        // E2B-only mode requires a working sandbox.
        process.env.E2B_API_KEY = "";
        process.env.MEDIA_EDIT_MODE = "e2b";
        const localTransform = await honoTransformTool.execute(
          { prompt: "trim from 0s to 2s", operation: "trim", startSeconds: 0, endSeconds: 2 },
          { targetVideoPath: sampleIn, videoDir: tempDir, audioDir: tempDir, recordId: "missing_key" }
        );
        expect(localTransform.success).toBe(false);
        expect(localTransform.error).toContain("E2B_API_KEY");
        expect(existsSync(join(tempDir, "edit_missing_key.mp4"))).toBe(false);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
        process.env.E2B_API_KEY = prevKey;
        if (prevMode === undefined) delete process.env.MEDIA_EDIT_MODE;
        else process.env.MEDIA_EDIT_MODE = prevMode;
      }
    });

    it("resolves client_secrets.json and calls Omni Flash 1.2 / 1.1 Interactions API with zero 404 fallback", async () => {
      const secretsPath = getServiceAccountPath();
      expect(secretsPath).not.toBeNull();
      expect(secretsPath!).toContain("client_secrets.json");

      const tempDir = mkdtempSync(join(tmpdir(), "bavk-omni-"));
      try {
        // 1) Primary Omni Flash 1.2 path
        const calledModels: string[] = [];
        const res12 = await generateVeoVideo(
          {
            prompt: "Golden sunset over futuristic skyline: 4K",
            durationSeconds: 12,
            aspectRatio: "16:9",
            targetDir: tempDir,
          },
          () =>
            ({
              interactions: {
                create: async (params: any) => {
                  calledModels.push(params.model);
                  expect(params.response_format).toEqual({
                    type: "video",
                    aspect_ratio: "16:9",
                    duration: "12s",
                    resolution: "720p",
                    delivery: "inline",
                  });
                  return {
                    id: "int_omni_12",
                    status: "completed",
                    output_video: {
                      type: "video",
                      data: Buffer.from("mock-mp4-omni-12").toString("base64"),
                    },
                  };
                },
              },
            }) as any
        );
        expect(calledModels).toEqual(["gemini-omni-1.2-flash"]);
        expect(res12.model).toBe("gemini-omni-1.2-flash");
        expect(existsSync(join(tempDir, res12.videoFilename))).toBe(true);

        // 2) Retries transient internal errors on Omni Flash 1.2 ONLY and upgrades deprecated 1.1 requests -> 1.2 (15s cap)
        const retriedModels: string[] = [];
        const retriedDurations: string[] = [];
        let internalAttempt = 0;
        const resRetry12 = await generateVeoVideo(
          {
            prompt: "Fast camera pan across city",
            model: "gemini-omni-1.1-flash",
            durationSeconds: 14,
            aspectRatio: "9:16",
            targetDir: tempDir,
          },
          () =>
            ({
              interactions: {
                create: async (params: any) => {
                  retriedModels.push(params.model);
                  retriedDurations.push(params.response_format?.duration);
                  internalAttempt++;
                  if (internalAttempt === 1) {
                    throw new Error("Internal error encountered.");
                  }
                  return {
                    id: "int_omni_12_retry",
                    status: "completed",
                    outputs: [
                      {
                        type: "video",
                        data: Buffer.from("mock-mp4-omni-12-retry").toString("base64"),
                      },
                    ],
                  };
                },
              },
            }) as any
        );
        expect(retriedModels).toEqual(["gemini-omni-1.2-flash", "gemini-omni-1.2-flash"]);
        expect(retriedDurations).toEqual(["14s", "14s"]);
        expect(resRetry12.model).toBe("gemini-omni-1.2-flash");
        expect(existsSync(join(tempDir, resRetry12.videoFilename))).toBe(true);

        // 3) Guaranteed FFmpeg fallback when prompt contains colons/quotes (zero 404 on stream)
        const fallbackLocal = await generateVeoVideo({
          prompt: "Scene 1: hero's entrance (50% speed) [test]",
          durationSeconds: 3,
          targetDir: tempDir,
        });
        expect(readFileSync(join(tempDir, fallbackLocal.videoFilename)).byteLength).toBeGreaterThan(500);

        const agentRes = await fetchAsEditor(
          new Request("http://localhost:3000/api/workflow/agent", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt: "Scene 1: generate sunset video", modeOverride: "veo" }),
          })
        );
        expect(agentRes.status).toBe(200);
        const agentJson = (await agentRes.json()) as {
          toolCalled: string;
          toolResult: { streamUrl: string; model: string };
        };
        expect(agentJson.toolCalled).toBe("veo_video_generate");
        expect(agentJson.toolResult.model).toBe("gemini-omni-1.2-flash");
        const liveStream = await fetchAsEditor(
          new Request(`http://localhost:3000${agentJson.toolResult.streamUrl}`)
        );
        expect(liveStream.status).toBe(200);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("formats Omni Flash edit/extend payloads with Video1 first, generation_config.video_config.task, and strips forbidden edit response_format fields", () => {
      const editBuilt = buildOmniVideoCreatePayload({
        model: "gemini-omni-1.2-flash",
        prompt: "make into a anime style",
        sourceVideoBase64: "AAAA",
        sourceVideoMimeType: "video/mp4",
        sourceImages: [{ base64: "BBBB", mimeType: "image/png" }],
        aspectRatio: "16:9",
        durationSeconds: 8,
        resolution: "720p",
      });

      expect(editBuilt.task).toBe("edit");
      expect(editBuilt.payload.generation_config).toEqual({
        video_config: { task: "edit" },
      });
      // Vertex AI strictly rejects aspect_ratio & duration on task="edit"
      expect(editBuilt.payload.response_format).toEqual({
        type: "video",
        resolution: "720p",
        delivery: "inline",
      });

      const editParts = editBuilt.payload.input as Array<Record<string, any>>;
      expect(editParts).toHaveLength(3);
      expect(editParts[0]).toMatchObject({ type: "video", name: "Video1", mime_type: "video/mp4", data: "AAAA" });
      expect(editParts[1]).toMatchObject({ type: "image", name: "Image1", mime_type: "image/png", data: "BBBB" });
      expect(editParts[2]?.type).toBe("text");
      expect(String(editParts[2]?.text)).toContain("[# Sources <VIDEO_0>@Video1]");
      expect(String(editParts[2]?.text)).toContain("[# References <IMAGE_REF_0>@Image1]");
      expect(String(editParts[2]?.text)).toContain("make into a anime style");

      const extendBuilt = buildOmniVideoCreatePayload({
        model: "gemini-omni-1.2-flash",
        prompt: "extend this video seamlessly",
        task: "extend",
        sourceVideoBase64: "AAAA",
        durationSeconds: 7,
        aspectRatio: "9:16",
      });
      expect(extendBuilt.task).toBe("extend");
      expect(extendBuilt.payload.generation_config).toEqual({
        video_config: { task: "extend" },
      });
      // Extend omits aspect_ratio while keeping duration
      expect(extendBuilt.payload.response_format).toEqual({
        type: "video",
        resolution: "720p",
        delivery: "inline",
        duration: "7s",
      });
    });

    it("routes style-transfer video edits ('make into a anime style'), attaches source video by default, and retries speech edits cleanly", async () => {
      expect(isGenerativeVideoEditPrompt("make into a anime style")).toBe(true);
      expect(isGenerativeVideoEditPrompt("speed up 2x")).toBe(false);

      const pipelineDecision = await decideVideoPipeline({
        prompt: "make into a anime style",
        hasVideo: true,
      });
      expect(pipelineDecision.decision).toBe("veo");
      expect(pipelineDecision.task).toBe("video_to_video");
      expect(pipelineDecision.suggestedModel).toBe("gemini-omni-1.2-flash");

      const plan = await planAgentToolCall({
        prompt: "make into a anime style",
      });
      expect(plan.toolName).toBe("veo_video_generate");
      expect(plan.toolArgs.task).toBe("edit");
      expect(plan.toolArgs.useSourceClip).toBe(true);

      const tempDir = mkdtempSync(join(tmpdir(), "bavk-omni-edit-"));
      try {
        const srcMp4 = join(tempDir, "source_with_audio.mp4");
        const editedSilentMp4 = join(tempDir, "edited_silent.mp4");
        const srcProc = Bun.spawn(
          [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=0x1e293b:s=160x90:d=1",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=44100:cl=mono",
            "-c:v",
            "libx264",
            "-t",
            "1",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            srcMp4,
          ],
          { stdout: "ignore", stderr: "ignore" }
        );
        expect(await srcProc.exited).toBe(0);

        const editedProc = Bun.spawn(
          [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=0xf43f5e:s=160x90:d=1",
            "-c:v",
            "libx264",
            "-t",
            "1",
            "-pix_fmt",
            "yuv420p",
            editedSilentMp4,
          ],
          { stdout: "ignore", stderr: "ignore" }
        );
        expect(await editedProc.exited).toBe(0);
        const editedSilentB64 = readFileSync(editedSilentMp4).toString("base64");

        // Speech-edit error -> strips audio -> polls pending interaction -> restores audio
        const createPayloads: any[] = [];
        let polledId: string | undefined;
        const editRes = await generateVeoVideo(
          {
            prompt: "make into a anime style",
            sourceVideoPath: srcMp4,
            targetDir: tempDir,
          },
          () =>
            ({
              interactions: {
                create: async (params: any) => {
                  createPayloads.push(params);
                  if (createPayloads.length === 1) {
                    throw new Error("UNABLE_TO_PROCESS_SPEECH_EDITS: Cannot process speech edits on Video1");
                  }
                  return { id: "int_poll_edit_1", status: "in_progress" };
                },
                get: async (id: string) => {
                  polledId = id;
                  return {
                    id,
                    status: "completed",
                    outputs: [{ type: "video", data: editedSilentB64 }],
                  };
                },
              },
            }) as any
        );

        expect(createPayloads).toHaveLength(2);
        expect(createPayloads[0].generation_config).toEqual({ video_config: { task: "edit" } });
        expect(createPayloads[0].response_format?.aspect_ratio).toBeUndefined();
        expect(createPayloads[0].response_format?.duration).toBeUndefined();
        expect(createPayloads[0].input?.[0]?.name).toBe("Video1");
        expect(createPayloads[1].input?.[0]?.name).toBe("Video1");
        expect(polledId).toBe("int_poll_edit_1");
        expect(editRes.task).toBe("edit");

        const outPath = join(tempDir, editRes.videoFilename);
        expect(existsSync(outPath)).toBe(true);
        const probeOut = Bun.spawn(
          [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "csv=p=0",
            outPath,
          ],
          { stdout: "pipe", stderr: "ignore" }
        );
        const audioType = (await new Response(probeOut.stdout).text()).trim();
        await probeOut.exited;
        expect(audioType).toBe("audio");

        // Tool invocation preserves task="edit" even when useSourceClip wasn't explicitly set
        const toolExecRes = await veoGenerateTool.execute(
          { prompt: "make into a anime style" },
          {
            targetVideoPath: srcMp4,
            safeVideoFilename: "source_with_audio.mp4",
            videoDir: tempDir,
            audioDir: tempDir,
            recordId: "test_edit_1",
          }
        );
        expect((toolExecRes as any).task).toBe("edit");
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    }, 20000);

    it("splits videos >15s dynamically by input duration, streams live progress, combines into playable output, and surfaces real Vertex AI errors", async () => {
      // 1) Segment planning: 30s -> 15s + 15s (2 calls), 57.3s -> 4 chunks, 31s avoids <3s sliver
      const plan30 = computeVideoSegmentPlan(30, 15);
      expect(plan30).toEqual([
        { index: 0, startSeconds: 0, durationSeconds: 15 },
        { index: 1, startSeconds: 15, durationSeconds: 15 },
      ]);
      const plan57 = computeVideoSegmentPlan(57.3, 15);
      expect(plan57).toHaveLength(4);
      expect(plan57.map((s) => s.durationSeconds)).toEqual([15, 15, 15, 12.3]);
      const plan31 = computeVideoSegmentPlan(31, 15);
      expect(plan31.map((s) => s.durationSeconds)).toEqual([15, 8, 8]);

      const tempDir = mkdtempSync(join(tmpdir(), "bavk-omni-multi-"));
      try {
        // 2) Create a real 20s MP4 (should split into 15s + 5s = 2 Omni calls)
        const src20 = join(tempDir, "src20s.mp4");
        const segOut15 = join(tempDir, "mock_seg15.mp4");
        const segOut5 = join(tempDir, "mock_seg5.mp4");

        const mkSrc = Bun.spawn(
          [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=0x1e293b:s=320x180:d=20:r=15",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=44100:cl=mono",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-t",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            src20,
          ],
          { stdout: "ignore", stderr: "ignore" }
        );
        expect(await mkSrc.exited).toBe(0);

        const mkSeg = async (path: string, dur: number, color: string) => {
          const p = Bun.spawn(
            [
              "ffmpeg",
              "-y",
              "-f",
              "lavfi",
              "-i",
              `color=c=${color}:s=320x180:d=${dur}:r=15`,
              "-c:v",
              "libx264",
              "-preset",
              "ultrafast",
              "-t",
              `${dur}`,
              "-pix_fmt",
              "yuv420p",
              path,
            ],
            { stdout: "ignore", stderr: "ignore" }
          );
          expect(await p.exited).toBe(0);
          return readFileSync(path).toString("base64");
        };

        const seg15B64 = await mkSeg(segOut15, 15, "0xec4899");
        const seg5B64 = await mkSeg(segOut5, 5, "0x06b6d4");

        let omniCalls = 0;
        const progressLog: OmniProgressEvent[] = [];
        const multiRes = await generateVeoVideo(
          {
            prompt: "make it into 2d anime style",
            task: "edit",
            sourceVideoPath: src20,
            targetDir: tempDir,
            onProgress: (ev) => progressLog.push(ev),
          },
          () =>
            ({
              interactions: {
                create: async (params: any) => {
                  omniCalls += 1;
                  expect(params.generation_config).toEqual({ video_config: { task: "edit" } });
                  expect(params.response_format?.duration).toBeUndefined();
                  return {
                    id: `int_seg_${omniCalls}`,
                    status: "completed",
                    outputs: [
                      {
                        type: "video",
                        data: omniCalls === 1 ? seg15B64 : seg5B64,
                      },
                    ],
                  };
                },
              },
            }) as any
        );

        expect(multiRes.success).toBe(true);
        expect(multiRes.segmentsProcessed).toBe(2);
        expect(omniCalls).toBe(2);
        expect(multiRes.durationSeconds).toBeGreaterThanOrEqual(19);
        expect(progressLog.some((p) => p.step.includes("Splitting"))).toBe(true);
        expect(progressLog.some((p) => p.step.includes("segment 1/2"))).toBe(true);
        expect(progressLog.some((p) => p.step.includes("segment 2/2"))).toBe(true);
        expect(progressLog.some((p) => p.step.includes("Combining"))).toBe(true);

        const combinedPath = join(tempDir, multiRes.videoFilename);
        expect(existsSync(combinedPath)).toBe(true);
        const probeCombined = Bun.spawn(
          [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            combinedPath,
          ],
          { stdout: "pipe", stderr: "ignore" }
        );
        const combinedDur = Number.parseFloat(
          (await new Response(probeCombined.stdout).text()).trim()
        );
        await probeCombined.exited;
        expect(combinedDur).toBeGreaterThanOrEqual(19);

        // 3) Policy / API failure returns success:false with clear error instead of silent 5s blank clip
        const rejectedRes = await generateVeoVideo(
          {
            prompt: "make it into 2d anime style",
            task: "edit",
            sourceVideoPath: segOut5,
            targetDir: tempDir,
          },
          () =>
            ({
              interactions: {
                create: async () => {
                  throw new Error(
                    '400 {"error":{"message":"This input contains certain prominent individuals that violate Responsible AI practices.","code":"prohibited_content"}}'
                  );
                },
              },
            }) as any
        );
        expect(rejectedRes.success).toBe(false);
        expect(rejectedRes.videoFilename).toBe("");
        expect(rejectedRes.error).toContain("prohibited_content");
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    }, 20000);
  });

  describe("Openverse Sound Effects API integration", () => {
    it("builds Openverse /v1/audio/ search URLs, falls back across sources on 0 Freesound hits, and rejects unsafe stream URLs", async () => {
      const builtUrl = new URL(
        buildOpenverseAudioSearchUrl({
          q: "whoosh",
          source: "freesound",
          length: "shortest",
          licenseType: "commercial",
          pageSize: 8,
        })
      );
      expect(builtUrl.origin).toBe("https://api.openverse.org");
      expect(builtUrl.pathname).toBe("/v1/audio/");
      expect(builtUrl.searchParams.get("source")).toBe("freesound");
      expect(builtUrl.searchParams.get("length")).toBe("shortest");
      expect(builtUrl.searchParams.get("license_type")).toBe("commercial");

      const requestedUrls: string[] = [];
      const res = await searchOpenverseAudio(
        { q: "custom-foley-999", length: "shortest", pageSize: 5 },
        async (input) => {
          const urlStr = String(input);
          requestedUrls.push(urlStr);
          if (urlStr.includes("source=freesound")) {
            return new Response(
              JSON.stringify({ result_count: 0, page_count: 0, page_size: 5, page: 1, results: [] }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }
          return new Response(
            JSON.stringify({
              result_count: 1,
              page_count: 1,
              page_size: 5,
              page: 1,
              results: [
                {
                  id: "abc-123",
                  title: "Foley Step",
                  url: "https://cdn.freesound.org/previews/1/1_1-hq.mp3",
                  duration: 620,
                  license: "cc0",
                  source: "wikimedia_audio",
                  tags: [{ name: "foley" }],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      );

      expect(requestedUrls.some((u) => u.includes("source=freesound"))).toBe(true);
      expect(requestedUrls.some((u) => !u.includes("source=freesound"))).toBe(true);
      expect(res.sourceFilter).toBe("all");
      expect(res.results).toHaveLength(1);
      expect(res.results[0]!.durationSeconds).toBe(0.62);

      // SSRF protection on stream proxy URL validator + endpoint
      expect(isAllowedAudioStreamUrl("https://127.0.0.1/test.mp3")).toBeNull();
      expect(isAllowedAudioStreamUrl("https://cdn.freesound.org/previews/1.mp3")).not.toBeNull();
      const badStreamRes = await server.fetch(
        new Request("http://localhost:3000/api/audio/openverse/stream?url=http://127.0.0.1:8080/x.mp3")
      );
      expect(badStreamRes.status).toBe(400);

      // Gemini workflow registers sound_effects tool & routes SFX prompts
      const bundle = getNeonToolBundle({ activeSkills: [], baseInstruction: "test" });
      expect(bundle.functionDeclarations.some((fn) => fn.name === "sound_effects")).toBe(true);
      expect(soundEffectsTool.name).toBe("sound_effects");

      const prevKey = process.env.GOOGLE_CLOUD_API_KEY;
      const prevAlt = process.env.GOOGLE_API_KEY;
      process.env.GOOGLE_CLOUD_API_KEY = "";
      process.env.GOOGLE_API_KEY = "";
      try {
        const sfxPrompt = "add a whoosh sound effect at 2.5s";
        const sfxPlan = await planAgentToolCall({ prompt: sfxPrompt, modeOverride: "sound_effects" });
        expect(sfxPlan.toolName).toBe("sound_effects");
        expect(sfxPlan.toolArgs.query).toBe("whoosh");
        expect(sfxPlan.toolArgs.startSeconds).toBe(2.5);
        expect(sfxPlan.skillsUsed).toContain("video-captions-and-sfx");
        expect(matchSkillsByTrigger(sfxPrompt).map((skill) => skill.name)).toContain("video-captions-and-sfx");

        const preview = await planAgentToolCall({
          prompt: "Find a camera shutter sound effect at 1:12.5",
          modeOverride: "sfx",
        });
        expect(preview.toolArgs).toEqual({
          action: "search",
          query: "camera shutter",
          startSeconds: 72.5,
        });

        const mutePlan = await planAgentToolCall({
          prompt: "remove sound from this video",
        });
        expect(mutePlan.toolName).toBe("remove_audio");
      } finally {
        process.env.GOOGLE_CLOUD_API_KEY = prevKey;
        process.env.GOOGLE_API_KEY = prevAlt;
      }
    });
  });
});
