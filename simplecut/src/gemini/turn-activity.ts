import type { BackgroundEditToolCallRecord } from "./edit-jobs";

export interface TurnActivity {
	startedAt: number;
	endedAt?: number;
	/** The number of results already received places each update between calls. */
	steps: { after: number; step: string; detail?: string; at?: number }[];
	tools: { label: string; failed: boolean; at?: number; elapsedMs?: number; output?: string }[];
}

const MAX_STEPS = 24;
const MAX_TOOLS = 32;
const short = (value: string) => value.trim().slice(0, 180);
const validTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n < 8.64e15;

// Describe the output without copying prompts, internal paths or tool logs into chat.
function outputSummary(result: Record<string, unknown>) {
	const parts: string[] = [];
	if (typeof result.durationSeconds === "number" && Number.isFinite(result.durationSeconds) && result.durationSeconds > 0) {
		parts.push(formatWorkTime(Math.round(result.durationSeconds) * 1000));
	}
	for (const [value, name] of [
		[result.sceneCount, "scene"], [result.points, "keyframe"],
		[result.layers, "layer"], [result.captions, "caption"],
	] as const) {
		const count = Array.isArray(value) ? value.length : value;
		if (typeof count === "number" && Number.isSafeInteger(count) && count > 0) {
			parts.push(count + " " + name + (count === 1 ? "" : "s"));
		}
	}
	return parts.join(" · ");
}

export function startActivity(startedAt: number): TurnActivity {
	return { startedAt, steps: [], tools: [] };
}

// Live SSE and reconnect snapshots both carry the ordered prefix of calls.
// Two calls to the same tool are distinct. Replaying a prefix is idempotent.
export function recordTools(activity: TurnActivity, calls: BackgroundEditToolCallRecord[]): TurnActivity {
	if (calls.length <= activity.tools.length) return activity;
	const tools = calls.slice(0, MAX_TOOLS).map(({ toolName, result, startedAt, completedAt }) => ({
		label: short(typeof result.toolLabel === "string" && result.toolLabel.trim()
			? result.toolLabel : toolName.replaceAll("_", " ")),
		failed: result.success === false,
		...(validTime(completedAt) ? { at: completedAt } : {}),
		...(validTime(completedAt) && validTime(startedAt) && completedAt >= startedAt
			? { elapsedMs: completedAt - startedAt } : {}),
		...(result.success === true ? { output: outputSummary(result) } : {}),
	}));
	return { ...activity, tools };
}

export function recordStep(activity: TurnActivity, rawStep: string, rawDetail?: string, at?: number): TurnActivity {
	const step = short(rawStep);
	const detail = rawDetail ? short(rawDetail) : undefined;
	// Connection state and streamed reply text already have their own UI.
	if (!step || /^(?:Starting live AI session|Queued on server|Writing the reply|Executing AI editing tool|Editing on server|Continuing live sync)/i.test(step)) {
		return activity;
	}
	const after = activity.tools.length;
	if (after && step === activity.tools[after - 1].label + " ready") return activity;
	const last = activity.steps.at(-1);
	if (last?.after === after && last.step === step && last.detail === detail) return activity;
	return { ...activity, steps: [...activity.steps.slice(1 - MAX_STEPS), { after, step, detail, ...(validTime(at) ? { at } : {}) }] };
}

/** Keep only display data when restoring a saved project, never tool arguments or results. */
export function restoreActivity(value?: TurnActivity): TurnActivity | undefined {
	if (!value || !Number.isFinite(value.startedAt) || !Array.isArray(value.steps) || !Array.isArray(value.tools)) return;
	const tools = value.tools.slice(0, MAX_TOOLS).flatMap(tool =>
		typeof tool?.label === "string" ? [{
			label: short(tool.label), failed: tool.failed === true,
			...(validTime(tool.at) ? { at: tool.at } : {}),
			...(typeof tool.elapsedMs === "number" && Number.isFinite(tool.elapsedMs) && tool.elapsedMs >= 0 ? { elapsedMs: tool.elapsedMs } : {}),
			...(typeof tool.output === "string" ? { output: short(tool.output) } : {}),
		}] : []);
	const steps = value.steps.slice(-MAX_STEPS).flatMap(entry =>
		typeof entry?.step === "string" && Number.isInteger(entry.after) && entry.after >= 0 && entry.after <= tools.length
			? [{ after: entry.after, step: short(entry.step), detail: typeof entry.detail === "string" ? short(entry.detail) : undefined,
				...(validTime(entry.at) ? { at: entry.at } : {}) }]
			: []);
	return {
		startedAt: value.startedAt,
		...(Number.isFinite(value.endedAt) ? { endedAt: value.endedAt } : {}),
		tools, steps,
	};
}

export function formatWorkTime(ms: number) {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	const minutes = Math.floor(seconds / 60);
	return [minutes >= 60 && Math.floor(minutes / 60) + "h", minutes > 0 && minutes % 60 + "m", seconds % 60 + "s"]
		.filter(Boolean).join(" ");
}
