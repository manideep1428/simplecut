import { bavkFetch } from "@/lib/bavk-client";
import { sanitizeUserFacingError } from "./human-error";

export const MAX_ONBOARDING_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
export const MIN_ONBOARDING_VIDEOS = 1;
export const MAX_ONBOARDING_VIDEOS = 10;

export const ALLOWED_ONBOARDING_VIDEO_EXTENSIONS = [
	".mp4",
	".mov",
	".webm",
	".m4v",
	".mpeg",
	".mpg",
	".avi",
	".flv",
	".wmv",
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
	const mime = file.type?.split(";")[0]?.trim().toLowerCase();
	if (mime && mime !== "application/octet-stream") return /^video\/.+/.test(mime);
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
		if (!Number.isSafeInteger(file.size) || file.size <= 0) {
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
	if (!skill) return undefined;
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

class RetryableClientError extends Error {
	status?: number;
	constructor(message: string, status?: number) {
		super(message);
		this.name = "RetryableClientError";
		this.status = status;
	}
}

export function toHumanOnboardingError(
	error: unknown,
	fallback = "Something went wrong. Please retry in a moment.",
): string {
	return sanitizeUserFacingError({ error, fallback });
}

export function isTransientClientStatus(status: number): boolean {
	return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted) return true;
	return error instanceof DOMException && error.name === "AbortError";
}

export function isTransientClientError(
	error: unknown,
	signal?: AbortSignal,
): boolean {
	if (isAbortError(error, signal)) return false;
	if (error instanceof RetryableClientError) {
		return error.status === undefined || isTransientClientStatus(error.status);
	}
	if (error instanceof TypeError) {
		return true;
	}
	const msg = error instanceof Error ? error.message : String(error ?? "");
	return /network|fetch failed|failed to fetch|load failed|timeout|timed out|reset|429|500|502|503|504|unavailable|momentarily busy|connection hiccup/i.test(
		msg,
	);
}

export async function withClientRetry<T>({
	maxAttempts = 3,
	baseDelayMs = 600,
	signal,
	onRetry,
	fn,
}: {
	maxAttempts?: number;
	baseDelayMs?: number;
	signal?: AbortSignal;
	onRetry?: (attempt: number, error: unknown) => void;
	fn: (attempt: number) => Promise<T>;
}): Promise<T> {
	let lastError: unknown;
	const attempts = Math.max(1, maxAttempts);

	for (let attempt = 1; attempt <= attempts; attempt++) {
		if (signal?.aborted) {
			throw new DOMException("Aborted", "AbortError");
		}
		try {
			return await fn(attempt);
		} catch (err) {
			lastError = err;
			if (attempt >= attempts || !isTransientClientError(err, signal)) {
				throw err;
			}
			const nextAttempt = attempt + 1;
			onRetry?.(nextAttempt, err);
			const delayMs = Math.round(
				baseDelayMs * 2 ** (attempt - 1) + Math.random() * 120,
			);
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(() => {
					signal?.removeEventListener("abort", onAbort);
					resolve();
				}, delayMs);
				const onAbort = () => {
					clearTimeout(timer);
					reject(new DOMException("Aborted", "AbortError"));
				};
				signal?.addEventListener("abort", onAbort, { once: true });
			});
		}
	}

	throw lastError;
}

async function fetchJsonWithRetry<T>({
	url,
	init,
	fallbackError,
	maxAttempts = 3,
	baseDelayMs = 600,
	signal,
	onRetry,
}: {
	url: string;
	init: RequestInit;
	fallbackError: string;
	maxAttempts?: number;
	baseDelayMs?: number;
	signal?: AbortSignal;
	onRetry?: (attempt: number, error: unknown) => void;
}): Promise<T> {
	return withClientRetry({
		maxAttempts,
		baseDelayMs,
		signal,
		onRetry,
		fn: async () => {
			let res: Response;
			try {
				res = await bavkFetch(url, { ...init, signal });
			} catch (err) {
				if (isAbortError(err, signal)) throw err;
				throw new RetryableClientError(
					toHumanOnboardingError(err, fallbackError),
				);
			}

			const payload = (await res.json().catch(() => null)) as
				| (Record<string, unknown> & { ok?: boolean; error?: string })
				| null;

			if (!res.ok || !payload?.ok) {
				const rawErr =
					(typeof payload?.error === "string" && payload.error) || fallbackError;
				const friendly = toHumanOnboardingError(rawErr, fallbackError);
				if (isTransientClientStatus(res.status)) {
					throw new RetryableClientError(friendly, res.status);
				}
				throw new Error(friendly);
			}

			return payload as T;
		},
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
	if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_ONBOARDING_VIDEO_BYTES) {
		throw new Error(
			`${file.name} must be a nonempty video up to 100 MB (got ${formatBytes(file.size)}).`,
		);
	}

	onProgress?.(2);
	const clientDuration = await probeBrowserVideoDuration(file);

	const initPayload = await fetchJsonWithRetry<{
		ok: boolean;
		strategy: {
			kind: "chunked-server";
			uploadId: string;
			chunkUrl: string;
			completeUrl: string;
			chunkSizeBytes: number;
			objectKey: string;
			cdnUrl: string;
		};
	}>({
		url: "/api/onboarding/upload-init",
		init: {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				filename: file.name,
				mimeType: file.type || "application/octet-stream",
				fileSize: file.size,
			}),
		},
		fallbackError: `Could not start uploading "${file.name}". Please retry.`,
		maxAttempts: 3,
		signal,
	});

	const strategy = initPayload.strategy;
	const chunkSize = strategy.chunkSizeBytes || 4 * 1024 * 1024;
	const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

	for (let index = 0; index < totalChunks; index++) {
		const start = index * chunkSize;
		const end = Math.min(file.size, start + chunkSize);
		const slice = file.slice(start, end);

		await fetchJsonWithRetry<{ ok: boolean }>({
			url: `${strategy.chunkUrl}?uploadId=${encodeURIComponent(strategy.uploadId)}&index=${index}`,
			init: {
				method: "PUT",
				headers: { "Content-Type": "application/octet-stream" },
				body: slice,
			},
			fallbackError: `Connection interrupted while uploading "${file.name}". Please retry.`,
			maxAttempts: 3,
			baseDelayMs: 550,
			signal,
		});

		const uploadProgress = 5 + Math.round(((index + 1) / totalChunks) * 85);
		onProgress?.(uploadProgress);
	}

	onProgress?.(94);
	const completePayload = await fetchJsonWithRetry<{
		ok: boolean;
		storageKey: string;
		cdnUrl: string;
		fileName?: string;
		mimeType?: string;
		sizeBytes?: number;
		durationSeconds?: number;
	}>({
		url: strategy.completeUrl,
		init: {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				uploadId: strategy.uploadId,
				durationSeconds: clientDuration,
			}),
		},
		fallbackError: `Could not finish saving "${file.name}". Please retry.`,
		maxAttempts: 3,
		baseDelayMs: 700,
		signal,
	});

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

	const response = await bavkFetch("/api/onboarding/analyze-style", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ videos, userNotes }),
		signal,
	});

	if (!response.ok) {
		const payload = await response.json().catch(() => null);
		throw new Error(
			toHumanOnboardingError(
				payload?.error || `Style analysis failed (${response.status}).`,
				"We couldn’t analyze your clips right now. Please retry.",
			),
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
		throw new Error(
			toHumanOnboardingError(
				streamError,
				"We couldn’t finish learning your style right now. Please retry.",
			),
		);
	}
	if (!finalSkill) {
		throw new Error("We couldn’t finalize your style skill. Please retry.");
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

	const payload = await fetchJsonWithRetry<{
		ok: boolean;
		job: BackgroundStyleJobRecord;
	}>({
		url: "/api/onboarding/jobs/start",
		init: {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				...(jobId ? { jobId } : {}),
				videos,
				userNotes,
			}),
		},
		fallbackError: "Could not start background style learning right now. Please retry.",
		maxAttempts: 3,
		baseDelayMs: 700,
		signal,
	});
	return payload.job;
}

export async function triggerRetryForStyleJob({
	jobId,
	retryJobMutation,
	markFailedMutation,
}: {
	jobId: string;
	retryJobMutation: (args: { jobId: string }) => Promise<{
		jobId: string;
		sourceVideos?: OnboardingSourceVideo[];
		userNotes?: string;
		attemptCount?: number;
	}>;
	markFailedMutation?: (args: {
		jobId: string;
		status: "failed";
		stage: string;
		message: string;
		error: string;
	}) => Promise<unknown>;
}): Promise<{ job: BackgroundStyleJobRecord; attemptCount: number }> {
	const reset = await retryJobMutation({ jobId });
	const sourceVideos = reset.sourceVideos ?? [];
	const attemptCount = reset.attemptCount ?? 2;

	if (!canStartStyleAnalysis(sourceVideos.length)) {
		const missingMsg =
			"This earlier job does not have its saved clips available. Upload at least one reference video to run it again.";
		await markFailedMutation?.({
			jobId: reset.jobId,
			status: "failed",
			stage: "failed",
			message: missingMsg,
			error: missingMsg,
		}).catch(() => null);
		throw new Error(missingMsg);
	}

	try {
		const job = await startBackgroundStyleJob({
			jobId: reset.jobId,
			videos: sourceVideos,
			userNotes: reset.userNotes,
		});
		return { job, attemptCount };
	} catch (err) {
		const friendly = toHumanOnboardingError(
			err,
			"Could not restart background learning right now. Please retry.",
		);
		await markFailedMutation?.({
			jobId: reset.jobId,
			status: "failed",
			stage: "failed",
			message: friendly,
			error: friendly,
		}).catch(() => null);
		throw new Error(friendly);
	}
}

export async function fetchBackgroundStyleJob(
	jobId: string,
): Promise<BackgroundStyleJobRecord | null> {
	const res = await bavkFetch(
		`/api/onboarding/jobs/${encodeURIComponent(jobId)}`,
		{ cache: "no-store" },
	);
	if (res.status === 404) return null;
	const payload = await res.json().catch(() => null);
	if (!res.ok || !payload?.ok) {
		throw new Error(
			toHumanOnboardingError(
				payload?.error || `Unable to read style job (${res.status}).`,
				"Unable to check background style status right now.",
			),
		);
	}
	return (payload.job as BackgroundStyleJobRecord | null) ?? null;
}

export async function fetchLatestBackgroundStyleJob(): Promise<BackgroundStyleJobRecord | null> {
	const res = await bavkFetch("/api/onboarding/jobs/latest", {
		cache: "no-store",
	});
	const payload = await res.json().catch(() => null);
	if (!res.ok || !payload?.ok) return null;
	return (payload.job as BackgroundStyleJobRecord | null) ?? null;
}
