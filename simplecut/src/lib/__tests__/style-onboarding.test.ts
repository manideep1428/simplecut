import { describe, expect, it } from "bun:test";
import {
	MAX_ONBOARDING_VIDEO_BYTES,
	MAX_ONBOARDING_VIDEOS,
	MIN_ONBOARDING_VIDEOS,
	canStartStyleAnalysis,
	extractUserSkillForChat,
	formatBytes,
	isOnboardingComplete,
	isSupportedOnboardingVideoFile,
	validateCandidateVideoFiles,
} from "../style-onboarding";

describe("style-onboarding client helpers", () => {
	it("enforces the 3 to 5 videos and 100 MB per-file limits", () => {
		expect(MIN_ONBOARDING_VIDEOS).toBe(3);
		expect(MAX_ONBOARDING_VIDEOS).toBe(5);
		expect(MAX_ONBOARDING_VIDEO_BYTES).toBe(100 * 1024 * 1024);

		const candidateFiles = [
			{ name: "clip1.mp4", size: 25 * 1024 * 1024, type: "video/mp4" },
			{ name: "too-big.mp4", size: 101 * 1024 * 1024, type: "video/mp4" },
			{ name: "clip2.mov", size: 15 * 1024 * 1024, type: "video/quicktime" },
			{ name: "notes.txt", size: 1024, type: "text/plain" },
			{ name: "clip3.webm", size: 8 * 1024 * 1024, type: "video/webm" },
			{ name: "clip4.mkv", size: 12 * 1024 * 1024, type: "" },
			{ name: "clip5.mp4", size: 5 * 1024 * 1024, type: "video/mp4" },
			{ name: "clip6.mp4", size: 4 * 1024 * 1024, type: "video/mp4" },
		];

		const res = validateCandidateVideoFiles(candidateFiles, 0);
		expect(res.accepted.map((f) => f.name)).toEqual([
			"clip1.mp4",
			"clip2.mov",
			"clip3.webm",
			"clip4.mkv",
			"clip5.mp4",
		]);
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
				name: "clip6.mp4",
				reason: "Maximum 5 reference videos allowed.",
			},
		]);
	});

	it("checks minimum and maximum uploaded clip counts before style analysis", () => {
		expect(canStartStyleAnalysis(0)).toBe(false);
		expect(canStartStyleAnalysis(2)).toBe(false);
		expect(canStartStyleAnalysis(3)).toBe(true);
		expect(canStartStyleAnalysis(5)).toBe(true);
		expect(canStartStyleAnalysis(6)).toBe(false);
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

	it("only exports active personal user skills into chat payloads", () => {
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

		expect(extractUserSkillForChat(inactiveSkill)).toBeUndefined();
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

	it("requires completed status and at least one saved skill to pass onboarding gate", () => {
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
	});
});
