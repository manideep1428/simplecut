import type {
	GeneratedUserSkillDraft,
	OnboardingSourceVideo,
	StyleProfile,
} from "@/lib/style-onboarding";
import type { OneTimeStyle } from "./protocol";

// The backend accepts the same limits (gemini-routes personalStyleFields).
const MAX_NAME = 80;
const MAX_DESCRIPTION = 500;
const MAX_INSTRUCTIONS = 12000;
const MAX_TRIGGERS = 20;

function clip(value: string | undefined, max: number) {
	return (value ?? "").trim().slice(0, max);
}

// Convex validates these objects strictly, so copy only the fields it knows.
function profileOf(profile: StyleProfile): StyleProfile {
	return {
		pacing: profile.pacing,
		colorAndLook: profile.colorAndLook,
		captionStyle: profile.captionStyle,
		audioAndSfx: profile.audioAndSfx,
		motionAndTransitions: profile.motionAndTransitions,
		storyStructure: profile.storyStructure,
		recommendedBuiltInSkills: [...profile.recommendedBuiltInSkills],
		signatureRules: [...profile.signatureRules],
		avoidRules: [...profile.avoidRules],
	};
}

function sourceVideoOf(video: OnboardingSourceVideo): OnboardingSourceVideo {
	return {
		storageKey: video.storageKey,
		fileName: video.fileName,
		mimeType: video.mimeType,
		sizeBytes: video.sizeBytes,
		...(video.durationSeconds !== undefined ? { durationSeconds: video.durationSeconds } : {}),
		...(video.cdnUrl ? { cdnUrl: video.cdnUrl } : {}),
		...(video.videoSummary ? { videoSummary: video.videoSummary } : {}),
	};
}

/** Guidance for a single edit. Nothing is saved to the account. */
export function oneTimeStyle(result: GeneratedUserSkillDraft): OneTimeStyle {
	const description = clip(result.description, MAX_DESCRIPTION);
	return {
		name: clip(result.name, MAX_NAME) || "Reference style",
		...(description ? { description } : {}),
		instructions: clip(result.instructions, MAX_INSTRUCTIONS),
		styleProfile: profileOf(result.styleProfile),
		hasReferenceVideo: Boolean(result.sourceVideos?.length),
	};
}

/**
 * Arguments for `userSkills.saveGeneratedSkill`. The first trigger stores the
 * @handle so the mention stays stable when other styles are added or renamed.
 */
export function savedStyleInput({
	result,
	name,
	handle,
}: {
	result: GeneratedUserSkillDraft;
	name: string;
	handle: string;
}) {
	const mention = "@" + handle;
	const triggers = [
		mention,
		...result.triggers.map((trigger) => trigger.trim()).filter((trigger) => trigger && trigger !== mention),
	].slice(0, MAX_TRIGGERS);
	const notes = result.userNotes?.trim();
	return {
		name: clip(name, MAX_NAME) || clip(result.name, MAX_NAME) || "My Style",
		description: clip(result.description, MAX_DESCRIPTION) || "Editing style learned from a reference video.",
		instructions: clip(result.instructions, MAX_INSTRUCTIONS),
		triggers,
		styleProfile: profileOf(result.styleProfile),
		sourceVideos: result.sourceVideos.map(sourceVideoOf),
		...(notes ? { userNotes: notes } : {}),
		// Saved styles apply only when the user mentions them.
		activate: false,
	};
}
