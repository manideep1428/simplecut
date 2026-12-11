import { sanitizeUserFacingError } from "@/lib/human-error";
import { withClientRetry, isTransientClientStatus } from "@/lib/style-onboarding";
import type { GeminiModelId, GeminiThinkingLevel } from "./constants";
import type { GeminiUsage } from "./protocol";

export interface BackgroundEditToolCallRecord {
	toolName: string;
	result: Record<string, unknown>;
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
				res = await fetch("/api/gemini/edit-jobs/start", {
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

export async function fetchBackgroundEditJob(
	jobId: string,
): Promise<BackgroundEditJobRecord | null> {
	const res = await fetch(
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
	const res = await fetch(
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
