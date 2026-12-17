import { bavkFetch } from "@/lib/bavk-client";
import { sanitizeUserFacingError } from "@/lib/human-error";
import { withClientRetry, isTransientClientStatus } from "@/lib/style-onboarding";
import { readEventStream } from "./client";
import type { GeminiModelId, GeminiThinkingLevel } from "./constants";
import type { GeminiUsage } from "./protocol";
import type { EditTimeline } from "./timeline-plugins";

/** Jobs currently streaming live over SSE in this tab so older Convex snapshots don't overwrite deltas. */
export const liveStreamingJobIds = new Set<string>();

export type LiveEditJobStreamEvent =
	| { type: "job_started" | "snapshot"; job: BackgroundEditJobRecord }
	| {
			type: "stage";
			at?: number;
			stage: string;
			step: string;
			detail?: string;
			progress?: number;
	  }
	| { type: "interaction"; id: string }
	| { type: "thought"; text: string }
	| { type: "text"; text: string }
	| { type: "processing" }
	| {
			type: "progress";
			at?: number;
			toolName?: string;
			step: string;
			detail?: string;
			current?: number;
			total?: number;
	  }
	| ({ type: "tool_result"; toolIndex: number } & BackgroundEditToolCallRecord)
	| { type: "done"; job: BackgroundEditJobRecord; usage?: GeminiUsage }
	| { type: "stopped"; job: BackgroundEditJobRecord }
	| { type: "error"; message: string; job?: BackgroundEditJobRecord };

export interface BackgroundEditToolCallRecord {
	toolName: string;
	result: Record<string, unknown>;
	startedAt?: number;
	completedAt?: number;
}

/** Deliver the first fragment synchronously. Coalesce bursts before Zustand
 * serializes the project. Control events always see the complete prefix. */
export function batchLiveText(
	deliver: (event: LiveEditJobStreamEvent) => void,
	signal: AbortSignal,
) {
	type Delta = Extract<LiveEditJobStreamEvent, { type: "text" | "thought" }>;
	let pending: Delta | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let channel: Delta["type"] | undefined;
	let nextFrame = 0;

	function flush() {
		clearTimeout(timer);
		timer = undefined;
		const event = pending;
		pending = undefined;
		if (event && !signal.aborted) {
			nextFrame = performance.now() + 32;
			deliver(event);
		}
	}

	function push(event: LiveEditJobStreamEvent) {
		if (signal.aborted) return;
		if (event.type !== "text" && event.type !== "thought") {
			flush();
			channel = undefined;
			deliver(event);
			return;
		}
		if (!event.text) return;
		const now = performance.now();
		if (channel !== event.type || (!pending && now >= nextFrame)) {
			flush();
			channel = event.type;
			nextFrame = now + 32;
			deliver(event);
			return;
		}
		if (pending) pending.text += event.text;
		else pending = { ...event };
		timer ??= setTimeout(flush, Math.max(0, nextFrame - now));
	}
	return { push, flush };
}

export interface BackgroundEditJobRecord {
	jobId: string;
	ownerId: string;
	projectId: string;
	userMessageId: string;
	modelMessageId: string;
	prompt: string;
	model?: string;
	status: "queued" | "running" | "completed" | "failed" | "stopped";
	stage: string;
	step: string;
	detail?: string;
	progress: number;
	thoughts?: string;
	text?: string;
	processingSteps?: number;
	activitySteps?: Array<{ at: number; after: number; step: string; detail?: string }>;
	toolCalls?: BackgroundEditToolCallRecord[];
	toolCallsJson?: string;
	interactionId?: string;
	usage?: GeminiUsage;
	usageJson?: string;
	error?: string;
	stopRequestedByUser?: boolean;
	appliedToTimeline?: boolean;
	createdAt: number;
	updatedAt: number;
}

export function isBackgroundEditJobActive(
	job: Pick<BackgroundEditJobRecord, "status"> | null | undefined,
): boolean {
	return job?.status === "queued" || job?.status === "running";
}

// Retry keeps the user's message and allocates a fresh reply and job.
// Convex still returns the failed attempt alongside the replacement.
export function supersededReplyIds(
	jobs: readonly Pick<BackgroundEditJobRecord,
		"userMessageId" | "modelMessageId" | "status" | "createdAt" | "toolCalls" | "toolCallsJson"
	>[],
) {
	const latest = new Map<string, number>();
	for (const job of jobs) {
		latest.set(job.userMessageId, Math.max(job.createdAt, latest.get(job.userMessageId) ?? 0));
	}
	return new Set(jobs.filter((job) =>
		(job.status === "failed" || job.status === "stopped") &&
		job.createdAt < latest.get(job.userMessageId)! &&
		// Partial edits still need normal timeline reconciliation.
		parseEditJobToolCalls(job).length === 0
	).map((job) => job.modelMessageId));
}

export function parseEditJobToolCalls(
	job: Pick<BackgroundEditJobRecord, "toolCalls" | "toolCallsJson">,
): BackgroundEditToolCallRecord[] {
	if (Array.isArray(job.toolCalls) && job.toolCalls.length > 0) {
		return job.toolCalls;
	}
	if (typeof job.toolCallsJson === "string" && job.toolCallsJson.trim()) {
		try {
			const parsed = JSON.parse(job.toolCallsJson);
			if (Array.isArray(parsed)) {
				return parsed.filter(
					(item): item is BackgroundEditToolCallRecord =>
						Boolean(item && typeof item.toolName === "string" && item.result),
				);
			}
		} catch {
			return [];
		}
	}
	return [];
}

export function parseEditJobUsage(
	job: Pick<BackgroundEditJobRecord, "usage" | "usageJson">,
): GeminiUsage | null {
	if (job.usage) return job.usage;
	if (typeof job.usageJson === "string" && job.usageJson.trim()) {
		try {
			return JSON.parse(job.usageJson) as GeminiUsage;
		} catch {
			return null;
		}
	}
	return null;
}

export function toHumanEditJobError(
	error: unknown,
	fallback = "Background editing paused due to a temporary issue. Please retry.",
): string {
	return sanitizeUserFacingError({ error, fallback });
}

export async function startBackgroundEditJob(body: {
	jobId: string;
	userMessageId: string;
	modelMessageId: string;
	text: string;
	attachments: Array<{ name: string; agentic?: boolean }>;
	previousInteractionId?: string;
	historyTurns?: Array<{ role: "user" | "model"; text: string }>;
	thinkingLevel: GeminiThinkingLevel;
	model: GeminiModelId;
	videoFilename?: string;
	timeline?: EditTimeline;
	projectId: string;
	projectSkill?: { name: string; instructions: string };
	userSkill?: unknown;
	usePersonalStyle?: boolean;
}): Promise<BackgroundEditJobRecord> {
	return withClientRetry({
		maxAttempts: 3,
		baseDelayMs: 600,
		fn: async () => {
			let res: Response;
			try {
				res = await bavkFetch("/api/gemini/edit-jobs/start", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				});
			} catch (err) {
				throw new TypeError(
					toHumanEditJobError(err, "Could not start server edit job. Retrying..."),
				);
			}

			const payload = (await res.json().catch(() => null)) as
				| { ok?: boolean; job?: BackgroundEditJobRecord; error?: string }
				| null;

			if (!res.ok || !payload?.ok || !payload.job) {
				const friendly = toHumanEditJobError(
					payload?.error || `Failed to start edit job (${res.status}).`,
					"Unable to start background edit on server right now.",
				);
				if (isTransientClientStatus(res.status)) {
					const transientErr = new TypeError(friendly);
					throw transientErr;
				}
				throw new Error(friendly);
			}

			return payload.job;
		},
	});
}

export async function startAndStreamBackgroundEditJob({
	body,
	signal,
	onEvent,
}: {
	body: Parameters<typeof startBackgroundEditJob>[0];
	signal: AbortSignal;
	onEvent: (event: LiveEditJobStreamEvent) => void;
}): Promise<{
	jobStarted: boolean;
	streamedToTerminal: boolean;
	job?: BackgroundEditJobRecord;
}> {
	const response = await withClientRetry({
		maxAttempts: 3,
		baseDelayMs: 600,
		fn: async () => {
			let res: Response;
			try {
				res = await bavkFetch("/api/gemini/edit-jobs/start", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Accept: "text/event-stream",
					},
					body: JSON.stringify(body),
					signal,
				});
			} catch (err) {
				if (signal.aborted) throw err;
				throw new TypeError(
					toHumanEditJobError(err, "Could not start live edit session. Retrying..."),
				);
			}

			if (!res.ok) {
				const payload = (await res.json().catch(() => null)) as { error?: string } | null;
				const friendly = toHumanEditJobError(
					payload?.error || `Failed to start edit job (${res.status}).`,
					"Unable to start edit on server right now.",
				);
				if (isTransientClientStatus(res.status)) {
					throw new TypeError(friendly);
				}
				throw new Error(friendly);
			}

			return res;
		},
	});

	const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
	if (!contentType.includes("text/event-stream") || !response.body) {
		const payload = (await response.json().catch(() => null)) as {
			ok?: boolean;
			job?: BackgroundEditJobRecord;
		} | null;
		if (!payload?.ok || !payload.job) {
			throw new Error("Unable to start edit on server right now.");
		}
		onEvent({ type: "job_started", job: payload.job });
		return { jobStarted: true, streamedToTerminal: false, job: payload.job };
	}

	let jobStarted = false;
	let streamedToTerminal = false;
	let latestJob: BackgroundEditJobRecord | undefined;
	const deltas = batchLiveText(onEvent, signal);

	try {
		await readEventStream({
			body: response.body,
			onData: (raw) => {
				if (!raw || typeof raw !== "object" || !("type" in raw)) return;
				const event = raw as LiveEditJobStreamEvent;
				if (event.type === "job_started" || event.type === "snapshot") {
					jobStarted = true;
					latestJob = event.job;
				} else if (
					event.type === "done" ||
					event.type === "stopped" ||
					event.type === "error"
				) {
					streamedToTerminal = true;
					if ("job" in event && event.job) latestJob = event.job;
				}
				deltas.push(event);
			},
		});
	} catch (streamErr) {
		// Once the backend job is reserved, any mid-stream drop hands off seamlessly to Convex/poll recovery.
		if (!jobStarted || signal.aborted) {
			throw streamErr;
		}
	} finally {
		deltas.flush();
	}

	return { jobStarted, streamedToTerminal, job: latestJob };
}

export async function fetchBackgroundEditJob(
	jobId: string,
): Promise<BackgroundEditJobRecord | null> {
	const res = await bavkFetch(
		`/api/gemini/edit-jobs/${encodeURIComponent(jobId)}`,
		{ cache: "no-store" },
	);
	if (res.status === 404) return null;
	const payload = (await res.json().catch(() => null)) as
		| { ok?: boolean; job?: BackgroundEditJobRecord | null; error?: string }
		| null;
	if (!res.ok || !payload?.ok) {
		throw new Error(
			toHumanEditJobError(
				payload?.error || `Unable to check edit status (${res.status}).`,
			),
		);
	}
	return payload.job ?? null;
}

export async function stopBackgroundEditJob(
	jobId: string,
): Promise<BackgroundEditJobRecord | null> {
	const res = await bavkFetch(
		`/api/gemini/edit-jobs/${encodeURIComponent(jobId)}/stop`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
		},
	);
	const payload = (await res.json().catch(() => null)) as
		| { ok?: boolean; job?: BackgroundEditJobRecord | null; error?: string }
		| null;
	if (!res.ok || !payload?.ok) {
		throw new Error(
			toHumanEditJobError(
				payload?.error || "Could not stop the edit job right now.",
			),
		);
	}
	return payload.job ?? null;
}

/**
 * Resolves whether incoming server `job.text` should update local `message.text`.
 * Avoids wiping client tool-fallback/applied blocks when `job.text` hasn't changed.
 */
export function resolveSyncedEditJobText({
	existingText,
	incomingServerText,
	prevServerText,
}: {
	existingText: string;
	incomingServerText: string | undefined;
	prevServerText: string | undefined;
}): { shouldUpdate: boolean; nextText: string } {
	if (incomingServerText === undefined) {
		return { shouldUpdate: false, nextText: existingText };
	}
	if (!incomingServerText.trim() && existingText.trim()) {
		return { shouldUpdate: false, nextText: existingText };
	}
	if (incomingServerText !== prevServerText || !existingText.trim()) {
		return { shouldUpdate: true, nextText: incomingServerText };
	}
	return { shouldUpdate: false, nextText: existingText };
}

/**
 * Locks in thinking duration once main text output starts arriving or the job ends.
 */
export function computeEditJobThoughtSeconds({
	currentThoughtSeconds,
	thoughts,
	hasMainOutput,
	isTerminal,
	createdAt,
	updatedAt,
}: {
	currentThoughtSeconds?: number;
	thoughts: string;
	hasMainOutput: boolean;
	isTerminal: boolean;
	createdAt?: number;
	updatedAt?: number;
}): number | undefined {
	if (currentThoughtSeconds !== undefined) return currentThoughtSeconds;
	if (!thoughts.trim() || (!hasMainOutput && !isTerminal)) return undefined;
	if (typeof createdAt !== "number") return undefined;
	const endTime = isTerminal && typeof updatedAt === "number" ? updatedAt : Date.now();
	return Math.max(1, Math.round((endTime - createdAt) / 1000));
}

/**
 * Ensures tool cards still show a clean main-text fallback when the model emitted no text.
 */
export function buildToolFallbackTextPatch({
	currentText,
	fallbackText,
	preserveStreamedText,
	failed = false,
}: {
	currentText: string;
	fallbackText: string;
	preserveStreamedText: boolean;
	failed?: boolean;
}): { status?: "done" | "error"; text?: string } {
	if (!preserveStreamedText) {
		return { status: failed ? "error" : "done", text: fallbackText };
	}
	return currentText.trim() ? {} : { text: fallbackText };
}
