import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { listSkills } from "./agent-skills";
import { initAgentExtensions } from "./agent-plugins";
import { INSTALLED_PLUGINS } from "./plugins";
import {
  MAX_ONBOARDING_VIDEO_BYTES,
  buildEditorStyleAnalysisPrompt,
  buildUserStyleSampleKey,
  isUserOwnedStyleSampleKey,
  onboardingRoutes,
  parseGeneratedStyleJson,
  validateOnboardingVideos,
} from "./style-onboarding";

initAgentExtensions({
  plugins: INSTALLED_PLUGINS,
  skillsDir: join(import.meta.dir, "skills"),
});

describe("style-onboarding backend pipeline", () => {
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

  it("enforces 3 to 10 videos, under 100 MB each, owned by the caller", () => {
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

    expect(validateOnboardingVideos([mkSample(1), mkSample(2)], "user_1").ok).toBe(false);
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

    const validInitRes = await onboardingRoutes.request("/onboarding/upload-init", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        filename: "cut-sample.mp4",
        mimeType: "video/mp4",
        fileSize: 22 * 1024 * 1024,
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
          videos: [1, 2, 3].map((i) => ({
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
          videos: [1, 2, 3].map((i) => ({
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
});
