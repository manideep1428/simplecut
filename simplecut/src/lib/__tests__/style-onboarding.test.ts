import { describe, expect, it } from "bun:test";
import {
	MAX_ONBOARDING_VIDEO_BYTES,
	MAX_ONBOARDING_VIDEOS,
	MIN_ONBOARDING_VIDEOS,
	canStartStyleAnalysis,
	extractUserSkillForChat,
	formatBytes,
	hasSatisfiedOnboardingGate,
	isOnboardingComplete,
	isSupportedOnboardingVideoFile,
	toHumanOnboardingError,
	triggerRetryForStyleJob,
	validateCandidateVideoFiles,
	withClientRetry,
} from "../style-onboarding";
import { getErrorMessage } from "../../gemini/generation";

describe("style-onboarding client helpers", () => {
	it("enforces the 1 to 10 videos and 100 MB per-file limits", () => {
		expect(MIN_ONBOARDING_VIDEOS).toBe(1);
		expect(MAX_ONBOARDING_VIDEOS).toBe(10);
		expect(MAX_ONBOARDING_VIDEO_BYTES).toBe(100 * 1024 * 1024);

		const candidateFiles = [
			{ name: "clip1.mp4", size: 25 * 1024 * 1024, type: "video/mp4" },
			{ name: "too-big.mp4", size: 101 * 1024 * 1024, type: "video/mp4" },
			{ name: "clip2.mov", size: 15 * 1024 * 1024, type: "video/quicktime" },
			{ name: "notes.txt", size: 1024, type: "text/plain" },
			...Array.from({ length: 8 }, (_, idx) => ({
				name: `clip${idx + 3}.mp4`,
				size: 6 * 1024 * 1024,
				type: "video/mp4",
			})),
			{ name: "clip11.mp4", size: 4 * 1024 * 1024, type: "video/mp4" },
		];

		const res = validateCandidateVideoFiles(candidateFiles, 0);
		expect(res.accepted.length).toBe(10);
		expect(res.accepted[0]?.name).toBe("clip1.mp4");
		expect(res.accepted[9]?.name).toBe("clip10.mp4");
		expect(res.rejected).toEqual([
			{
				name: "too-big.mp4",
				reason: "File is 101.0 MB, which exceeds the 100 MB limit.",
			},
			{
				name: "notes.txt",
				reason: "Unsupported file type. Upload MP4, MOV, WebM, MKV, or AVI.",
			},
			{
				name: "clip11.mp4",
				reason: "Maximum 10 reference videos allowed.",
			},
		]);
	});

	it("checks minimum and maximum uploaded clip counts before style analysis", () => {
		expect(canStartStyleAnalysis(0)).toBe(false);
		expect(canStartStyleAnalysis(1)).toBe(true);
		expect(canStartStyleAnalysis(2)).toBe(true);
		expect(canStartStyleAnalysis(3)).toBe(true);
		expect(canStartStyleAnalysis(6)).toBe(true);
		expect(canStartStyleAnalysis(10)).toBe(true);
		expect(canStartStyleAnalysis(11)).toBe(false);
	});

	it("accepts exactly 100 MB and rejects renamed audio, oversized and empty files", () => {
		const video = { name: "reference.mp4", size: MAX_ONBOARDING_VIDEO_BYTES, type: "video/mp4" };
		const { accepted, rejected } = validateCandidateVideoFiles([
			video,
			{ ...video, type: "audio/mp4" },
			{ ...video, type: "image/png" },
			{ ...video, size: MAX_ONBOARDING_VIDEO_BYTES + 1 },
			{ ...video, size: 0 },
			{ ...video, size: Number.NaN },
		]);
		expect(accepted).toEqual([video]);
		expect(rejected).toHaveLength(5);
		expect(validateCandidateVideoFiles([video, video], 9).accepted).toHaveLength(1);
	});

	it("validates video extensions and formats byte labels", () => {
		expect(isSupportedOnboardingVideoFile({ name: "edit.MOV", type: "" })).toBe(
			true,
		);
		expect(
			isSupportedOnboardingVideoFile({ name: "audio.mp3", type: "audio/mpeg" }),
		).toBe(false);
		expect(formatBytes(10 * 1024 * 1024)).toBe("10.0 MB");
	});

	it("exports an explicitly selected style without source files or an activation requirement", () => {
		const inactiveSkill = {
			skillId: "user-style-1",
			ownerId: "user_abc",
			name: "Fast Cuts",
			description: "Quick creator style",
			instructions: "Keep cuts under 1.8s.",
			triggers: ["fast", "shorts"],
			styleProfile: {
				pacing: "1.4s avg shot",
				colorAndLook: "Clean contrast",
				captionStyle: "Bold word pop",
				audioAndSfx: "Whoosh risers",
				motionAndTransitions: "Whip pan",
				storyStructure: "Hook -> Proof -> CTA",
				recommendedBuiltInSkills: ["video-captions-and-sfx"],
				signatureRules: ["Jump cut on breath"],
				avoidRules: ["Slow fades"],
			},
			sourceVideos: [],
			isActive: false,
			createdAt: 1,
			updatedAt: 2,
		};

		expect(extractUserSkillForChat(null)).toBeUndefined();
		expect(extractUserSkillForChat(inactiveSkill)).toEqual(
			extractUserSkillForChat({ ...inactiveSkill, isActive: true }),
		);
		expect(
			extractUserSkillForChat({ ...inactiveSkill, isActive: true }),
		).toEqual({
			skillId: "user-style-1",
			name: "Fast Cuts",
			description: "Quick creator style",
			instructions: "Keep cuts under 1.8s.",
			triggers: ["fast", "shorts"],
			styleProfile: inactiveSkill.styleProfile,
		});
	});

	it("allows skipped, learning, or completed onboarding states into workspace while blocking pending", () => {
		expect(isOnboardingComplete(null)).toBe(false);
		expect(isOnboardingComplete(undefined)).toBe(false);
		expect(isOnboardingComplete({ status: "pending", skillsCount: 0 })).toBe(
			false,
		);
		expect(isOnboardingComplete({ status: "skipped", skillsCount: 0 })).toBe(
			false,
		);
		expect(isOnboardingComplete({ status: "completed", skillsCount: 0 })).toBe(
			false,
		);
		expect(isOnboardingComplete({ status: "completed", skillsCount: 1 })).toBe(
			true,
		);

		expect(hasSatisfiedOnboardingGate(null)).toBe(false);
		expect(hasSatisfiedOnboardingGate({ status: "pending", skillsCount: 0 })).toBe(
			false,
		);
		expect(hasSatisfiedOnboardingGate({ status: "skipped", skillsCount: 0 })).toBe(
			true,
		);
		expect(hasSatisfiedOnboardingGate({ status: "learning", skillsCount: 0 })).toBe(
			true,
		);
		expect(
			hasSatisfiedOnboardingGate({ status: "completed", skillsCount: 1 }),
		).toBe(true);
	});

	it("hides internal cloud, localhost proxy, and stack errors from users", () => {
		const rawCloudErr = new Error(
			"PERMISSION_DENIED on projects/700370677525 calling https://generativelanguage.googleapis.com",
		);
		const humanOnboarding = toHumanOnboardingError(rawCloudErr);
		expect(humanOnboarding).not.toContain("700370677525");
		expect(humanOnboarding).not.toContain("PERMISSION_DENIED");
		expect(humanOnboarding).not.toContain("googleapis.com");
		expect(humanOnboarding.toLowerCase()).toContain("temporarily unavailable");

		const proxyErr = getErrorMessage({
			error: new Error("Backend unreachable at http://localhost:3001: ECONNREFUSED"),
			fallback: "Please try again.",
		});
		expect(proxyErr).not.toContain("localhost:3001");
		expect(proxyErr).not.toContain("ECONNREFUSED");
		expect(proxyErr.toLowerCase()).toContain("momentarily busy");

		expect(
			toHumanOnboardingError("Clip must be under 100 MB to upload."),
		).toBe("Clip must be under 100 MB to upload.");
	});

	it("retries transient client errors and aborts cleanly when cancelled", async () => {
		let transientCount = 0;
		const res = await withClientRetry({
			maxAttempts: 3,
			baseDelayMs: 5,
			fn: async () => {
				transientCount++;
				if (transientCount < 2) {
					throw new TypeError("Failed to fetch");
				}
				return "recovered";
			},
		});
		expect(res).toBe("recovered");
		expect(transientCount).toBe(2);

		const controller = new AbortController();
		controller.abort();
		await expect(
			withClientRetry({
				maxAttempts: 3,
				baseDelayMs: 5,
				signal: controller.signal,
				fn: async () => "never",
			}),
		).rejects.toThrow();
	});

	it("re-queues saved clips on retry and marks failed if clips are missing", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					ok: true,
					job: {
						jobId: "job-1",
						ownerId: "user_1",
						status: "queued",
						stage: "queued",
						message: "Queued 1 clip...",
						progress: 8,
						videoCount: 1,
						videoNames: ["a.mp4"],
						createdAt: 1,
						updatedAt: 2,
					},
				}),
				{ status: 202, headers: { "Content-Type": "application/json" } },
			)) as unknown as typeof fetch;

		try {
			const retried = await triggerRetryForStyleJob({
				jobId: "job-1",
				retryJobMutation: async () => ({
					jobId: "job-1",
					attemptCount: 2,
					sourceVideos: [1].map((i) => ({
						storageKey: `users/user_1/onboarding/style-samples/s${i}/clip${i}.mp4`,
						fileName: `clip${i}.mp4`,
						mimeType: "video/mp4",
						sizeBytes: 5_000_000,
					})),
				}),
			});
			expect(retried.attemptCount).toBe(2);
			expect(retried.job.jobId).toBe("job-1");
		} finally {
			globalThis.fetch = originalFetch;
		}

		let markedFailed = false;
		await expect(
			triggerRetryForStyleJob({
				jobId: "job-empty",
				retryJobMutation: async () => ({
					jobId: "job-empty",
					attemptCount: 2,
					sourceVideos: [],
				}),
				markFailedMutation: async () => {
					markedFailed = true;
				},
			}),
		).rejects.toThrow(/saved clips available/i);
		expect(markedFailed).toBe(true);
	});
});
