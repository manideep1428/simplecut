import { describe, expect, it, spyOn } from "bun:test";
import { Sandbox } from "e2b";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as convex from "./convex-client";
import * as studio from "./gemini-studio";
import * as vertex from "./gemini-veo-client";
import {
  executeGeminiChatLoop,
  geminiRoutes,
  resolveChatSessionPriorHistory,
} from "./gemini-routes";
import { getServiceAccountPath } from "./gemini-veo-client";
import { matchSkillsByTrigger, parseSkillContent } from "./agent-skills";
import { getNeonToolBundle, getTool, type WorkflowContext } from "./gemini-agent-workflow";
import { describeTimeline, timelineSchema } from "./plugins/timeline";
import { BUNDLED_PLUGIN_SKILLS, BUNDLED_PROJECT_SKILLS } from "./bundled-assets";
import { buildVertexOAuthGenAiClientForWorkers } from "./vertex-workers-auth";
import workerEntry from "./worker";
import {
  getAllowedCorsOrigins,
  getBavkEnvironment,
  getBavkFrontendUrl,
  getBavkInternalSecret,
  getEnvScopedConvexUrl,
  isCorsOriginAllowed,
} from "./env-config";
import {
  DEFAULT_E2B_MAX_SESSION_MS,
  DEFAULT_E2B_TIMEOUT_MS,
  MAX_E2B_TIMEOUT_MS,
  disposeIdleE2BSandboxes,
  getE2BConfig,
  normalizeE2BTimeoutMs,
  runMediaTaskInE2B,
} from "./plugins/e2b-sandbox";
import * as runtimeIo from "./runtime-io";
import { BunnyStorageProvider } from "./storage/provider";
import {
  beginUpload,
  createBunnyObjectStore,
  getWorkerObjectStore,
  publishUpload,
  putUploadPart,
} from "./storage/worker-uploads";

function makeAuthHeaders(userId: string): Record<string, string> {
  const internalSecret = process.env.BAVK_INTERNAL_SECRET?.trim();
  return {
    "Content-Type": "application/json",
    "x-workos-user-id": userId,
    ...(internalSecret ? { "x-bavk-internal-secret": internalSecret } : {}),
  };
}

describe("editable timeline plugins", () => {
  const video = {
    trackId: "main", elementId: "video-1", type: "video" as const,
    startSeconds: 0, durationSeconds: 5, selected: true, atPlayhead: false, canMix: true,
  };
  const audio = { ...video, trackId: "music", elementId: "music-1", type: "audio" as const, selected: false };
  const timeline = { sceneId: "scene", clips: [video, audio] };
  const context: WorkflowContext = { audioDir: "", videoDir: "", recordId: "test", timeline };
  const zoom = (args: object, ctx = context) => getTool("animate_clip_zoom")!.execute(args, ctx);
  const mix = (args: object, ctx = context) => getTool("mix_clip_audio")!.execute(args, ctx);

  it("activates all four skills by prompt and declares both native tools to Gemini", () => {
    const activeSkills = matchSkillsByTrigger("Slow zoom then a punch-in. Fade the music and duck audio.");
    const bundle = getNeonToolBundle({ activeSkills, baseInstruction: "" });
    for (const name of ["slow-zoom", "punch-in", "audio-fades", "audio-ducking"]) {
      expect(bundle.systemInstruction).toContain('<skill_content name="' + name + '">');
    }
    const tools = bundle.functionDeclarations.map(tool => tool.name);
    expect(tools).toContain("animate_clip_zoom");
    expect(tools).toContain("mix_clip_audio");
    expect(describeTimeline(timeline)).not.toContain("video-1");
    expect(timelineSchema.safeParse({ ...timeline, clips: Array(65).fill(video) }).success).toBe(false);
  });

  it("targets the selected visual, respects local times and restores a punch-in", async () => {
    const push = await zoom({ motion: "push_in", factor: 1.2 });
    expect(push.target.elementId).toBe("video-1");
    expect(push.points).toEqual([{ seconds: 0, value: 1 }, { seconds: 5, value: 1.2 }]);
    const pull = await zoom({ motion: "pull_out", startSeconds: 2 });
    expect(pull.points).toEqual([{ seconds: 2, value: 1.12 }, { seconds: 5, value: 1 }]);
    const punch = await zoom({ motion: "punch_in", startSeconds: 1, durationSeconds: 1 });
    expect(punch.points).toEqual([
      { seconds: 1, value: 1 }, { seconds: 1.15, value: 1.25 },
      { seconds: 1.85, value: 1.25 }, { seconds: 2, value: 1 },
    ]);
  });

  it("anchors fades to clip edges and restores audio after timed ducking", async () => {
    const intro = await mix({ operation: "fade_in", durationSeconds: 2 });
    expect(intro.target.elementId).toBe("video-1");
    expect(intro.points).toEqual([{ seconds: 0, value: -60 }, { seconds: 2, value: 0 }]);
    const outro = await mix({ operation: "fade_out", source: "audio" });
    expect(outro.target.elementId).toBe("music-1");
    expect(outro.points).toEqual([{ seconds: 4, value: 0 }, { seconds: 5, value: -60 }]);
    const dip = await mix({ operation: "duck", clipIndex: 2, startSeconds: 1, durationSeconds: 3 });
    expect(dip.points).toEqual([
      { seconds: 1, value: 0 }, { seconds: 1.2, value: -12 },
      { seconds: 3.8, value: -12 }, { seconds: 4, value: 0 },
    ]);
  });

  it("rejects ambiguous, missing, muted, incompatible and out-of-bounds requests", async () => {
    const ambiguous = { ...context, timeline: { ...timeline, clips: [video, { ...video, elementId: "v2" }] } };
    expect((await zoom({ motion: "push_in" }, ambiguous)).success).toBe(false);
    expect((await zoom({ motion: "push_in" }, { ...context, timeline: undefined })).success).toBe(false);
    expect((await zoom({ motion: "push_in", clipIndex: 2 })).success).toBe(false);
    expect((await zoom({ motion: "push_in", factor: 99 })).success).toBe(false);
    expect((await zoom({ motion: "push_in", startSeconds: 4, durationSeconds: 2 })).success).toBe(false);
    expect((await mix({ operation: "duck" })).success).toBe(false);
    expect((await mix({ operation: "fade_out", durationSeconds: 8 })).success).toBe(false);
    expect((await mix({ operation: "fade_in" }, {
      ...context, timeline: { ...timeline, clips: [{ ...video, canMix: false }, audio] },
    })).success).toBe(false);
  });
});

describe("persistent server background edit jobs", () => {
  it("requires authentication to start, query, or stop background edit jobs", async () => {
    const startRes = await geminiRoutes.request("/edit-jobs/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "Add captions",
        attachments: [],
        thinkingLevel: "medium",
        projectId: "proj_unauth",
      }),
    });
    expect(startRes.status).toBe(401);

    const latestRes = await geminiRoutes.request("/edit-jobs/latest");
    expect(latestRes.status).toBe(401);

    const stopRes = await geminiRoutes.request("/edit-jobs/fake-id/stop", {
      method: "POST",
    });
    expect(stopRes.status).toBe(401);
  });

  it("keeps job alive across client disconnects, enforces user isolation, and stops ONLY when the owner clicks stop", async () => {
    const originalApiKey = process.env.GOOGLE_CLOUD_API_KEY;
    const originalGeminiKey = process.env.GEMINI_API_KEY;
    process.env.GOOGLE_CLOUD_API_KEY = "test-key-for-background-edit";

    const oldSecret = process.env.BAVK_INTERNAL_SECRET;
    process.env.BAVK_INTERNAL_SECRET = "edit-job-test-proxy";
    const job = { jobId: "edit-job-test-isolated-1", ownerId: "user_alice_edit",
      projectId: "proj_alice_1", status: "running" as "running" | "stopped", stopRequestedByUser: false };
    const owner = spyOn(convex, "convexGetProjectOwner").mockResolvedValue(job.ownerId);
    const claim = spyOn(convex, "convexStartEditJob").mockResolvedValueOnce({ created: true, job })
      .mockResolvedValue({ created: false, job });
    const read = spyOn(convex, "convexReadEditJob").mockResolvedValue(job);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const update = spyOn(convex, "convexUpdateEditJob").mockImplementation(async () => {
      await blocked;
      return { jobId: job.jobId, stopped: job.stopRequestedByUser };
    });
    const stop = spyOn(convex, "convexStopEditJob").mockImplementation(async () => {
      job.status = "stopped";
      job.stopRequestedByUser = true;
      return true;
    });
    try {
      const aliceHeaders = makeAuthHeaders("user_alice_edit");
      const bobHeaders = makeAuthHeaders("user_bob_edit");
      const clientDisconnect = new AbortController();

      const startRes = await geminiRoutes.request("/edit-jobs/start", {
        method: "POST",
        headers: aliceHeaders,
        signal: clientDisconnect.signal,
        body: JSON.stringify({
          jobId: "edit-job-test-isolated-1",
          userMessageId: "u_1",
          modelMessageId: "m_1",
          text: "Add punchy captions and zoom effect",
          attachments: [],
          thinkingLevel: "medium",
          projectId: "proj_alice_1",
        }),
      });
      expect(startRes.status).toBe(202);
      const startJson = (await startRes.json()) as {
        ok: boolean;
        job: {
          jobId: string;
          ownerId: string;
          status: string;
          stopRequestedByUser: boolean;
        };
      };
      expect(startJson.ok).toBe(true);
      expect(startJson.job.jobId).toBe("edit-job-test-isolated-1");
      expect(startJson.job.ownerId).toBe("user_alice_edit");
      expect(startJson.job.stopRequestedByUser).toBe(false);

      // Simulate frontend closing / browser tab aborting after request was submitted
      clientDisconnect.abort();
      const replay = await geminiRoutes.request("/edit-jobs/start", {
        method: "POST", headers: aliceHeaders,
        body: JSON.stringify({ jobId: job.jobId, projectId: job.projectId, text: "Add punchy captions and zoom effect",
          thinkingLevel: "medium", attachments: [], userMessageId: "u_1", modelMessageId: "m_1" }),
      });
      expect(replay.status).toBe(200);
      expect(claim).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenCalledTimes(1);

      // Another user must NOT read or stop Alice's background job
      const bobGetRes = await geminiRoutes.request(
        "/edit-jobs/edit-job-test-isolated-1",
        { headers: bobHeaders },
      );
      expect(bobGetRes.status).toBe(404);

      const bobStopRes = await geminiRoutes.request(
        "/edit-jobs/edit-job-test-isolated-1/stop",
        { method: "POST", headers: bobHeaders },
      );
      expect(bobStopRes.status).toBe(404);

      // Alice's job stays alive after clientDisconnect.abort() — check before explicit Stop
      const aliceGetBeforeStop = await geminiRoutes.request(
        "/edit-jobs/edit-job-test-isolated-1",
        { headers: aliceHeaders },
      );
      expect(aliceGetBeforeStop.status).toBe(200);
      const beforeJson = (await aliceGetBeforeStop.json()) as {
        ok: boolean;
        job: { stopRequestedByUser: boolean };
      };
      expect(beforeJson.job.stopRequestedByUser).toBe(false);

      // Explicit user stop cancels the server job and sets stopRequestedByUser = true
      const aliceStopRes = await geminiRoutes.request(
        "/edit-jobs/edit-job-test-isolated-1/stop",
        { method: "POST", headers: aliceHeaders },
      );
      expect(aliceStopRes.status).toBe(200);
      const stopJson = (await aliceStopRes.json()) as {
        ok: boolean;
        job: { status: string; stopRequestedByUser: boolean };
      };
      expect(stopJson.ok).toBe(true);
      if (stopJson.job.status === "stopped") {
        expect(stopJson.job.stopRequestedByUser).toBe(true);
      }
    } finally {
      job.stopRequestedByUser = true;
      release();
      await Bun.sleep(1);
      for (const mock of [claim, owner, read, update, stop]) mock.mockRestore();
      if (oldSecret === undefined) delete process.env.BAVK_INTERNAL_SECRET;
      else process.env.BAVK_INTERNAL_SECRET = oldSecret;
      if (originalApiKey === undefined) {
        delete process.env.GOOGLE_CLOUD_API_KEY;
      } else {
        process.env.GOOGLE_CLOUD_API_KEY = originalApiKey;
      }
      if (originalGeminiKey !== undefined) {
        process.env.GEMINI_API_KEY = originalGeminiKey;
      }
    }
  });

  it("reconstructs Gemini priorHistory from historyTurns when in-memory chatSessions misses after restart or reload", () => {
    const reconstructed = resolveChatSessionPriorHistory({
      previousInteractionId: "missing-after-server-restart",
      historyTurns: [
        { role: "user", text: "Cut the intro to 3 seconds" },
        { role: "model", text: "Trimmed intro clip to 0:00–0:03." },
      ],
    });

    expect(reconstructed).toEqual([
      { role: "user", parts: [{ text: "Cut the intro to 3 seconds" }] },
      { role: "model", parts: [{ text: "Trimmed intro clip to 0:00–0:03." }] },
    ]);
  });
});

describe("E2B 24h session limit, 1h idle reuse & resilient video retries", () => {
  it("uses the managed TLS gateway, preserves custom domains and stops on a nested hostname error", async () => {
    const names = ["E2B_API_KEY", "E2B_DISABLED", "E2B_DOMAIN", "E2B_API_URL", "E2B_SANDBOX_URL"];
    const previous = names.map(name => [name, process.env[name]] as const);
    const endpoints: unknown[] = [];
    const create = spyOn(Sandbox, "create").mockImplementation(async (...args: unknown[]) => {
      const opts = args[1] as { domain?: string; sandboxUrl?: string };
      endpoints.push([opts.domain, opts.sandboxUrl]);
      throw new TypeError("fetch failed", { cause: { code: "ERR_TLS_CERT_ALTNAME_INVALID" } });
    });
    try {
      for (const name of names) delete process.env[name];
      process.env.E2B_API_KEY = "test-gateway-config";
      for (const domain of ["", "example.test"]) {
        process.env.E2B_DOMAIN = domain;
        const result = await runMediaTaskInE2B({
          inputs: [], commands: ["true"], outputRemotePath: "/workspace/out/atlas.png",
          outputLocalPath: join(tmpdir(), "unused-gateway.png"),
        });
        expect(result.success).toBe(false);
        expect(result.error).toContain("certificate verification failed");
      }
      expect(endpoints).toEqual([[undefined, "https://sandbox.e2b.app"], ["example.test", undefined]]);
    } finally {
      create.mockRestore();
      for (const [name, value] of previous) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it("closes a sandbox on certificate failure without provisioning replacements", async () => {
    const key = process.env.E2B_API_KEY;
    const disabled = process.env.E2B_DISABLED;
    process.env.E2B_API_KEY = "certificate-failure-test";
    delete process.env.E2B_DISABLED;
    let creates = 0;
    let kills = 0;
    try {
      const result = await runMediaTaskInE2B({
        inputs: [], commands: ["true"], outputRemotePath: "/workspace/out/atlas.png",
        outputLocalPath: join(tmpdir(), "unused-atlas.png"),
      }, async () => ({
        sandboxId: "cert-test-" + ++creates,
        files: { write: async () => {}, read: async () => new Uint8Array() },
        commands: { run: async () => { throw new Error("unknown certificate verification error"); } },
        kill: async () => { kills++; },
      }));
      expect(result.success).toBe(false);
      expect(creates).toBe(1);
      expect(kills).toBe(1);
    } finally {
      if (key === undefined) delete process.env.E2B_API_KEY;
      else process.env.E2B_API_KEY = key;
      if (disabled === undefined) delete process.env.E2B_DISABLED;
      else process.env.E2B_DISABLED = disabled;
    }
  });

  it("keeps the selected media template when the team cannot resize sandboxes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fixed-template-"));
    const saved = { apiKey: process.env.E2B_API_KEY, disabled: process.env.E2B_DISABLED };
    process.env.E2B_API_KEY = "fixed-template-test";
    delete process.env.E2B_DISABLED;
    const calls: unknown[] = [];
    const create = spyOn(Sandbox, "create").mockImplementation(async (...args: unknown[]) => {
      const [template, opts] = args as [string, { cpuCount?: number; memoryMB?: number }];
      calls.push([template, opts.cpuCount, opts.memoryMB]);
      if (calls.length === 1) throw new Error("400: Resizable templates are not enabled for your team");
      return {
        sandboxId: "fixed-test",
        files: { read: async () => new Response(Uint8Array.of(1)).body },
        commands: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) },
        kill: async () => {},
      } as unknown as Sandbox;
    });
    try {
      const result = await runMediaTaskInE2B({
        template: "fixed-test-media", cpuCount: 4, memoryMB: 4096, inputs: [],
        commands: ["touch /workspace/out/test.png"],
        outputRemotePath: "/workspace/out/test.png", outputLocalPath: join(dir, "test.png"),
      });
      expect(result.success).toBe(true);
      expect(calls).toEqual([["fixed-test-media", 4, 4096], ["fixed-test-media", undefined, undefined]]);
    } finally {
      create.mockRestore();
      if (saved.apiKey === undefined) delete process.env.E2B_API_KEY;
      else process.env.E2B_API_KEY = saved.apiKey;
      if (saved.disabled === undefined) delete process.env.E2B_DISABLED;
      else process.env.E2B_DISABLED = saved.disabled;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports 1h idle TTL, 24h Pro max session, compute normalization, and request timeouts", () => {
    const prevTemplate = process.env.E2B_TEMPLATE;
    const prevTimeout = process.env.E2B_TIMEOUT_MS;
    const prevMax = process.env.E2B_MAX_SESSION_MS;
    const prevCpu = process.env.E2B_CPU_COUNT;
    const prevMem = process.env.E2B_MEMORY_MB;
    try {
      delete process.env.E2B_TEMPLATE;
      delete process.env.E2B_TIMEOUT_MS;
      delete process.env.E2B_MAX_SESSION_MS;
      process.env.E2B_CPU_COUNT = "4";
      process.env.E2B_MEMORY_MB = "4096";

      const cfg = getE2BConfig();
      expect(cfg.defaultTemplate).toBe("simplecut-media");
      expect(cfg.defaultTimeoutMs).toBe(DEFAULT_E2B_TIMEOUT_MS);
      expect(DEFAULT_E2B_TIMEOUT_MS).toBe(3_600_000);
      expect(MAX_E2B_TIMEOUT_MS).toBe(86_400_000);
      expect(DEFAULT_E2B_MAX_SESSION_MS).toBe(86_400_000);
      expect(cfg.maxSessionMs).toBe(86_400_000);
      expect(cfg.cpuCount).toBe(4);
      expect(cfg.memoryMB).toBe(4096);
      expect(normalizeE2BTimeoutMs(86_400_000)).toBe(86_400_000);
      expect(normalizeE2BTimeoutMs(999_999_999)).toBe(86_400_000);
    } finally {
      if (prevTemplate === undefined) delete process.env.E2B_TEMPLATE;
      else process.env.E2B_TEMPLATE = prevTemplate;
      if (prevTimeout === undefined) delete process.env.E2B_TIMEOUT_MS;
      else process.env.E2B_TIMEOUT_MS = prevTimeout;
      if (prevMax === undefined) delete process.env.E2B_MAX_SESSION_MS;
      else process.env.E2B_MAX_SESSION_MS = prevMax;
      if (prevCpu === undefined) delete process.env.E2B_CPU_COUNT;
      else process.env.E2B_CPU_COUNT = prevCpu;
      if (prevMem === undefined) delete process.env.E2B_MEMORY_MB;
      else process.env.E2B_MEMORY_MB = prevMem;
    }
  });

  it("keeps sandbox idle for 1h between tasks, scrubs per-job files, and retries dead sandboxes until success", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "bavk-e2b-idle-"));
    const sampleIn = join(tempDir, "clip.mp4");
    const sampleOut1 = join(tempDir, "out1.mp4");
    const sampleOut2 = join(tempDir, "out2.mp4");
    writeFileSync(sampleIn, new Uint8Array([1, 2, 3, 4]));

    const prevKey = process.env.E2B_API_KEY;
    const prevDisabled = process.env.E2B_DISABLED;
    process.env.E2B_API_KEY = "e2b_idle_pool_test_key";
    delete process.env.E2B_DISABLED;

    try {
      await disposeIdleE2BSandboxes();

      let creates = 0;
      let kills = 0;
      const setTimeouts: number[] = [];

      const createPoolAwareHandle = async () => {
        creates++;
        const id = `sbx_pool_${creates}`;
        return {
          sandboxId: id,
          files: {
            write: async () => {
              if (id === "sbx_pool_1") {
                throw new Error("Simulated transient sandbox timeout mid-upload");
              }
            },
            read: async () => new Uint8Array([5, 6, 7, 8]),
          },
          commands: {
            run: async () => ({ exitCode: 0, stdout: "ok", stderr: "" }),
          },
          setTimeout: async (ms: number) => {
            setTimeouts.push(ms);
          },
          isRunning: async () => true,
          kill: async () => {
            kills++;
          },
        };
      };

      // Run 1: sbx_pool_1 fails mid-upload -> killed & retried automatically on sbx_pool_2 -> stays idle!
      const run1 = await runMediaTaskInE2B(
        {
          inputs: [{ localPath: sampleIn, remotePath: "/workspace/in/clip.mp4" }],
          commands: ["ffmpeg -y -i /workspace/in/clip.mp4 /workspace/out/out.mp4"],
          outputRemotePath: "/workspace/out/out.mp4",
          outputLocalPath: sampleOut1,
          keepIdle: true,
          timeoutMs: 3_600_000,
        },
        createPoolAwareHandle
      );

      expect(run1.success).toBe(true);
      expect(creates).toBe(2);
      expect(kills).toBe(1); // dead sbx_pool_1 killed; healthy sbx_pool_2 kept idle
      expect(setTimeouts).toContain(3_600_000);

      // Run 2: reuses warm idle sbx_pool_2 cleanly without calling create again
      const run2 = await runMediaTaskInE2B(
        {
          inputs: [{ localPath: sampleIn, remotePath: "/workspace/in/clip.mp4" }],
          commands: ["ffmpeg -y -i /workspace/in/clip.mp4 /workspace/out/out.mp4"],
          outputRemotePath: "/workspace/out/out.mp4",
          outputLocalPath: sampleOut2,
          keepIdle: true,
          timeoutMs: 3_600_000,
        },
        createPoolAwareHandle
      );

      expect(run2.success).toBe(true);
      expect(creates).toBe(2);
      expect(kills).toBe(1);

      await disposeIdleE2BSandboxes();
      expect(kills).toBe(2);
    } finally {
      await disposeIdleE2BSandboxes();
      rmSync(tempDir, { recursive: true, force: true });
      if (prevKey === undefined) delete process.env.E2B_API_KEY;
      else process.env.E2B_API_KEY = prevKey;
      if (prevDisabled === undefined) delete process.env.E2B_DISABLED;
      else process.env.E2B_DISABLED = prevDisabled;
    }
  });
});

describe("bavk local vs production environment config", () => {
  it("resolves local origins in dev and _PROD overrides + scoped CORS in production", () => {
    const prevEnv = { ...process.env };
    try {
      process.env.NODE_ENV = "development";
      delete process.env.BAVK_ENV;
      process.env.FRONTEND_URL_LOCAL = "http://localhost:3000/";
      process.env.FRONTEND_URL_PROD = "https://simplecut.example.com/";
      process.env.CORS_ORIGINS_PROD = "https://preview.simplecut.example.com";
      process.env.BAVK_INTERNAL_SECRET_LOCAL = "sec-local";
      process.env.BAVK_INTERNAL_SECRET_PROD = "sec-prod";
      process.env.CONVEX_URL_LOCAL = "http://127.0.0.1:3210";
      process.env.CONVEX_URL_PROD = "https://prod.convex.cloud";

      expect(getBavkEnvironment()).toBe("local");
      expect(getBavkFrontendUrl()).toBe("http://localhost:3000");
      expect(getBavkInternalSecret()).toBe("sec-local");
      expect(getEnvScopedConvexUrl()).toBe("http://127.0.0.1:3210");
      expect(isCorsOriginAllowed("http://localhost:3000")).toBe("http://localhost:3000");

      process.env.NODE_ENV = "production";
      expect(getBavkEnvironment()).toBe("production");
      expect(getBavkFrontendUrl()).toBe("https://simplecut.example.com");
      expect(getBavkInternalSecret()).toBe("sec-prod");
      expect(getEnvScopedConvexUrl()).toBe("https://prod.convex.cloud");
      expect(getAllowedCorsOrigins()).toContain("https://simplecut.example.com");
      expect(getAllowedCorsOrigins()).toContain("https://preview.simplecut.example.com");
      expect(isCorsOriginAllowed("https://simplecut.example.com")).toBe("https://simplecut.example.com");
      expect(isCorsOriginAllowed("https://evil.example.com")).toBeNull();
    } finally {
      process.env = prevEnv;
    }
  });

  it("materializes inline GCP service account JSON env vars for container/cloud hosting", () => {
    const prevEnv = { ...process.env };
    try {
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
        type: "service_account",
        project_id: "demo-project",
        client_email: "bot@demo-project.iam.gserviceaccount.com",
        private_key: "-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----\n",
      });
      const resolved = getServiceAccountPath();
      expect(resolved).toBeTruthy();
      expect(existsSync(resolved!)).toBe(true);
      expect(readFileSync(resolved!, "utf8")).toContain("bot@demo-project.iam.gserviceaccount.com");
    } finally {
      process.env = prevEnv;
    }
  });
});

describe("Cloudflare Workers bavk runtime compatibility", () => {
  it("serves /api/health and /api/workflow/skills from worker.fetch while syncing env bindings", async () => {
    const prevEnv = { ...process.env };
    try {
      let waitedPromise: Promise<unknown> | null = null;
      const ctx = {
        waitUntil(p: Promise<unknown>) {
          waitedPromise = p;
        },
      };

      const productionOrigin = "https://simplecut-ten.vercel.app";
      const healthRes = await workerEntry.fetch(
        new Request("https://bavk.example.workers.dev/api/health", {
          headers: { Origin: productionOrigin },
        }),
        {
          NODE_ENV: "production",
          BAVK_ENV: "production",
          FRONTEND_URL_PROD: productionOrigin,
          BAVK_INTERNAL_SECRET_PROD: "cf-worker-secret",
        },
        ctx
      );
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get("Access-Control-Allow-Origin")).toBe(productionOrigin);
      const healthBody = (await healthRes.json()) as {
        status: string;
        environment: string;
        internalAuthConfigured: boolean;
      };
      expect(healthBody.status).toBe("ok");
      expect(healthBody.environment).toBe("production");
      expect(healthBody.internalAuthConfigured).toBe(true);

      const skillsRes = await workerEntry.fetch(
        new Request("https://bavk.example.workers.dev/api/workflow/skills"),
        {},
        ctx
      );
      expect(skillsRes.status).toBe(200);
      const skillsBody = (await skillsRes.json()) as {
        success: boolean;
        count: number;
        skills: Array<{ name: string }>;
      };
      expect(skillsBody.success).toBe(true);
      expect(skillsBody.count).toBeGreaterThanOrEqual(10);
      for (const name of ["slow-zoom", "punch-in", "audio-fades", "audio-ducking"]) {
        expect(skillsBody.skills.map(s => s.name)).toContain(name);
      }
      expect(skillsBody.skills.map((s) => s.name)).toContain("doodle-video-editing");
      expect(waitedPromise).toBeNull();
    } finally {
      process.env = prevEnv;
    }
  });

  it("parses nested YAML metadata.triggers with pure JS fallback and bundles all built-in skills", () => {
    const raw = `---
name: worker-test-skill
description: Pure JS frontmatter test
allowed-tools: video_effects create_music
metadata:
  author: simplecut
  triggers: worker test, neon glow
---

Body text`;
    const parsed = parseSkillContent(raw, "bundle://worker-test-skill/SKILL.md", "worker-test-skill", "project");
    expect(parsed?.name).toBe("worker-test-skill");
    expect(parsed?.triggers).toEqual(["worker test", "neon glow"]);
    expect(parsed?.allowedTools).toEqual(["video_effects", "create_music"]);

    expect(BUNDLED_PROJECT_SKILLS.map((s) => s.name)).toEqual([
      "cinematic-veo-prompt",
      "doodle-video-editing",
      "video-captions-and-sfx",
    ]);
    expect(Object.keys(BUNDLED_PLUGIN_SKILLS)).toEqual([
      "2d-animations",
      "audio-mix",
      "clip-motion",
      "html-motion",
      "social-video",
      "story-animation",
      "video-effects",
    ]);
  });

  it("builds a Vertex AI client for Cloudflare Workers without browser-runtime project/location errors", () => {
    const client = buildVertexOAuthGenAiClientForWorkers({
      secrets: {
        client_email: "worker@demo-project.iam.gserviceaccount.com",
        private_key: "-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----\n",
      },
      projectId: "demo-project",
      location: "global",
    });
    expect(client).toBeDefined();
    expect(client.models).toBeDefined();
    expect(client.interactions).toBeDefined();
  });

  it("discards a partial tool call when the model attempt is retried", async () => {
    let attempts = 0;
    const mockClient = { models: { async *generateContentStream() {
      attempts++;
      if (attempts <= 2) {
        yield { candidates: [{ content: { parts: [{ functionCall: { name: "list_available_effects", args: {} } }] } }] };
        if (attempts === 1) throw Object.assign(new Error("RESOURCE EXHAUSTED"), { status: 429 });
      } else yield { text: "Finished." };
    } } };
    const results: string[] = [];
    await executeGeminiChatLoop({
      clientCandidates: [mockClient as any], modelCandidates: ["first-fixture", "fallback-fixture"],
      baseGenerationConfig: {}, baseInstruction: "Test", initialContents: [{ role: "user", parts: [{ text: "list" }] }],
      promptText: "list", interactionId: "model-retry", signal: new AbortController().signal,
      send: event => { if (event.type === "tool_result") results.push(event.toolName); },
    });
    expect(results).toEqual(["list_available_effects"]);
    expect(attempts).toBe(3);
  });

  it("reports a retryable error if a thought-only turn still has no answer after the retry", async () => {
    let attempts = 0;
    const model = { models: { async *generateContentStream() {
      attempts++;
      yield { candidates: [{ content: { parts: [{ thought: true, text: "thinking" }] } }] };
    } } };
    await expect(executeGeminiChatLoop({
      clientCandidates: [model as any], modelCandidates: ["thought-fixture"], baseGenerationConfig: {},
      baseInstruction: "Test", initialContents: [{ role: "user", parts: [{ text: "help" }] }],
      promptText: "help", interactionId: "empty-turn", signal: new AbortController().signal, send: () => {},
    })).rejects.toThrow("Please retry");
    expect(attempts).toBe(2);
  });

  it("separates thought summaries from main text output and synthesizes main output after MAX_TOOL_ROUNDS", async () => {
    const seenConfigs: Array<Record<string, unknown>> = [];
    let callCount = 0;
    const mockClient = {
      models: {
        async generateContentStream({ config }: { config: Record<string, unknown> }) {
          seenConfigs.push(config);
          callCount++;
          const currentCall = callCount;
          return {
            async *[Symbol.asyncIterator]() {
              if (currentCall <= 6) {
                yield {
                  candidates: [
                    {
                      content: {
                        parts: [
                          { thought: true, text: `Thinking round ${currentCall}... ` },
                          { functionCall: { name: "list_available_effects", args: {} } },
                        ],
                      },
                    },
                  ],
                };
              } else {
                yield {
                  candidates: [
                    {
                      finishReason: "STOP",
                      content: {
                        parts: [
                          { thought: true, text: "Synthesizing final answer." },
                          { text: "All effects are ready to use on your timeline." },
                        ],
                      },
                    },
                  ],
                };
              }
            },
          };
        },
      },
    };

    const events: Array<{ type: string; text?: string }> = [];
    const res = await executeGeminiChatLoop({
      clientCandidates: [mockClient as any],
      modelCandidates: ["gemini-3.8-flash"],
      baseGenerationConfig: { maxOutputTokens: 4096 },
      baseInstruction: "You are Simple Cut.",
      initialContents: [{ role: "user", parts: [{ text: "list effects" }] }],
      promptText: "list effects",
      interactionId: "test-thought-vs-main",
      signal: new AbortController().signal,
      send: (ev) => events.push(ev as { type: string; text?: string }),
    });

    expect(res.status).toBe("STOP");
    const thoughtText = events.filter((e) => e.type === "thought").map((e) => e.text).join("");
    const mainText = events.filter((e) => e.type === "text").map((e) => e.text).join("");
    expect(thoughtText).toContain("Thinking round 1");
    expect(thoughtText).toContain("Synthesizing final answer.");
    expect(thoughtText).not.toContain("All effects are ready to use");
    expect(mainText).toBe("All effects are ready to use on your timeline.");
    expect(mainText).not.toContain("Thinking round");
    // Final synthesis round runs without tool declarations so Gemini always produces main text.
    expect(seenConfigs).toHaveLength(7);
    expect(seenConfigs[6]?.tools).toBeUndefined();
  });

  it("falls back to a tool summary when Gemini emits only thoughts and no main text", async () => {
    let callCount = 0;
    const mockClient = {
      models: {
        async generateContentStream() {
          callCount++;
          const currentCall = callCount;
          return {
            async *[Symbol.asyncIterator]() {
              if (currentCall === 1) {
                yield {
                  candidates: [
                    {
                      content: {
                        parts: [
                          { thought: true, text: "Checking available effects..." },
                          { functionCall: { name: "list_available_effects", args: {} } },
                        ],
                      },
                    },
                  ],
                };
              } else {
                yield {
                  candidates: [
                    {
                      finishReason: "STOP",
                      content: {
                        parts: [{ thought: true, text: "Still only reasoning..." }],
                      },
                    },
                  ],
                };
              }
            },
          };
        },
      },
    };

    const events: Array<{ type: string; text?: string }> = [];
    await executeGeminiChatLoop({
      clientCandidates: [mockClient as any],
      modelCandidates: ["gemini-3.8-flash"],
      baseGenerationConfig: { maxOutputTokens: 4096 },
      baseInstruction: "You are Simple Cut.",
      initialContents: [{ role: "user", parts: [{ text: "list effects" }] }],
      promptText: "list effects",
      interactionId: "test-empty-main-fallback",
      signal: new AbortController().signal,
      send: (ev) => events.push(ev as { type: string; text?: string }),
    });

    const mainText = events.filter((e) => e.type === "text").map((e) => e.text).join("");
    expect(mainText).toContain("Available effects include");
    expect(mainText).not.toContain("list_available_effects");
    expect(mainText).not.toContain("Still only reasoning");
  });

  for (const scenario of ["disconnect", "failed terminal write", "timeout"] as const) {
    it(`publishes only confirmed edit completion after ${scenario}`, async () => {
      const oldSecret = process.env.BAVK_INTERNAL_SECRET;
      process.env.BAVK_INTERNAL_SECRET = "live-sse-proxy-secret";
      const jobId = "edit-" + scenario.replaceAll(" ", "-");
      const ownerId = "user_live_1";
      const projectId = "proj_live_1";
      let resume!: () => void;
      const ready = new Promise<void>(resolve => { resume = resolve; });
      let finished!: () => void;
      const terminal = new Promise<void>(resolve => { finished = resolve; });
      const timeout = new AbortController();
      const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
      const statuses: string[] = [];
      let round = 0;
      const model = {
        models: {
          async *generateContentStream() {
            await ready;
            const part = [
              { functionCall: { name: "plan_edit", args: { steps: [{ tool: "open_studio_editor", skills: [] }] } } },
              { functionCall: { name: "open_studio_editor", args: {} } },
              { text: "Prepared the Studio view." },
            ][round++];
            yield { candidates: [{ content: { parts: [part] } }] };
            if (scenario === "timeout") timeout.abort();
          },
        },
      } as unknown as NonNullable<ReturnType<typeof studio.getGeminiClient>>;
      const mocks = [
        spyOn(AbortSignal, "timeout").mockImplementation(ms =>
          ms === 3_600_000 ? timeout.signal : originalTimeout(ms)),
        spyOn(studio, "hasGeminiCredentials").mockReturnValue(true),
        spyOn(studio, "getGeminiClient").mockReturnValue(model),
        spyOn(vertex, "getGoogleGenAiClient").mockReturnValue(model),
        spyOn(convex, "convexListMediaRecords").mockResolvedValue([]),
        spyOn(convex, "convexListProjectMediaJobs").mockResolvedValue([]),
        spyOn(convex, "convexGetProjectOwner").mockResolvedValue(ownerId),
        spyOn(convex, "convexStartEditJob").mockResolvedValue({
          created: true, job: { jobId, ownerId, projectId, status: "queued" },
        }),
        spyOn(convex, "convexUpdateEditJob").mockImplementation(async patch => {
          if (patch.status) statuses.push(patch.status);
          if (patch.status === "completed" && scenario === "failed terminal write") {
            throw new Error("Simulated Convex outage");
          }
          if (patch.status === "completed" || patch.status === "failed") finished();
          return { jobId, stopped: false, status: patch.status };
        }),
      ];
      try {
        const res = await geminiRoutes.request("/edit-jobs/start", {
          method: "POST",
          headers: { ...makeAuthHeaders(ownerId), Accept: "text/event-stream" },
          body: JSON.stringify({ jobId, projectId, text: "Test edit", attachments: [], thinkingLevel: "medium" }),
        });
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/event-stream");
        if (scenario === "disconnect") {
          const reader = res.body!.getReader();
          expect(new TextDecoder().decode((await reader.read()).value)).toContain('"type":"job_started"');
          await reader.cancel();
          resume();
          await terminal;
          expect(statuses.at(-1)).toBe("completed");
          expect(statuses).not.toContain("stopped");
        } else {
          resume();
          const events = await res.text();
          expect(events).not.toContain('"type":"done"');
          if (scenario === "timeout") {
            expect(statuses).not.toContain("completed");
            expect(statuses.at(-1)).toBe("failed");
            expect(events).toContain("one-hour server limit");
          } else {
            expect(statuses.filter(status => status === "completed")).toHaveLength(3);
            expect(events).toContain('"type":"sync_lost"');
          }
        }
      } finally {
        resume();
        for (const mock of mocks) mock.mockRestore();
        if (oldSecret === undefined) delete process.env.BAVK_INTERNAL_SECRET;
        else process.env.BAVK_INTERNAL_SECRET = oldSecret;
      }
    });
  }
});

describe("Bunny worker object store & chunked upload fallback", () => {
  it("handles Range-based headObject, onlyIf, sha256 part deduplication, publishUpload merge, and batched cleanup", async () => {
    const oldEnv = {
      BUNNY_STORAGE_ZONE: process.env.BUNNY_STORAGE_ZONE,
      BUNNY_STORAGE_ACCESS_KEY: process.env.BUNNY_STORAGE_ACCESS_KEY,
      BUNNY_CDN_URL: process.env.BUNNY_CDN_URL,
      BUNNY_STORAGE_REGION: process.env.BUNNY_STORAGE_REGION,
    };
    process.env.BUNNY_STORAGE_ZONE = "test-zone";
    process.env.BUNNY_STORAGE_ACCESS_KEY = "test-key";
    process.env.BUNNY_CDN_URL = "https://cdn.example.test";
    process.env.BUNNY_STORAGE_REGION = "de";

    const objects = new Map<string, { data: Uint8Array; contentType: string }>();
    const requests: Array<{ method: string; key: string; range: string | null }> = [];
    const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const key = decodeURIComponent(new URL(url).pathname.replace(/^\/test-zone\/?/, ""));
      const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
      const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
      const range = headers.get("range");
      requests.push({ method, key, range });

      if (method === "HEAD") {
        // Real Bunny Edge Storage rejects HEAD with 401; verify our code never relies on HEAD.
        return new Response(null, { status: 401 });
      }
      if (method === "PUT") {
        const rawBody = init?.body ?? (input instanceof Request ? input.body : null);
        const bytes = rawBody
          ? new Uint8Array(await new Response(rawBody as BodyInit).arrayBuffer())
          : new Uint8Array(0);
        objects.set(key, {
          data: bytes,
          contentType: headers.get("content-type") || "application/octet-stream",
        });
        return new Response("", { status: 201 });
      }
      if (method === "DELETE") {
        objects.delete(key);
        return new Response("", { status: 200 });
      }
      if (method === "GET") {
        const stored = objects.get(key);
        if (!stored) return new Response("Not Found", { status: 404 });
        if (range) {
          const match = /^bytes=(\d+)-(\d*)$/i.exec(range.trim());
          if (!match) return new Response(null, { status: 416 });
          if (stored.data.byteLength === 0) {
            return new Response(new Uint8Array(0), {
              status: 200,
              headers: { "Content-Length": "0", "Content-Type": stored.contentType },
            });
          }
          const start = Number(match[1]);
          const end = match[2] ? Math.min(Number(match[2]), stored.data.byteLength - 1) : stored.data.byteLength - 1;
          if (start >= stored.data.byteLength || end < start) {
            return new Response(null, {
              status: 416,
              headers: { "Content-Range": `bytes */${stored.data.byteLength}` },
            });
          }
          const slice = stored.data.slice(start, end + 1);
          return new Response(slice, {
            status: 206,
            headers: {
              "Content-Length": String(slice.byteLength),
              "Content-Range": `bytes ${start}-${end}/${stored.data.byteLength}`,
              "Content-Type": stored.contentType,
            },
          });
        }
        return new Response(stored.data, {
          status: 200,
          headers: {
            "Content-Length": String(stored.data.byteLength),
            "Content-Type": stored.contentType,
          },
        });
      }
      throw new Error(`Unexpected HTTP method ${method} for ${key}`);
    }) as typeof fetch);
    const workersMock = spyOn(runtimeIo, "isWorkersRuntime").mockReturnValue(true);

    try {
      const store = getWorkerObjectStore();
      expect(store).not.toBeNull();

      const bunny = new BunnyStorageProvider({
        storageZone: "test-zone",
        accessKey: "test-key",
        cdnUrl: "https://cdn.example.test",
      });
      await bunny.putBuffer({
        key: "probes/empty.txt",
        data: new Uint8Array(0),
        contentType: "text/plain",
      });
      expect(await bunny.headObject("probes/empty.txt")).toEqual({
        size: 0,
        contentType: "text/plain",
      });
      expect(await bunny.headObject("probes/missing.txt")).toBeNull();

      const directStore = createBunnyObjectStore(bunny);
      expect(await directStore.put("probes/once.txt", "first", { onlyIf: { etagDoesNotMatch: "*" } })).toBeTruthy();
      expect(await directStore.put("probes/once.txt", "second", { onlyIf: { etagDoesNotMatch: "*" } })).toBeNull();
      const rangeRead = await directStore.get("probes/once.txt", { range: "bytes=1-3" });
      expect(rangeRead?.range).toEqual({ offset: 1, length: 3 });
      expect(rangeRead?.size).toBe(5);
      expect(new TextDecoder().decode(await rangeRead!.arrayBuffer())).toBe("irs");

      const prefix = "_uploads/media/test-upload/";
      const part0 = new TextEncoder().encode("hello-");
      const part1 = new TextEncoder().encode("bunny");
      await beginUpload(store!, prefix, {
        projectId: "proj-1",
        mediaId: "media-1",
        filename: "clip.mp4",
        mimeType: "video/mp4",
        fileSize: part0.byteLength + part1.byteLength,
        chunkSize: part0.byteLength,
        objectKey: "users/u1/projects/proj-1/media/clip.mp4",
      });
      await expect(
        beginUpload(store!, prefix, {
          projectId: "proj-1",
          mediaId: "media-1",
          filename: "clip.mp4",
          mimeType: "video/mp4",
          fileSize: part0.byteLength + part1.byteLength,
          chunkSize: part0.byteLength,
          objectKey: "users/u1/projects/proj-1/media/clip.mp4",
        }),
      ).rejects.toThrow("Upload ID already in use.");

      await putUploadPart(store!, prefix, 0, part0);
      await putUploadPart(store!, prefix, 0, part0);
      await expect(
        putUploadPart(store!, prefix, 0, new TextEncoder().encode("HELLO!")),
      ).rejects.toThrow("Conflicting upload part.");
      await putUploadPart(store!, prefix, 1, part1);

      const published = await publishUpload(store!, prefix, 2);
      expect(published.objectKey).toBe("users/u1/projects/proj-1/media/clip.mp4");
      expect(new TextDecoder().decode(objects.get("users/u1/projects/proj-1/media/clip.mp4")!.data)).toBe("hello-bunny");
      expect(objects.has(prefix + "0")).toBe(false);
      expect(objects.has(prefix + "1")).toBe(false);

      await store!.delete(["a", "b", "c", "d", "e"]);
      expect(requests.some((req) => req.method === "HEAD")).toBe(false);
    } finally {
      workersMock.mockRestore();
      fetchMock.mockRestore();
      for (const [k, v] of Object.entries(oldEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
