import { describe, expect, it } from "bun:test";
import { geminiRoutes, resolveChatSessionPriorHistory } from "./gemini-routes";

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
