import { expect, test } from "bun:test";
import type { GeneratedUserSkillDraft } from "@/lib/style-onboarding";
import { mentionedStyles, nextStyleHandle, savedStyleMentions } from "../plugin-mentions";
import { oneTimeStyle, savedStyleInput } from "../reference-style";

const result = {
	name: "Fast Cuts",
	description: "Quick cuts and bold captions",
	instructions: "Cut every 1.5 seconds.",
	triggers: ["fast", "@fast-cuts"],
	styleProfile: {
		pacing: "fast",
		colorAndLook: "warm",
		captionStyle: "bold",
		audioAndSfx: "whooshes",
		motionAndTransitions: "punch-ins",
		storyStructure: "hook first",
		recommendedBuiltInSkills: [],
		signatureRules: [],
		avoidRules: [],
		extra: "dropped",
	},
	sourceVideos: [{
		storageKey: "users/alice/onboarding/style-samples/a.mp4",
		fileName: "a.mp4",
		mimeType: "video/mp4",
		sizeBytes: 1024,
		durationSeconds: undefined,
		uploadId: "dropped",
	}],
	videoBreakdowns: [{ fileName: "a.mp4", summary: "dropped" }],
	modelUsed: "test",
} as unknown as GeneratedUserSkillDraft;

test("a saved style keeps its @handle as the first trigger and is never auto-activated", () => {
	const handle = nextStyleHandle("My Style", []);
	const input = savedStyleInput({ result, name: " My Style ", handle });
	expect(input.name).toBe("My Style");
	expect(input.activate).toBe(false);
	expect(input.triggers).toEqual(["@my-style", "fast", "@fast-cuts"]);
	const [style] = savedStyleMentions([{ skillId: "s1", createdAt: 1, ...input }]);
	expect(style?.name).toBe("my-style");
	expect(mentionedStyles("Edit with @my-style please", [style!])).toEqual([style!]);
});

test("saved and one-time styles send only fields the validators accept", () => {
	const input = savedStyleInput({ result, name: "x", handle: "x" });
	expect(Object.keys(input.styleProfile)).not.toContain("extra");
	expect(input.sourceVideos).toEqual([{
		storageKey: "users/alice/onboarding/style-samples/a.mp4",
		fileName: "a.mp4",
		mimeType: "video/mp4",
		sizeBytes: 1024,
	}]);
	const once = oneTimeStyle(result);
	expect(once).toEqual({
		name: "Fast Cuts",
		description: "Quick cuts and bold captions",
		instructions: "Cut every 1.5 seconds.",
		styleProfile: input.styleProfile,
		hasReferenceVideo: true,
	});
	expect(JSON.stringify(once)).not.toContain("storageKey");
	expect(oneTimeStyle({ ...result, sourceVideos: [] }).hasReferenceVideo).toBe(false);
});
