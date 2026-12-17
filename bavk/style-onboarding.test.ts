import { describe, expect, it, beforeAll, afterAll } from "bun:test";
import { join } from "node:path";
import { listSkills } from "./agent-skills";
import { initAgentExtensions } from "./agent-plugins";
import { INSTALLED_PLUGINS } from "./plugins";
import {
  MAX_ONBOARDING_VIDEO_BYTES,
  buildEditorStyleAnalysisPrompt,
  buildUserStyleSampleKey,
  isTransientStyleError,
  isUserOwnedStyleSampleKey,
  onboardingRoutes,
  parseGeneratedStyleJson,
  toHumanStyleError,
  validateOnboardingVideos,
  withTransientRetry,
} from "./style-onboarding";

initAgentExtensions({
  plugins: INSTALLED_PLUGINS,
  skillsDir: join(import.meta.dir, "skills"),
});

describe("style-onboarding backend pipeline", () => {
  const oldSecret = process.env.BAVK_INTERNAL_SECRET;
  beforeAll(() => { process.env.BAVK_INTERNAL_SECRET = "onboarding-test-proxy"; });
  afterAll(() => {
    if (oldSecret === undefined) delete process.env.BAVK_INTERNAL_SECRET;
    else process.env.BAVK_INTERNAL_SECRET = oldSecret;
  });
  it("counts replacement chunks once and preserves incomplete sessions for retry", async () => {
    const headers = { "Content-Type": "application/json", "x-workos-user-id": "tester",
      "x-bavk-internal-secret": "onboarding-test-proxy" };
    const init = await onboardingRoutes.request("/onboarding/upload-init", { method: "POST", headers,
      body: JSON.stringify({ filename: "clip.mp4", mimeType: "video/mp4", fileSize: 4 }) });
    const { uploadId } = await init.json() as { uploadId: string };
    const chunk = (index: number, size: number) => onboardingRoutes.request(
      "/onboarding/upload-chunk?uploadId=" + uploadId + "&index=" + index,
      { method: "PUT", headers, body: new Uint8Array(size) });
    const complete = () => onboardingRoutes.request("/onboarding/upload-complete", {
      method: "POST", headers, body: JSON.stringify({ uploadId }) });
    expect((await chunk(0, 3)).status).toBe(200);
    expect((await chunk(0, 2)).status).toBe(200);
    expect((await complete()).status).toBe(400);
    expect((await chunk(1, 3)).status).toBe(400);
    expect((await chunk(1, 2)).status).toBe(200);
    const [first, duplicate] = await Promise.all([complete(), complete()]);
    const receipt = await first.json();
    expect(receipt).toMatchObject({ ok: true, sizeBytes: 4 });
    expect(await duplicate.json()).toEqual(receipt);
    expect(await (await complete()).json()).toEqual(receipt);
  });
  it("scopes style sample storage keys per authenticated user", () => {
    const key = buildUserStyleSampleKey({
      userId: "user_01ABC",
      sampleId: "sample-9",
      filename: "my edit clip.mp4",
    });
    expect(key).toBe("users/user_01ABC/onboarding/style-samples/sample-9/my_edit_clip.mp4");
    expect(isUserOwnedStyleSampleKey(key, "user_01ABC")).toBe(true);
    expect(isUserOwnedStyleSampleKey(key, "user_OTHER")).toBe(false);
    expect(
      isUserOwnedStyleSampleKey(
        "users/user_01ABC/onboarding/style-samples/../../other/evil.mp4",
        "user_01ABC",
      ),
    ).toBe(false);
  });

  it("enforces 1 to 10 videos, up to 100 MB each, owned by the caller", () => {
    const mkSample = (i: number, sizeBytes = 12 * 1024 * 1024) => ({
      storageKey: buildUserStyleSampleKey({
        userId: "user_1",
        sampleId: `s${i}`,
        filename: `clip${i}.mp4`,
      }),
      fileName: `clip${i}.mp4`,
      mimeType: "video/mp4",
      sizeBytes,
    });

    expect(validateOnboardingVideos([], "user_1").ok).toBe(false);
    expect(validateOnboardingVideos([mkSample(1, MAX_ONBOARDING_VIDEO_BYTES)], "user_1").ok).toBe(true);
    expect(validateOnboardingVideos([mkSample(1), mkSample(2)], "user_1").ok).toBe(true);
    expect(validateOnboardingVideos([{ ...mkSample(1), mimeType: "audio/mp4" }], "user_1").ok).toBe(false);
    expect(validateOnboardingVideos([mkSample(1, Number.NaN)], "user_1").ok).toBe(false);
    expect(
      validateOnboardingVideos(
        [mkSample(1), mkSample(2), mkSample(3)],
        "user_1",
      ).ok,
    ).toBe(true);
    expect(
      validateOnboardingVideos(
        Array.from({ length: 10 }, (_, idx) => mkSample(idx + 1)),
        "user_1",
      ).ok,
    ).toBe(true);
    expect(
      validateOnboardingVideos(
        Array.from({ length: 11 }, (_, idx) => mkSample(idx + 1)),
        "user_1",
      ).ok,
    ).toBe(false);

    const tooBig = validateOnboardingVideos(
      [mkSample(1), mkSample(2), mkSample(3, MAX_ONBOARDING_VIDEO_BYTES + 1)],
      "user_1",
    );
    expect(tooBig.ok).toBe(false);

    const wrongOwner = validateOnboardingVideos(
      [mkSample(1), mkSample(2), mkSample(3)],
      "user_2",
    );
    expect(wrongOwner.ok).toBe(false);
  });

  it("includes every existing built-in skill in the Gemini editor prompt", () => {
    const allSkills = listSkills();
    expect(allSkills.length).toBeGreaterThanOrEqual(4);

    const prompt = buildEditorStyleAnalysisPrompt(
      allSkills,
      "Keep fast 1.5s cuts and punchy captions.",
      [
        {
          fileName: "sample_1.mp4",
          storageKey: "users/u/onboarding/style-samples/1/sample_1.mp4",
          sizeBytes: 18 * 1024 * 1024,
          durationSeconds: 32,
          width: 1080,
          height: 1920,
          fps: 30,
          hasAudio: true,
        },
      ],
    );

    for (const skill of allSkills) {
      expect(prompt).toContain(skill.name);
      expect(prompt).toContain(skill.description);
    }
    expect(prompt).toContain("Keep fast 1.5s cuts and punchy captions.");
    expect(prompt).toContain("sample_1.mp4");
    expect(prompt).toContain("1 reference video ");
    expect(prompt).not.toContain("automatically applies");
  });

  it("parses structured JSON from Gemini output and attaches clip breakdowns", () => {
    const allSkills = listSkills();
    const firstBuiltIn = allSkills[0]?.name ?? "video-captions-and-sfx";

    const parsed = parseGeneratedStyleJson({
      rawText: `\`\`\`json
{
  "name": "High-Energy Documentary Cuts",
  "description": "Tight narrative jump cuts with kinetic captions and sound risers.",
  "triggers": ["documentary", "fast cuts", "storytelling"],
  "styleProfile": {
    "pacing": "1.6s average cut length with rapid hook",
    "colorAndLook": "High micro-contrast with teal shadows",
    "captionStyle": "Bold uppercase center-lower captions",
    "audioAndSfx": "Subtle whooshes before b-roll punches",
    "motionAndTransitions": "10% zoom punch ins on key phrases",
    "storyStructure": "Question hook -> visual proof -> takeaway",
    "recommendedBuiltInSkills": ["${firstBuiltIn}", "nonexistent-hallucinated-skill"],
    "signatureRules": ["Cut on vocal breath peaks", "Duck music to -18dB under speech"],
    "avoidRules": ["No slow cross-dissolves"]
  },
  "videoBreakdowns": [
    {
      "fileName": "ref1.mp4",
      "estimatedCutPace": "1.4s avg",
      "summary": "Opens with stark stat overlay and riser."
    }
  ],
  "instructions": "## Visual & Pacing Blueprint\\nCut tight every 1.4-2.0 seconds."
}
\`\`\``,
      existingSkills: allSkills,
      sourceVideos: [
        {
          storageKey: "users/u/onboarding/style-samples/1/ref1.mp4",
          fileName: "ref1.mp4",
          mimeType: "video/mp4",
          sizeBytes: 10_000_000,
        },
      ],
      videoSpecs: [
        {
          fileName: "ref1.mp4",
          storageKey: "users/u/onboarding/style-samples/1/ref1.mp4",
          sizeBytes: 10_000_000,
          durationSeconds: 41.2,
        },
      ],
      modelUsed: "gemini-4-hydrogen",
    });

    expect(parsed.name).toBe("High-Energy Documentary Cuts");
    expect(parsed.styleProfile.recommendedBuiltInSkills).toEqual([firstBuiltIn]);
    expect(parsed.sourceVideos[0]?.durationSeconds).toBe(41.2);
    expect(parsed.sourceVideos[0]?.videoSummary).toBe(
      "Opens with stark stat overlay and riser.",
    );
  });

  it("rejects unauthenticated requests on upload-init and analyze-style", async () => {
    const uploadRes = await onboardingRoutes.request("/onboarding/upload-init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: "clip.mp4",
        mimeType: "video/mp4",
        fileSize: 5_000_000,
      }),
    });
    expect(uploadRes.status).toBe(401);

    const analyzeRes = await onboardingRoutes.request("/onboarding/analyze-style", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ videos: [] }),
    });
    expect(analyzeRes.status).toBe(401);
  });

  it("exposes built-in skills catalog and enforces user-isolation + 100MB upload limits on routes", async () => {
    const catalogRes = await onboardingRoutes.request("/onboarding/skills-catalog");
    expect(catalogRes.status).toBe(200);
    const catalogJson = (await catalogRes.json()) as {
      ok: boolean;
      count: number;
      skills: Array<{ name: string }>;
    };
    expect(catalogJson.ok).toBe(true);
    expect(catalogJson.count).toBeGreaterThanOrEqual(4);

    const internalSecret = process.env.BAVK_INTERNAL_SECRET?.trim();
    const authHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      "x-workos-user-id": "user_alice",
      ...(internalSecret ? { "x-bavk-internal-secret": internalSecret } : {}),
    };

    const oversizedRes = await onboardingRoutes.request("/onboarding/upload-init", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        filename: "too_large.mp4",
        mimeType: "video/mp4",
        fileSize: MAX_ONBOARDING_VIDEO_BYTES + 1024,
      }),
    });
    expect(oversizedRes.status).toBe(400);

    for (const [filename, mimeType] of [["audio.mp4", "audio/mp4"], ["sample.pdf", undefined]]) {
      const invalid = await onboardingRoutes.request("/onboarding/upload-init", {
        method: "POST", headers: authHeaders, body: JSON.stringify({ filename, mimeType, fileSize: 1024 }),
      });
      expect(invalid.status).toBe(400);
    }

    const validInitRes = await onboardingRoutes.request("/onboarding/upload-init", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        filename: "cut-sample.mp4",
        mimeType: "video/mp4",
        fileSize: MAX_ONBOARDING_VIDEO_BYTES,
      }),
    });
    expect(validInitRes.status).toBe(200);
    const initJson = (await validInitRes.json()) as {
      ok: boolean;
      strategy: { objectKey: string; kind: string };
    };
    expect(initJson.ok).toBe(true);
    expect(initJson.strategy.kind).toBe("chunked-server");
    expect(initJson.strategy.objectKey.startsWith("users/user_alice/onboarding/style-samples/")).toBe(true);

    const crossUserAnalyzeRes = await onboardingRoutes.request(
      "/onboarding/analyze-style",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          videos: [1].map((i) => ({
            storageKey: `users/user_bob/onboarding/style-samples/s${i}/clip${i}.mp4`,
            fileName: `clip${i}.mp4`,
            mimeType: "video/mp4",
            sizeBytes: 5_000_000,
          })),
        }),
      },
    );
    expect(crossUserAnalyzeRes.status).toBe(403);

    const jobUnauthRes = await onboardingRoutes.request("/onboarding/jobs/latest");
    expect(jobUnauthRes.status).toBe(401);

    const jobLatestRes = await onboardingRoutes.request("/onboarding/jobs/latest", {
      headers: authHeaders,
    });
    expect(jobLatestRes.status).toBe(200);
    const jobLatestJson = (await jobLatestRes.json()) as { ok: boolean; job: unknown };
    expect(jobLatestJson.ok).toBe(true);
    expect(jobLatestJson.job).toBeNull();

    const crossUserJobStartRes = await onboardingRoutes.request(
      "/onboarding/jobs/start",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          videos: [1].map((i) => ({
            storageKey: `users/user_bob/onboarding/style-samples/s${i}/clip${i}.mp4`,
            fileName: `clip${i}.mp4`,
            mimeType: "video/mp4",
            sizeBytes: 5_000_000,
          })),
        }),
      },
    );
    expect(crossUserJobStartRes.status).toBe(403);
  });

  it("sanitizes raw cloud/GCP/Vertex errors into calm human messages", () => {
    const rawVertexErr = new Error(
      'VertexAI 403 PERMISSION_DENIED: Generative Language API has not been used in project projects/700370677525 before or it is disabled on generativelanguage.googleapis.com.',
    );
    const sanitized = toHumanStyleError(rawVertexErr, "Fallback", false);
    expect(sanitized).not.toContain("700370677525");
    expect(sanitized).not.toContain("PERMISSION_DENIED");
    expect(sanitized).not.toContain("googleapis.com");
    expect(sanitized.toLowerCase()).toContain("temporarily unavailable");

    const quotaErr = toHumanStyleError(
      new Error("429 RESOURCE_EXHAUSTED: Quota exceeded"),
      "Fallback",
      false,
    );
    expect(quotaErr).not.toContain("RESOURCE_EXHAUSTED");
    expect(quotaErr.toLowerCase()).toContain("busy");

    const rawJson500Err = toHumanStyleError(
      '{"error":{"code":500,"message":"Internal"}}',
      "Fallback human error.",
      false,
    );
    expect(rawJson500Err).not.toContain("{");
    expect(rawJson500Err).not.toContain("Internal");
    expect(rawJson500Err.toLowerCase()).toContain("retry");

    const opaqueJsonErr = toHumanStyleError(
      '{"error":{"reason":"WeirdOpaqueException"}}',
      "Fallback human error.",
      false,
    );
    expect(opaqueJsonErr).toBe("Fallback human error.");

    expect(
      toHumanStyleError("Please upload between 3 and 10 videos under 100 MB.", "Fallback", false),
    ).toBe("Please upload between 3 and 10 videos under 100 MB.");
  });

  it("retries transient failures automatically with backoff and stops on non-transient errors", async () => {
    let attempts = 0;
    const value = await withTransientRetry({
      label: "test-transient",
      maxAttempts: 3,
      baseDelayMs: 5,
      fn: async () => {
        attempts++;
        if (attempts < 3) {
          throw new Error("503 Service Unavailable");
        }
        return "ok";
      },
    });
    expect(value).toBe("ok");
    expect(attempts).toBe(3);

    let permanentAttempts = 0;
    expect(isTransientStyleError(new Error("Invalid video extension"))).toBe(false);
    await expect(
      withTransientRetry({
        label: "test-permanent",
        maxAttempts: 3,
        baseDelayMs: 5,
        fn: async () => {
          permanentAttempts++;
          throw new Error("Invalid video extension");
        },
      }),
    ).rejects.toThrow("Invalid video extension");
    expect(permanentAttempts).toBe(1);
  });
});
