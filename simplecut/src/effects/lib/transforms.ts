import type { ElementAnimations } from "@/animation/types";
import { resolveEffectParamsAtTime } from "@/animation/effect-param-channel";
import { effectsRegistry } from "@/effects/registry";
import type {
	Effect,
	EffectTransformOffset,
} from "@/effects/types";

export function clamp01(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1, value));
}

export function easeOutCubic(t: number): number {
	const u = 1 - clamp01(t);
	return 1 - u * u * u;
}

export function easeInOutSine(t: number): number {
	return -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;
}

export function easeOutBounce(t: number): number {
	const x = clamp01(t);
	const n1 = 7.5625;
	const d1 = 2.75;
	if (x < 1 / d1) {
		return n1 * x * x;
	}
	if (x < 2 / d1) {
		const y = x - 1.5 / d1;
		return n1 * y * y + 0.75;
	}
	if (x < 2.5 / d1) {
		const y = x - 2.25 / d1;
		return n1 * y * y + 0.9375;
	}
	const y = x - 2.625 / d1;
	return n1 * y * y + 0.984375;
}

export function applyEasingCurve(t: number, curve: string): number {
	const x = clamp01(t);
	switch (curve) {
		case "linear":
			return x;
		case "easeInOutSine":
			return easeInOutSine(x);
		case "easeOutBounce":
			return easeOutBounce(x);
		case "easeOutCubic":
		default:
			return easeOutCubic(x);
	}
}

function readNum(
	params: Record<string, unknown>,
	key: string,
	fallback: number,
): number {
	const raw = params[key];
	if (typeof raw === "number" && Number.isFinite(raw)) return raw;
	if (typeof raw === "string") {
		const parsed = Number.parseFloat(raw);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

export function evaluateZoomPunch({
	effectParams,
	elapsedSeconds,
	durationSeconds,
}: {
	effectParams: Record<string, unknown>;
	elapsedSeconds: number;
	durationSeconds: number;
}): Partial<EffectTransformOffset> {
	const intensity = readNum(effectParams, "intensity", 0.35);
	const punchDuration = Math.min(
		Math.max(0.12, readNum(effectParams, "punchDuration", 0.45)),
		Math.max(0.12, durationSeconds),
	);
	const easing =
		typeof effectParams.easing === "string"
			? effectParams.easing
			: "easeOutCubic";

	if (elapsedSeconds > punchDuration) {
		return { scaleX: 1, scaleY: 1 };
	}

	const localT = clamp01(elapsedSeconds / punchDuration);
	// Quick punch in during first 25%, ease back smoothly over remainder.
	const envelope =
		localT < 0.25
			? applyEasingCurve(localT / 0.25, easing)
			: 1 - applyEasingCurve((localT - 0.25) / 0.75, easing);
	const boost = 1 + intensity * Math.max(0, envelope);
	return { scaleX: boost, scaleY: boost };
}

export function evaluateShake({
	effectParams,
	elapsedSeconds,
	width,
	height,
}: {
	effectParams: Record<string, unknown>;
	elapsedSeconds: number;
	width: number;
	height: number;
}): Partial<EffectTransformOffset> {
	const intensity = readNum(effectParams, "intensity", 0.4);
	const frequency = readNum(effectParams, "frequency", 18);
	const ampX = Math.max(4, width * 0.03) * intensity;
	const ampY = Math.max(4, height * 0.03) * intensity;
	const t = elapsedSeconds * frequency;

	const dx =
		(Math.sin(t * 2.1) * 0.65 + Math.cos(t * 3.7) * 0.35) * ampX;
	const dy =
		(Math.cos(t * 2.5) * 0.65 + Math.sin(t * 4.3) * 0.35) * ampY;
	const dRot = Math.sin(t * 1.9) * intensity * 4.5;

	return {
		positionX: dx,
		positionY: dy,
		rotate: dRot,
	};
}

export function evaluateSlide({
	effectParams,
	elapsedSeconds,
	durationSeconds,
	width,
	height,
}: {
	effectParams: Record<string, unknown>;
	elapsedSeconds: number;
	durationSeconds: number;
	width: number;
	height: number;
}): Partial<EffectTransformOffset> {
	const direction =
		typeof effectParams.direction === "string" ? effectParams.direction : "left";
	const slideDuration = Math.min(
		Math.max(0.1, readNum(effectParams, "slideDuration", 0.5)),
		Math.max(0.1, durationSeconds),
	);
	const distanceRatio = readNum(effectParams, "distance", 0.6);
	const progress = easeOutCubic(clamp01(elapsedSeconds / slideDuration));
	const remaining = 1 - progress;

	switch (direction) {
		case "right":
			return { positionX: -width * distanceRatio * remaining };
		case "up":
			return { positionY: height * distanceRatio * remaining };
		case "down":
			return { positionY: -height * distanceRatio * remaining };
		case "left":
		default:
			return { positionX: width * distanceRatio * remaining };
	}
}

export function evaluateFade({
	effectParams,
	elapsedSeconds,
	durationSeconds,
}: {
	effectParams: Record<string, unknown>;
	elapsedSeconds: number;
	durationSeconds: number;
}): Partial<EffectTransformOffset> {
	const fadeIn = Math.max(0, readNum(effectParams, "fadeIn", 0.4));
	const fadeOut = Math.max(0, readNum(effectParams, "fadeOut", 0.4));
	const safeDur = Math.max(0.05, durationSeconds);

	let alpha = 1;
	if (fadeIn > 0 && elapsedSeconds < fadeIn) {
		alpha = Math.min(alpha, easeInOutSine(elapsedSeconds / fadeIn));
	}
	const timeFromEnd = safeDur - elapsedSeconds;
	if (fadeOut > 0 && timeFromEnd < fadeOut) {
		alpha = Math.min(alpha, easeInOutSine(timeFromEnd / fadeOut));
	}
	return { opacity: clamp01(alpha) };
}

export function evaluateSpin({
	effectParams,
	progress,
}: {
	effectParams: Record<string, unknown>;
	progress: number;
}): Partial<EffectTransformOffset> {
	const rotations = readNum(effectParams, "rotations", 1);
	const direction =
		typeof effectParams.direction === "string" ? effectParams.direction : "cw";
	const sign = direction === "ccw" ? -1 : 1;
	const eased = easeInOutSine(progress);
	return { rotate: sign * rotations * 360 * eased };
}

export function evaluateBounce({
	effectParams,
	elapsedSeconds,
	durationSeconds,
	height,
}: {
	effectParams: Record<string, unknown>;
	elapsedSeconds: number;
	durationSeconds: number;
	height: number;
}): Partial<EffectTransformOffset> {
	const intensity = readNum(effectParams, "intensity", 0.5);
	const bounceDur = Math.min(
		Math.max(0.15, readNum(effectParams, "bounceDuration", 0.6)),
		Math.max(0.15, durationSeconds),
	);
	const t = clamp01(elapsedSeconds / bounceDur);
	const eased = easeOutBounce(t);
	const drop = -(1 - eased) * Math.max(16, height * 0.14) * intensity;
	const squash = 1 + (1 - eased) * 0.12 * intensity;
	return {
		positionY: drop,
		scaleX: squash,
		scaleY: Math.max(0.5, 2 - squash),
	};
}

export interface AccumulatedTransformEffects {
	scaleX: number;
	scaleY: number;
	positionX: number;
	positionY: number;
	rotate: number;
	opacity: number;
}

export function resolveTransformEffects({
	effects,
	animations,
	localTimeTicks,
	elapsedSeconds,
	durationSeconds,
	width,
	height,
}: {
	effects: Effect[] | undefined;
	animations: ElementAnimations | undefined;
	localTimeTicks: number;
	elapsedSeconds: number;
	durationSeconds: number;
	width: number;
	height: number;
}): AccumulatedTransformEffects {
	const result: AccumulatedTransformEffects = {
		scaleX: 1,
		scaleY: 1,
		positionX: 0,
		positionY: 0,
		rotate: 0,
		opacity: 1,
	};

	if (!effects || effects.length === 0) {
		return result;
	}

	const safeDuration = Math.max(0.001, durationSeconds);
	const safeElapsed = Math.max(0, elapsedSeconds);
	const progress = clamp01(safeElapsed / safeDuration);

	for (const effect of effects) {
		if (!effect.enabled || !effectsRegistry.has(effect.type)) {
			continue;
		}
		const definition = effectsRegistry.get(effect.type);
		if (!definition.transform) {
			continue;
		}
		const resolvedParams = resolveEffectParamsAtTime({
			effectId: effect.id,
			params: effect.params,
			animations,
			localTime: localTimeTicks,
		});
		const delta = definition.transform({
			effectParams: resolvedParams,
			progress,
			elapsedSeconds: safeElapsed,
			durationSeconds: safeDuration,
			width,
			height,
		});

		if (typeof delta.scaleX === "number") result.scaleX *= delta.scaleX;
		if (typeof delta.scaleY === "number") result.scaleY *= delta.scaleY;
		if (typeof delta.positionX === "number") result.positionX += delta.positionX;
		if (typeof delta.positionY === "number") result.positionY += delta.positionY;
		if (typeof delta.rotate === "number") result.rotate += delta.rotate;
		if (typeof delta.opacity === "number") {
			result.opacity *= clamp01(delta.opacity);
		}
	}

	return result;
}
