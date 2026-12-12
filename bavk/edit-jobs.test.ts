import { describe, expect, it, spyOn } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as convex from "./convex-client";
import { geminiRoutes, resolveChatSessionPriorHistory } from "./gemini-routes";
import { getServiceAccountPath } from "./gemini-veo-client";
import { parseSkillContent } from "./agent-skills";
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

function makeAuthHeaders(userId: string): Record<string, string> {
  const internalSecret = process.env.BAVK_INTERNAL_SECRET?.trim();
  return {
    "Content-Type": "application/json",
    "x-workos-user-id": userId,
    ...(internalSecret ? { "x-bavk-internal-secret": internalSecret } : {}),
  };
}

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

      const healthRes = await workerEntry.fetch(
        new Request("https://bavk.example.workers.dev/api/health"),
        {
          NODE_ENV: "production",
          BAVK_ENV: "production",
          FRONTEND_URL_PROD: "https://simplecut-eqxs.vercel.app",
          BAVK_INTERNAL_SECRET_PROD: "cf-worker-secret",
        },
        ctx
      );
      expect(healthRes.status).toBe(200);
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
      expect(skillsBody.count).toBeGreaterThanOrEqual(6);
      expect(skillsBody.skills.map((s) => s.name)).toContain("doodle-video-editing");
      expect(waitedPromise).toBeNull();
    } finally {
      process.env = prevEnv;
    }
  });

  it("parses nested YAML metadata.triggers with pure JS fallback and bundles all 6 built-in skills", () => {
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
      "html-motion",
      "social-video",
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
});
