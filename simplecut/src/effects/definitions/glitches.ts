import type { EffectDefinition } from "@/effects/types";
import {
	CHROMATIC_ABERRATION_FRAGMENT_SHADER,
	FIRST_PARTY_MIT_LICENCE,
	GLITCH_FRAGMENT_SHADER,
	RGB_SPLIT_FRAGMENT_SHADER,
} from "@/effects/lib/shaders";

export const glitchEffectDefinition: EffectDefinition = {
	type: "glitch",
	name: "Glitch",
	category: "glitch",
	keywords: ["glitch", "distort", "digital", "error", "cyber"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Intensity",
			type: "number",
			default: 0.55,
			min: 0,
			max: 1,
			step: 0.05,
		},
		{
			key: "speed",
			label: "Speed",
			type: "number",
			default: 1,
			min: 0.2,
			max: 3,
			step: 0.1,
		},
	],
	renderer: {
		passes: [
			{
				shader: "glitch",
				shaderSource: GLITCH_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 0.55),
					u_speed: Number(effectParams.speed ?? 1),
				}),
			},
		],
	},
};

export const rgbSplitEffectDefinition: EffectDefinition = {
	type: "rgb-split",
	name: "RGB Split",
	category: "glitch",
	keywords: ["rgb", "split", "chroma", "shift", "prism"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Intensity",
			type: "number",
			default: 0.5,
			min: 0,
			max: 1,
			step: 0.05,
		},
		{
			key: "angle",
			label: "Angle",
			type: "number",
			default: 0,
			min: 0,
			max: 360,
			step: 15,
		},
	],
	ffmpegTemplate: (params, start, end) => {
		const px = Math.max(2, Math.round(Number(params.intensity ?? 0.5) * 14));
		return `rgbashift=rh=-${px}:bh=${px}:enable='between(t,${start},${end})'`;
	},
	renderer: {
		passes: [
			{
				shader: "rgb-split",
				shaderSource: RGB_SPLIT_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 0.5),
					u_angle: Number(effectParams.angle ?? 0),
				}),
			},
		],
	},
};

export const chromaticAberrationEffectDefinition: EffectDefinition = {
	type: "chromatic-aberration",
	name: "Chromatic Fringe",
	category: "glitch",
	keywords: ["chromatic", "aberration", "lens", "fringe", "rgb"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Intensity",
			type: "number",
			default: 0.5,
			min: 0,
			max: 1,
			step: 0.05,
		},
	],
	renderer: {
		passes: [
			{
				shader: "chromatic-aberration",
				shaderSource: CHROMATIC_ABERRATION_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 0.5),
				}),
			},
		],
	},
};
