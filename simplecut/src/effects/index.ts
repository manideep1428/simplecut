import { generateUUID } from "@/utils/id";
import { buildDefaultParamValues } from "@/params/registry";
import { effectsRegistry } from "./registry";
import { registerDefaultEffects } from "./definitions";
import type { ParamValues } from "@/params";
import type {
	ClipTransition,
	Effect,
	EffectCategory,
	EffectDefinition,
	EffectPass,
} from "@/effects/types";
import { VISUAL_ELEMENT_TYPES } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";

export { effectsRegistry, registerDefaultEffects };
export * from "./types";

export function resolveEffectPasses({
	definition,
	effectParams,
	width,
	height,
	time,
	progress,
}: {
	definition: EffectDefinition;
	effectParams: ParamValues;
	width: number;
	height: number;
	time?: number;
	progress?: number;
}): EffectPass[] {
	const rawPasses = definition.renderer.buildPasses
		? definition.renderer.buildPasses({
				effectParams,
				width,
				height,
				time,
				progress,
			})
		: definition.renderer.passes.map((pass) => ({
				shader: pass.shader,
				...(pass.shaderSource ? { shaderSource: pass.shaderSource } : {}),
				uniforms: pass.uniforms({ effectParams, width, height, time, progress }),
			}));

	return rawPasses.map((pass) => {
		if (!pass.shaderSource) return pass;
		return {
			...pass,
			uniforms: {
				u_time: typeof time === "number" ? time : 0,
				u_progress: typeof progress === "number" ? progress : 0,
				...pass.uniforms,
			},
		};
	});
}

export function getEffectsByCategory({
	category,
	query,
}: {
	category?: EffectCategory | "all";
	query?: string;
} = {}): EffectDefinition[] {
	const needle = (query ?? "").trim().toLowerCase();
	return effectsRegistry.getAll().filter((def) => {
		const defCat = def.category ?? "filter";
		if (category && category !== "all" && defCat !== category) {
			return false;
		}
		if (!needle) return true;
		return (
			def.name.toLowerCase().includes(needle) ||
			def.type.toLowerCase().includes(needle) ||
			def.keywords.some((kw) => kw.toLowerCase().includes(needle))
		);
	});
}

export const EFFECT_TARGET_ELEMENT_TYPES = VISUAL_ELEMENT_TYPES;

export function buildDefaultEffectInstance({
	effectType,
}: {
	effectType: string;
}): Effect {
	registerDefaultEffects();
	const definition = effectsRegistry.get(effectType);
	const params: ParamValues = buildDefaultParamValues(definition.params);

	return {
		id: generateUUID(),
		type: effectType,
		params,
		enabled: true,
	};
}

export function buildDefaultClipTransition({
	transitionType,
}: {
	transitionType: string;
}): ClipTransition {
	registerDefaultEffects();
	const definition = effectsRegistry.get(transitionType);
	const params: ParamValues = buildDefaultParamValues(definition.params);
	const durationSec =
		typeof params.duration === "number" && params.duration > 0
			? params.duration
			: 0.5;

	return {
		id: generateUUID(),
		type: transitionType,
		duration: mediaTimeFromSeconds({ seconds: durationSec }),
		params,
		enabled: true,
	};
}
