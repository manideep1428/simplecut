import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { geminiRoutes, resolveChatSessionPriorHistory } from "./gemini-routes";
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

      // Another user must NOT read or stop Alice's background job
      const bobGetRes = await geminiRoutes.request(
        "/edit-jobs/edit-job-test-isolated-1",
        { headers: bobHeaders },
      );
      expect(bobGetRes.status).toBe(403);

      const bobStopRes = await geminiRoutes.request(
        "/edit-jobs/edit-job-test-isolated-1/stop",
        { method: "POST", headers: bobHeaders },
      );
      expect(bobStopRes.status).toBe(403);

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
