export const MAX_ONBOARDING_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
export const MIN_ONBOARDING_VIDEOS = 3;
export const MAX_ONBOARDING_VIDEOS = 10;

export const ALLOWED_ONBOARDING_VIDEO_EXTENSIONS = [
	".mp4",
	".mov",
	".webm",
	".m4v",
	".mpeg",
	".mpg",
	".avi",
	".mkv",
	".3gp",
] as const;

export interface StyleProfile {
	pacing: string;
	colorAndLook: string;
	captionStyle: string;
	audioAndSfx: string;
	motionAndTransitions: string;
	storyStructure: string;
	recommendedBuiltInSkills: string[];
	signatureRules: string[];
	avoidRules: string[];
}

export interface OnboardingSourceVideo {
	storageKey: string;
	fileName: string;
	mimeType: string;
	sizeBytes: number;
	durationSeconds?: number;
	cdnUrl?: string;
	videoSummary?: string;
}

export interface VideoBreakdown {
	fileName: string;
	summary: string;
	estimatedCutPace?: string;
}

export interface GeneratedUserSkillDraft {
	name: string;
	description: string;
	instructions: string;
	triggers: string[];
	styleProfile: StyleProfile;
	videoBreakdowns?: VideoBreakdown[];
	sourceVideos: OnboardingSourceVideo[];
	userNotes?: string;
	modelUsed?: string;
}

export interface UserStyleSkillRecord {
	skillId: string;
	ownerId: string;
	name: string;
	description: string;
	instructions: string;
	triggers: string[];
	styleProfile: StyleProfile;
	sourceVideos: OnboardingSourceVideo[];
	userNotes?: string;
	isActive: boolean;
	createdAt: number;
	updatedAt: number;
}

export interface ChatPersonalSkillPayload {
	skillId: string;
	name: string;
	description: string;
	instructions: string;
	triggers?: string[];
	styleProfile?: StyleProfile;
}

export type OnboardingAnalyzeEvent =
	| {
			type: "status";
			stage:
				| "downloading"
				| "inspecting"
				| "uploading_ai"
				| "analyzing"
				| "synthesizing";
			message: string;
			progress?: number;
	  }
	| { type: "thought"; text: string }
	| { type: "result"; skill: GeneratedUserSkillDraft }
	| { type: "error"; message: string }
	| { type: "done" };

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	const mb = bytes / (1024 * 1024);
	if (mb >= 1) return `${mb.toFixed(1)} MB`;
	const kb = bytes / 1024;
	return `${kb.toFixed(0)} KB`;
}

export function formatDurationCompact(seconds?: number): string {
	if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "--:--";
	const total = Math.round(seconds);
	const mins = Math.floor(total / 60);
	const secs = total % 60;
	return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function isSupportedOnboardingVideoFile(file: {
	name: string;
	type?: string;
}): boolean {
	const mime = (file.type || "").toLowerCase();
	if (mime.startsWith("video/")) return true;
	const lower = file.name.toLowerCase();
	return ALLOWED_ONBOARDING_VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function validateCandidateVideoFiles<
	T extends { name: string; size: number; type?: string },
>(
	files: T[],
	existingCount = 0,
): {
	accepted: T[];
	rejected: Array<{ name: string; reason: string }>;
} {
	const accepted: T[] = [];
	const rejected: Array<{ name: string; reason: string }> = [];

	for (const file of files) {
		if (!isSupportedOnboardingVideoFile(file)) {
			rejected.push({
				name: file.name,
				reason: "Unsupported file type. Upload MP4, MOV, WebM, MKV, or AVI.",
			});
			continue;
		}
		if (file.size <= 0) {
			rejected.push({
				name: file.name,
				reason: "Video file is empty.",
			});
			continue;
		}
		if (file.size > MAX_ONBOARDING_VIDEO_BYTES) {
			rejected.push({
				name: file.name,
				reason: `File is ${formatBytes(file.size)}, which exceeds the 100 MB limit.`,
			});
			continue;
		}
		if (existingCount + accepted.length >= MAX_ONBOARDING_VIDEOS) {
			rejected.push({
				name: file.name,
				reason: `Maximum ${MAX_ONBOARDING_VIDEOS} reference videos allowed.`,
			});
			continue;
		}
		accepted.push(file);
	}

	return { accepted, rejected };
}

export function canStartStyleAnalysis(uploadedCount: number): boolean {
	return (
		uploadedCount >= MIN_ONBOARDING_VIDEOS &&
		uploadedCount <= MAX_ONBOARDING_VIDEOS
	);
}

export function isOnboardingComplete(
	state: { status?: string; skillsCount?: number } | null | undefined,
): boolean {
	return Boolean(
		state &&
			state.status === "completed" &&
			typeof state.skillsCount === "number" &&
			state.skillsCount > 0,
	);
}

export function hasSatisfiedOnboardingGate(
	state: { status?: string; skillsCount?: number } | null | undefined,
): boolean {
	if (!state) return false;
	if (state.status === "skipped" || state.status === "learning") return true;
	return isOnboardingComplete(state);
}

export function extractUserSkillForChat(
	skill: UserStyleSkillRecord | null | undefined,
): ChatPersonalSkillPayload | undefined {
	if (!skill || !skill.isActive) return undefined;
	return {
		skillId: skill.skillId,
		name: skill.name,
		description: skill.description,
		instructions: skill.instructions,
		triggers: skill.triggers,
		styleProfile: skill.styleProfile,
	};
}

export async function probeBrowserVideoDuration(
	file: File,
): Promise<number | undefined> {
	if (typeof document === "undefined") return undefined;
	return new Promise((resolve) => {
		const url = URL.createObjectURL(file);
		const video = document.createElement("video");
		let settled = false;
		const finish = (value?: number) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			URL.revokeObjectURL(url);
			resolve(
				value && Number.isFinite(value) && value > 0
					? Number(value.toFixed(2))
					: undefined,
			);
		};
		const timer = setTimeout(() => finish(undefined), 3000);
		video.preload = "metadata";
		video.onloadedmetadata = () => finish(video.duration);
		video.onerror = () => finish(undefined);
		video.src = url;
	});
}

export async function uploadOnboardingVideo({
	file,
	onProgress,
	signal,
}: {
	file: File;
	onProgress?: (percent: number) => void;
	signal?: AbortSignal;
}): Promise<OnboardingSourceVideo> {
	if (!isSupportedOnboardingVideoFile(file)) {
		throw new Error(`${file.name} is not a supported video file.`);
	}
	if (file.size <= 0 || file.size > MAX_ONBOARDING_VIDEO_BYTES) {
		throw new Error(
			`${file.name} must be under 100 MB (got ${formatBytes(file.size)}).`,
		);
	}

	onProgress?.(2);
	const clientDuration = await probeBrowserVideoDuration(file);

	const initRes = await fetch("/api/onboarding/upload-init", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			filename: file.name,
			mimeType: file.type || "video/mp4",
			fileSize: file.size,
		}),
		signal,
	});

	const initPayload = await initRes.json().catch(() => null);
	if (!initRes.ok || !initPayload?.ok) {
		throw new Error(
			initPayload?.error || `Failed to start upload for ${file.name}.`,
		);
	}

	const strategy = initPayload.strategy as {
		kind: "chunked-server";
		uploadId: string;
		chunkUrl: string;
		completeUrl: string;
		chunkSizeBytes: number;
		objectKey: string;
		cdnUrl: string;
	};

	const chunkSize = strategy.chunkSizeBytes || 4 * 1024 * 1024;
	const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

	for (let index = 0; index < totalChunks; index++) {
		const start = index * chunkSize;
		const end = Math.min(file.size, start + chunkSize);
		const slice = file.slice(start, end);

		const chunkRes = await fetch(
			`${strategy.chunkUrl}?uploadId=${encodeURIComponent(strategy.uploadId)}&index=${index}`,
			{
				method: "PUT",
				headers: { "Content-Type": "application/octet-stream" },
				body: slice,
				signal,
			},
		);
		const chunkPayload = await chunkRes.json().catch(() => null);
		if (!chunkRes.ok || !chunkPayload?.ok) {
			throw new Error(
				chunkPayload?.error || `Chunk upload failed for ${file.name}.`,
			);
		}

		const uploadProgress = 5 + Math.round(((index + 1) / totalChunks) * 85);
		onProgress?.(uploadProgress);
	}

	onProgress?.(94);
	const completeRes = await fetch(strategy.completeUrl, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			uploadId: strategy.uploadId,
			durationSeconds: clientDuration,
		}),
		signal,
	});

	const completePayload = await completeRes.json().catch(() => null);
	if (!completeRes.ok || !completePayload?.ok) {
		throw new Error(
			completePayload?.error || `Failed to finalize upload for ${file.name}.`,
		);
	}

	onProgress?.(100);
	return {
		storageKey: completePayload.storageKey,
		cdnUrl: completePayload.cdnUrl,
		fileName: completePayload.fileName || file.name,
		mimeType: completePayload.mimeType || file.type || "video/mp4",
		sizeBytes: completePayload.sizeBytes || file.size,
		durationSeconds: completePayload.durationSeconds ?? clientDuration,
	};
}

export async function analyzeOnboardingStyle({
	videos,
	userNotes,
	onEvent,
	signal,
}: {
	videos: OnboardingSourceVideo[];
	userNotes?: string;
	onEvent?: (event: OnboardingAnalyzeEvent) => void;
	signal?: AbortSignal;
}): Promise<GeneratedUserSkillDraft> {
	if (!canStartStyleAnalysis(videos.length)) {
		throw new Error(
			`Upload between ${MIN_ONBOARDING_VIDEOS} and ${MAX_ONBOARDING_VIDEOS} reference videos before analyzing.`,
		);
	}

	const response = await fetch("/api/onboarding/analyze-style", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ videos, userNotes }),
		signal,
	});

	if (!response.ok) {
		const payload = await response.json().catch(() => null);
		throw new Error(
			payload?.error || `Style analysis failed (${response.status}).`,
		);
	}

	if (!response.body) {
		throw new Error("Style analysis stream returned an empty body.");
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let finalSkill: GeneratedUserSkillDraft | null = null;
	let streamError: string | null = null;

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });

		const frames = buffer.split("\n\n");
		buffer = frames.pop() ?? "";

		for (const frame of frames) {
			const dataLines = frame
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5).trim());
			if (dataLines.length === 0) continue;

			const jsonText = dataLines.join("\n");
			let parsed: OnboardingAnalyzeEvent;
			try {
				parsed = JSON.parse(jsonText) as OnboardingAnalyzeEvent;
			} catch {
				continue;
			}

			onEvent?.(parsed);
			if (parsed.type === "result") {
				finalSkill = parsed.skill;
			} else if (parsed.type === "error") {
				streamError = parsed.message;
			}
		}
	}

	if (streamError) {
		throw new Error(streamError);
	}
	if (!finalSkill) {
		throw new Error("AI style analyzer finished without returning a skill.");
	}
	return finalSkill;
}

export interface BackgroundStyleJobRecord {
	jobId: string;
	ownerId: string;
	status: "queued" | "running" | "completed" | "failed";
	stage: string;
	message: string;
	progress: number;
	videoCount: number;
	videoNames: string[];
	thoughts?: string[];
	skill?: GeneratedUserSkillDraft;
	savedSkillId?: string;
	error?: string;
	createdAt: number;
	updatedAt: number;
}

export async function startBackgroundStyleJob({
	jobId,
	videos,
	userNotes,
	signal,
}: {
	jobId?: string;
	videos: OnboardingSourceVideo[];
	userNotes?: string;
	signal?: AbortSignal;
}): Promise<BackgroundStyleJobRecord> {
	if (!canStartStyleAnalysis(videos.length)) {
		throw new Error(
			`Upload between ${MIN_ONBOARDING_VIDEOS} and ${MAX_ONBOARDING_VIDEOS} reference videos before learning your style.`,
		);
	}

	const response = await fetch("/api/onboarding/jobs/start", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			...(jobId ? { jobId } : {}),
			videos,
			userNotes,
		}),
		signal,
	});

	const payload = await response.json().catch(() => null);
	if (!response.ok || !payload?.ok || !payload.job) {
		throw new Error(
			payload?.error || `Failed to start background style job (${response.status}).`,
		);
	}
	return payload.job as BackgroundStyleJobRecord;
}

export async function fetchBackgroundStyleJob(
	jobId: string,
): Promise<BackgroundStyleJobRecord | null> {
	const res = await fetch(
		`/api/onboarding/jobs/${encodeURIComponent(jobId)}`,
		{ cache: "no-store" },
	);
	if (res.status === 404) return null;
	const payload = await res.json().catch(() => null);
	if (!res.ok || !payload?.ok) {
		throw new Error(payload?.error || `Unable to read style job (${res.status}).`);
	}
	return (payload.job as BackgroundStyleJobRecord | null) ?? null;
}

export async function fetchLatestBackgroundStyleJob(): Promise<BackgroundStyleJobRecord | null> {
	const res = await fetch("/api/onboarding/jobs/latest", {
		cache: "no-store",
	});
	const payload = await res.json().catch(() => null);
	if (!res.ok || !payload?.ok) return null;
	return (payload.job as BackgroundStyleJobRecord | null) ?? null;
}
