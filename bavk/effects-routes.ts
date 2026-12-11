import { Hono } from "hono";
import { basename, join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
	SERVER_EFFECT_SPECS,
	planEffects,
	runFfmpeg,
	type TimelineEffectRecord,
} from "./effects-planner";
import { getGoogleGenAiClient } from "./gemini-veo-client";

export const effectsRoutes = new Hono();

const UPLOAD_ROOT = join(process.cwd(), "uploads");
const VIDEO_DIR = join(UPLOAD_ROOT, "video");
if (!existsSync(VIDEO_DIR)) {
	mkdirSync(VIDEO_DIR, { recursive: true });
}

export type EffectTargetMode =
	| "selected_clip"
	| "clip_at_playhead"
	| "timeline_range"
	| "all_clips"
	| "effect_track"
	| "clip_index";

export type EffectAiAction =
	| {
			type: "addEffect";
			effectType: string;
			target?: EffectTargetMode;
			clipIndex?: number;
			clipName?: string;
			startSeconds?: number;
			endSeconds?: number;
			durationSeconds?: number;
			params?: Record<string, number | string | boolean>;
	  }
	| {
			type: "updateEffectParam";
			effectType?: string;
			effectId?: string;
			key: string;
			value?: number | string | boolean;
			multiplier?: number;
	  }
	| {
			type: "removeEffect";
			effectType?: string;
			all?: boolean;
	  }
	| {
			type: "toggleEffect";
			effectType?: string;
			enabled: boolean;
	  }
	| {
			type: "moveOrTrimEffect";
			effectType: string;
			startSeconds?: number;
			endSeconds?: number;
			durationSeconds?: number;
	  }
	| {
			type: "setTransition";
			transitionType: string;
			target?: EffectTargetMode;
			clipIndex?: number;
			clipName?: string;
			durationSeconds?: number;
			params?: Record<string, number | string | boolean>;
	  };

const EFFECT_AI_SYSTEM_PROMPT = `You are Simple Cut's AI Effects Controller.
Convert a natural-language video editing request into a JSON object with:
{ "summary": string, "actions": EffectAiAction[] }

Available effect IDs & parameter bounds (respect min/max strictly):
${Object.values(SERVER_EFFECT_SPECS)
	.map(
		(s) =>
			`- "${s.id}" (${s.name}, category: ${s.category}): ${Object.values(s.params)
				.map(
					(p) =>
						`${p.key} [${p.type}${p.min !== undefined ? `, min=${p.min}` : ""}${p.max !== undefined ? `, max=${p.max}` : ""}, default=${p.default}]`,
				)
				.join(", ")}`,
	)
	.join("\n")}

Allowed action shapes:
1. {"type":"addEffect","effectType":"<id>","target":"selected_clip|clip_at_playhead|timeline_range|all_clips|effect_track|clip_index"?,"clipIndex":number?,"clipName":string?,"startSeconds":number?,"endSeconds":number?,"durationSeconds":number?,"params":{...}?}
2. {"type":"updateEffectParam","effectType":"<id>?","effectId":"<existing>?","key":"<paramKey>","value":number|string|boolean?,"multiplier":number?}
3. {"type":"removeEffect","effectType":"<id>?","all":boolean?}
4. {"type":"toggleEffect","effectType":"<id>?","enabled":boolean}
5. {"type":"moveOrTrimEffect","effectType":"<id>","startSeconds":number?,"endSeconds":number?,"durationSeconds":number?}
6. {"type":"setTransition","transitionType":"<transition-id>","target":"selected_clip|all_clips|clip_index"?,"clipIndex":number?,"durationSeconds":number?,"params":{...}?}

Rules:
- Respond ONLY with valid JSON.
- Always clamp numeric values within each param's [min, max].
- For requests like "at 12 seconds" or "from 2 to 6 seconds", set "target":"timeline_range", "startSeconds", and "endSeconds" / "durationSeconds".
- For requests like "all clips" or "every clip", set "target":"all_clips". For "clip 2", set "target":"clip_index" and "clipIndex": 2.
- For "make <effect> stronger/more intense", set multiplier: 1.4 on its main intensity/amount parameter (or "softer/weaker/less" -> multiplier: 0.65).
- Transitions: use "setTransition" with one of: crossfade, wipe-left, slide-left, zoom-transition, glitch-cut.`;

function matchEffectSpecFromText(text: string): string | null {
	const lower = text.toLowerCase();
	const aliases: Array<[RegExp, string]> = [
		[/\bzoom[\s-]*punch\b/, "zoom-punch"],
		[/\bcamera[\s-]*shake|\bshake\b/, "shake"],
		[/\bslide[\s-]*cut\b/, "slide-left"],
		[/\bslide\b/, "slide"],
		[/\bfade\b/, "fade"],
		[/\bspin\b|\brotate\b/, "spin"],
		[/\bbounce\b/, "bounce"],
		[/\bglitch[\s-]*cut\b/, "glitch-cut"],
		[/\bglitch\b/, "glitch"],
		[/\brgb[\s-]*split\b/, "rgb-split"],
		[/\bchromatic\b/, "chromatic-aberration"],
		[/\bblur\b|\bgaussian\b/, "blur"],
		[/\bvignette\b/, "vignette"],
		[/\bcolou?r[\s-]*adjust\b|\bbrightness\b|\bcontrast\b|\bsaturation\b/, "color-adjust"],
		[/\bblack\s*(and|&)\s*white\b|\bmonochrome\b|\bgrayscale\b|\bnoir\b/, "black-and-white"],
		[/\bsharpen\b|\bcrisp\b/, "sharpen"],
		[/\bfilm[\s-]*grain\b|\bgrain\b/, "film-grain"],
		[/\bflash\b|\bstrobe\b/, "flash"],
		[/\bscanlines?\b|\bcrt\b|\bvhs\b/, "scanlines"],
		[/\bneon\b|\bglow\b/, "neon-glow"],
		[/\bcross\s*(fade|dissolve)\b|\bdissolve\b/, "crossfade"],
		[/\bwipe\b/, "wipe-left"],
		[/\bzoom[\s-]*cut\b|\bzoom[\s-]*transition\b/, "zoom-transition"],
	];
	for (const [pattern, id] of aliases) {
		if (pattern.test(lower)) return id;
	}
	return null;
}

function getPrimaryNumericParamKey(effectId: string): string | null {
	const spec = SERVER_EFFECT_SPECS[effectId];
	if (!spec) return null;
	const preferred = ["intensity", "amount", "rotations", "brightness", "fadeIn", "duration"];
	for (const k of preferred) {
		if (spec.params[k]?.type === "number") return k;
	}
	const firstNum = Object.values(spec.params).find((p) => p.type === "number");
	return firstNum?.key ?? null;
}

export function sanitizeEffectActions(actions: EffectAiAction[]): EffectAiAction[] {
	const clean: EffectAiAction[] = [];
	for (const action of actions) {
		if (action.type === "addEffect") {
			if (!SERVER_EFFECT_SPECS[action.effectType]) continue;
			const spec = SERVER_EFFECT_SPECS[action.effectType];
			const params: Record<string, number | string | boolean> = {};
			for (const [k, v] of Object.entries(action.params ?? {})) {
				const pSpec = spec.params[k];
				if (!pSpec) continue;
				if (pSpec.type === "number" && typeof v === "number") {
					const min = pSpec.min ?? -Infinity;
					const max = pSpec.max ?? Infinity;
					params[k] = Math.min(max, Math.max(min, v));
				} else {
					params[k] = v;
				}
			}
			const start =
				typeof action.startSeconds === "number" && Number.isFinite(action.startSeconds)
					? Math.max(0, action.startSeconds)
					: undefined;
			const derivedDuration =
				typeof action.durationSeconds === "number" && action.durationSeconds > 0
					? action.durationSeconds
					: start !== undefined &&
						  typeof action.endSeconds === "number" &&
						  action.endSeconds > start
						? action.endSeconds - start
						: undefined;
			const derivedEnd =
				typeof action.endSeconds === "number" && Number.isFinite(action.endSeconds)
					? action.endSeconds
					: start !== undefined && derivedDuration !== undefined
						? start + derivedDuration
						: undefined;
			const normalizedTarget =
				action.target ??
				(typeof action.clipIndex === "number"
					? "clip_index"
					: start !== undefined
						? "timeline_range"
						: undefined);
			clean.push({
				...action,
				...(normalizedTarget ? { target: normalizedTarget } : {}),
				...(start !== undefined ? { startSeconds: start } : {}),
				...(derivedEnd !== undefined ? { endSeconds: derivedEnd } : {}),
				...(derivedDuration !== undefined ? { durationSeconds: derivedDuration } : {}),
				params,
			});
			continue;
		}
		if (action.type === "moveOrTrimEffect") {
			const start =
				typeof action.startSeconds === "number" && Number.isFinite(action.startSeconds)
					? Math.max(0, action.startSeconds)
					: undefined;
			const derivedDuration =
				typeof action.durationSeconds === "number" && action.durationSeconds > 0
					? action.durationSeconds
					: start !== undefined &&
						  typeof action.endSeconds === "number" &&
						  action.endSeconds > start
						? action.endSeconds - start
						: undefined;
			clean.push({
				...action,
				...(start !== undefined ? { startSeconds: start } : {}),
				...(derivedDuration !== undefined ? { durationSeconds: derivedDuration } : {}),
			});
			continue;
		}
		if (action.type === "setTransition") {
			const spec = SERVER_EFFECT_SPECS[action.transitionType];
			if (!spec || spec.category !== "transition") continue;
			clean.push(action);
			continue;
		}
		clean.push(action);
	}
	return clean;
}

export function parseEffectAiActionsHeuristically(prompt: string): {
	summary: string;
	actions: EffectAiAction[];
} {
	const lower = prompt.toLowerCase();
	const actions: EffectAiAction[] = [];
	const notes: string[] = [];

	const matchedId = matchEffectSpecFromText(prompt);
	const rangeMatch = lower.match(
		/\b(?:from|between)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?\s*(?:to|and|-)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?\b/,
	);
	const timeMatch = lower.match(/\bat\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\b/);
	const durMatch = lower.match(/\bfor\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\b/);

	const startSeconds = rangeMatch
		? Number.parseFloat(rangeMatch[1])
		: timeMatch
			? Number.parseFloat(timeMatch[1])
			: undefined;
	const endSeconds = rangeMatch ? Number.parseFloat(rangeMatch[2]) : undefined;
	const durationSeconds =
		rangeMatch && startSeconds !== undefined && endSeconds !== undefined && endSeconds > startSeconds
			? endSeconds - startSeconds
			: durMatch
				? Number.parseFloat(durMatch[1])
				: undefined;

	const clipIndexMatch = lower.match(/\bclip\s*#?\s*(\d+)\b/);
	const clipIndex = clipIndexMatch ? Number.parseInt(clipIndexMatch[1], 10) : undefined;
	const target: EffectTargetMode | undefined = /\ball\s*clips?\b|\bevery\s*clip\b|\bentire\s*(?:video|timeline)\b|\bwhole\s*(?:video|timeline)\b/.test(
		lower,
	)
		? "all_clips"
		: clipIndex !== undefined
			? "clip_index"
			: startSeconds !== undefined
				? "timeline_range"
				: undefined;

	const isRemove = /\b(remove|delete|clear|strip)\b/.test(lower);
	const isDisable = /\b(disable|turn off|mute|hide)\b/.test(lower);
	const isEnable = /\b(enable|turn on|show)\b/.test(lower);
	const isStronger = /\b(stronger|more|increase|boost|higher|heavier|up)\b/.test(lower);
	const isWeaker = /\b(weaker|less|decrease|reduce|lower|softer|subtle)\b/.test(lower);
	const isTransition = matchedId && SERVER_EFFECT_SPECS[matchedId]?.category === "transition";

	if (isRemove) {
		if (/\ball\b/.test(lower) && !matchedId) {
			actions.push({ type: "removeEffect", all: true });
			notes.push("removed all effects");
		} else if (matchedId) {
			actions.push({ type: "removeEffect", effectType: matchedId, all: /\ball\b/.test(lower) });
			notes.push(`removed ${SERVER_EFFECT_SPECS[matchedId]?.name ?? matchedId}`);
		}
	} else if (isDisable && matchedId) {
		actions.push({ type: "toggleEffect", effectType: matchedId, enabled: false });
		notes.push(`disabled ${SERVER_EFFECT_SPECS[matchedId]?.name ?? matchedId}`);
	} else if (isEnable && matchedId) {
		actions.push({ type: "toggleEffect", effectType: matchedId, enabled: true });
		notes.push(`enabled ${SERVER_EFFECT_SPECS[matchedId]?.name ?? matchedId}`);
	} else if (isTransition && matchedId) {
		actions.push({
			type: "setTransition",
			transitionType: matchedId,
			...(target ? { target } : {}),
			...(clipIndex !== undefined ? { clipIndex } : {}),
			...(durationSeconds ? { durationSeconds } : {}),
		});
		notes.push(`applied ${SERVER_EFFECT_SPECS[matchedId]?.name ?? matchedId} transition`);
	} else if ((isStronger || isWeaker) && matchedId) {
		const key = getPrimaryNumericParamKey(matchedId);
		if (key) {
			actions.push({
				type: "updateEffectParam",
				effectType: matchedId,
				key,
				multiplier: isStronger ? 1.45 : 0.65,
			});
			notes.push(`${isStronger ? "increased" : "reduced"} ${SERVER_EFFECT_SPECS[matchedId]?.name ?? matchedId}`);
		}
	} else if (matchedId) {
		const spec = SERVER_EFFECT_SPECS[matchedId];
		const params: Record<string, number> = {};
		const numSet = !rangeMatch ? lower.match(/\bto\s+(-?\d+(?:\.\d+)?)\b/) : null;
		const key = getPrimaryNumericParamKey(matchedId);
		if (numSet && key && spec?.params[key]) {
			const min = spec.params[key].min ?? -Infinity;
			const max = spec.params[key].max ?? Infinity;
			params[key] = Math.min(max, Math.max(min, Number.parseFloat(numSet[1])));
		}
		if (/\badd\b|\bapply\b|\bput\b|\bwith\b/.test(lower) || startSeconds !== undefined || target !== undefined) {
			actions.push({
				type: "addEffect",
				effectType: matchedId,
				...(target ? { target } : {}),
				...(clipIndex !== undefined ? { clipIndex } : {}),
				...(startSeconds !== undefined ? { startSeconds } : {}),
				...(endSeconds !== undefined ? { endSeconds } : {}),
				...(durationSeconds !== undefined ? { durationSeconds } : {}),
				...(Object.keys(params).length > 0 ? { params } : {}),
			});
			notes.push(
				`added ${spec?.name ?? matchedId}${startSeconds !== undefined ? ` at ${startSeconds}s` : ""}`,
			);
		} else if (key && params[key] !== undefined) {
			actions.push({
				type: "updateEffectParam",
				effectType: matchedId,
				key,
				value: params[key],
			});
			notes.push(`set ${spec?.name ?? matchedId} ${key} to ${params[key]}`);
		} else {
			actions.push({
				type: "addEffect",
				effectType: matchedId,
				...(target ? { target } : {}),
				...(clipIndex !== undefined ? { clipIndex } : {}),
				...(startSeconds !== undefined ? { startSeconds } : {}),
				...(endSeconds !== undefined ? { endSeconds } : {}),
				...(durationSeconds !== undefined ? { durationSeconds } : {}),
			});
			notes.push(`applied ${spec?.name ?? matchedId}`);
		}
	}

	return {
		summary: notes.length > 0 ? `Updated effects: ${notes.join(", ")}.` : "No effect action matched.",
		actions: sanitizeEffectActions(actions),
	};
}

effectsRoutes.get("/effects/registry", (c) => {
	return c.json({
		success: true,
		effects: Object.values(SERVER_EFFECT_SPECS),
	});
});

effectsRoutes.post("/effects/plan", async (c) => {
	try {
		const body = (await c.req.json()) as { effects?: TimelineEffectRecord[] };
		const effects = Array.isArray(body?.effects) ? body.effects : [];
		const plan = planEffects({ effects });
		return c.json({ success: true, ...plan });
	} catch (err: any) {
		return c.json({ error: err?.message || "Failed to plan effects" }, 400);
	}
});

effectsRoutes.post("/effects/render", async (c) => {
	try {
		const body = (await c.req.json()) as {
			filename?: string;
			effects?: TimelineEffectRecord[];
		};
		const safeFilename = basename(body?.filename || "");
		if (!safeFilename) {
			return c.json({ error: "filename is required." }, 400);
		}
		const inputPath = join(VIDEO_DIR, safeFilename);
		if (!existsSync(inputPath)) {
			return c.json({ error: `Video not found: ${safeFilename}` }, 404);
		}

		const effects = Array.isArray(body?.effects) ? body.effects : [];
		const { ffmpegFilters, shaderPasses } = planEffects({ effects });

		const outputName = `fx_${randomUUID().slice(0, 8)}_${safeFilename}`;
		const outputPath = join(VIDEO_DIR, outputName);

		const exitCode = await new Promise<number>((resolve, reject) => {
			const proc = runFfmpeg(inputPath, outputPath, ffmpegFilters);
			proc.on("error", reject);
			proc.on("close", (code) => resolve(code ?? 1));
		});

		if (exitCode !== 0 || !existsSync(outputPath)) {
			return c.json({ error: `FFmpeg exited with code ${exitCode}` }, 500);
		}

		return c.json({
			success: true,
			filename: outputName,
			streamUrl: `/api/stream/video/${outputName}`,
			downloadUrl: `/api/download/video/${outputName}`,
			ffmpegFilters,
			pendingShaderPasses: shaderPasses,
		});
	} catch (err: any) {
		return c.json({ error: err?.message || "Effect render failed" }, 500);
	}
});

effectsRoutes.post("/effects/ai-actions", async (c) => {
	try {
		const body = (await c.req.json()) as {
			prompt?: string;
			activeEffects?: unknown[];
			selectedElement?: unknown;
		};
		const prompt = (body?.prompt || "").trim();
		if (!prompt) {
			return c.json({ error: "prompt is required." }, 400);
		}

		try {
			const client = getGoogleGenAiClient();
			const response = await client.models.generateContent({
				model: "gemini-3.8-flash",
				contents: [
					{
						role: "user",
						parts: [
							{
								text: `${EFFECT_AI_SYSTEM_PROMPT}\n\nActive effects on selection/timeline: ${JSON.stringify(
									body.activeEffects ?? [],
								)}\nSelected element: ${JSON.stringify(body.selectedElement ?? null)}\nUser request: "${prompt}"`,
							},
						],
					},
				],
				config: {
					abortSignal: AbortSignal.timeout(5_500),
				},
			});
			const text = response.text || "";
			const match = text.match(/\{[\s\S]*\}/);
			if (match) {
				const parsed = JSON.parse(match[0]) as {
					summary?: string;
					actions?: EffectAiAction[];
				};
				if (Array.isArray(parsed.actions) && parsed.actions.length > 0) {
					const safe = sanitizeEffectActions(parsed.actions);
					if (safe.length > 0) {
						return c.json({
							success: true,
							source: "gemini",
							summary: parsed.summary || "Updated effects.",
							actions: safe,
						});
					}
				}
			}
		} catch {
			// Fall back cleanly to deterministic parser below
		}

		const fallback = parseEffectAiActionsHeuristically(prompt);
		return c.json({
			success: true,
			source: "heuristic",
			summary: fallback.summary,
			actions: fallback.actions,
		});
	} catch (err: any) {
		return c.json({ error: err?.message || "Failed to parse effect actions." }, 500);
	}
});
