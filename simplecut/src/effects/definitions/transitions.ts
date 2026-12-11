import type { EffectDefinition } from "@/effects/types";
import {
	CROSSFADE_TRANSITION_SHADER,
	FIRST_PARTY_MIT_LICENCE,
	GLITCH_CUT_TRANSITION_SHADER,
	SLIDE_LEFT_TRANSITION_SHADER,
	WIPE_LEFT_TRANSITION_SHADER,
	ZOOM_TRANSITION_SHADER,
} from "@/effects/lib/shaders";

export const crossfadeTransitionDefinition: EffectDefinition = {
	type: "crossfade",
	name: "Cross Dissolve",
	category: "transition",
	isTransition: true,
	keywords: ["crossfade", "dissolve", "transition", "mix"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "duration",
			label: "Duration (s)",
			type: "number",
			default: 0.6,
			min: 0.15,
			max: 3,
			step: 0.05,
		},
	],
	renderer: {
		passes: [
			{
				shader: "transition-crossfade",
				shaderSource: CROSSFADE_TRANSITION_SHADER,
				uniforms: ({ progress }) => ({
					u_progress: progress ?? 0.5,
				}),
			},
		],
	},
};

export const wipeLeftTransitionDefinition: EffectDefinition = {
	type: "wipe-left",
	name: "Wipe",
	category: "transition",
	isTransition: true,
	keywords: ["wipe", "sweep", "transition"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "duration",
			label: "Duration (s)",
			type: "number",
			default: 0.6,
			min: 0.15,
			max: 3,
			step: 0.05,
		},
		{
			key: "softness",
			label: "Edge Softness",
			type: "number",
			default: 0.25,
			min: 0,
			max: 1,
			step: 0.05,
		},
	],
	renderer: {
		passes: [
			{
				shader: "transition-wipe-left",
				shaderSource: WIPE_LEFT_TRANSITION_SHADER,
				uniforms: ({ effectParams, progress }) => ({
					u_progress: progress ?? 0.5,
					u_softness: Number(effectParams.softness ?? 0.25),
				}),
			},
		],
	},
};

export const slideLeftTransitionDefinition: EffectDefinition = {
	type: "slide-left",
	name: "Slide Cut",
	category: "transition",
	isTransition: true,
	keywords: ["slide", "push", "transition"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "duration",
			label: "Duration (s)",
			type: "number",
			default: 0.5,
			min: 0.15,
			max: 3,
			step: 0.05,
		},
	],
	renderer: {
		passes: [
			{
				shader: "transition-slide-left",
				shaderSource: SLIDE_LEFT_TRANSITION_SHADER,
				uniforms: ({ progress }) => ({
					u_progress: progress ?? 0.5,
				}),
			},
		],
	},
};

export const zoomTransitionDefinition: EffectDefinition = {
	type: "zoom-transition",
	name: "Zoom Cut",
	category: "transition",
	isTransition: true,
	keywords: ["zoom", "cut", "punch", "transition"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "duration",
			label: "Duration (s)",
			type: "number",
			default: 0.5,
			min: 0.15,
			max: 3,
			step: 0.05,
		},
		{
			key: "intensity",
			label: "Zoom Strength",
			type: "number",
			default: 0.85,
			min: 0.2,
			max: 2,
			step: 0.05,
		},
	],
	renderer: {
		passes: [
			{
				shader: "transition-zoom",
				shaderSource: ZOOM_TRANSITION_SHADER,
				uniforms: ({ effectParams, progress }) => ({
					u_progress: progress ?? 0.5,
					u_intensity: Number(effectParams.intensity ?? 0.85),
				}),
			},
		],
	},
};

export const glitchCutTransitionDefinition: EffectDefinition = {
	type: "glitch-cut",
	name: "Glitch Cut",
	category: "transition",
	isTransition: true,
	keywords: ["glitch", "cut", "flash", "transition"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "duration",
			label: "Duration (s)",
			type: "number",
			default: 0.45,
			min: 0.15,
			max: 2,
			step: 0.05,
		},
		{
			key: "intensity",
			label: "Glitch Power",
			type: "number",
			default: 0.75,
			min: 0.1,
			max: 1,
			step: 0.05,
		},
	],
	renderer: {
		passes: [
			{
				shader: "transition-glitch-cut",
				shaderSource: GLITCH_CUT_TRANSITION_SHADER,
				uniforms: ({ effectParams, progress }) => ({
					u_progress: progress ?? 0.5,
					u_intensity: Number(effectParams.intensity ?? 0.75),
				}),
			},
		],
	},
};
