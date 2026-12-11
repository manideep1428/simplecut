import type { ParamDefinition, ParamValues } from "@/params";
import type { MediaTime } from "@/wasm";

export const EFFECT_CATEGORIES = [
	"transform",
	"glitch",
	"blur",
	"colour",
	"filter",
	"transition",
	"overlay",
	"text",
] as const;

export type EffectCategory = (typeof EFFECT_CATEGORIES)[number];

export interface EffectLicence {
	name: string;
	spdx: string;
	sourceUrl?: string;
	notes?: string;
}

export interface Effect {
	id: string;
	type: string;
	params: ParamValues;
	enabled: boolean;
}

export interface ClipTransition {
	id: string;
	type: string;
	duration: MediaTime;
	params: ParamValues;
	enabled: boolean;
}

export type EffectUniformValue = number | number[] | string;

export interface EffectPass {
	shader: string;
	shaderSource?: string;
	uniforms: Record<string, EffectUniformValue>;
}

export interface EffectPassTemplate {
	shader: string;
	shaderSource?: string;
	uniforms(params: {
		effectParams: ParamValues;
		width: number;
		height: number;
		time?: number;
		progress?: number;
	}): Record<string, EffectUniformValue>;
}

export interface EffectRendererConfig {
	passes: EffectPassTemplate[];
	buildPasses?: (params: {
		effectParams: ParamValues;
		width: number;
		height: number;
		time?: number;
		progress?: number;
	}) => EffectPass[];
}

export interface EffectTransformOffset {
	scaleX: number;
	scaleY: number;
	positionX: number;
	positionY: number;
	rotate: number;
	opacity: number;
}

export type EffectTransformEvaluator = (params: {
	effectParams: ParamValues;
	progress: number;
	elapsedSeconds: number;
	durationSeconds: number;
	width: number;
	height: number;
}) => Partial<EffectTransformOffset>;

export interface EffectDefinition {
	type: string;
	name: string;
	category?: EffectCategory;
	keywords: string[];
	params: ParamDefinition[];
	renderer: EffectRendererConfig;
	transform?: EffectTransformEvaluator;
	isTransition?: boolean;
	ffmpegTemplate?: (
		params: ParamValues,
		startSeconds: number,
		endSeconds: number,
	) => string | null;
	licence?: EffectLicence;
}
