import type { EffectDefinition } from "@/effects/types";
import {
	COLOR_ADJUST_FRAGMENT_SHADER,
	FILM_GRAIN_FRAGMENT_SHADER,
	FIRST_PARTY_MIT_LICENCE,
	FLASH_FRAGMENT_SHADER,
	MONOCHROME_FRAGMENT_SHADER,
	NEON_GLOW_FRAGMENT_SHADER,
	SCANLINES_FRAGMENT_SHADER,
	SHARPEN_FRAGMENT_SHADER,
	VIGNETTE_FRAGMENT_SHADER,
} from "@/effects/lib/shaders";

export const vignetteEffectDefinition: EffectDefinition = {
	type: "vignette",
	name: "Vignette",
	category: "filter",
	keywords: ["vignette", "dark edges", "cinema", "border"],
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
			key: "softness",
			label: "Softness",
			type: "number",
			default: 0.5,
			min: 0.05,
			max: 1,
			step: 0.05,
		},
	],
	ffmpegTemplate: (params, start, end) => {
		const angle = (0.35 + Number(params.intensity ?? 0.55) * 0.45).toFixed(2);
		return `vignette=angle=${angle}:enable='between(t,${start},${end})'`;
	},
	renderer: {
		passes: [
			{
				shader: "vignette",
				shaderSource: VIGNETTE_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 0.55),
					u_softness: Number(effectParams.softness ?? 0.5),
				}),
			},
		],
	},
};

export const colorAdjustEffectDefinition: EffectDefinition = {
	type: "color-adjust",
	name: "Colour Adjust",
	category: "colour",
	keywords: ["color", "colour", "brightness", "contrast", "saturation", "grade", "warm"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "brightness",
			label: "Brightness",
			type: "number",
			default: 0,
			min: -1,
			max: 1,
			step: 0.05,
		},
		{
			key: "contrast",
			label: "Contrast",
			type: "number",
			default: 1.15,
			min: 0.2,
			max: 2.5,
			step: 0.05,
		},
		{
			key: "saturation",
			label: "Saturation",
			type: "number",
			default: 1.2,
			min: 0,
			max: 2.5,
			step: 0.05,
		},
		{
			key: "temperature",
			label: "Warmth",
			type: "number",
			default: 0,
			min: -1,
			max: 1,
			step: 0.05,
		},
	],
	ffmpegTemplate: (params, start, end) => {
		const brightness = (Number(params.brightness ?? 0) * 0.5).toFixed(2);
		const contrast = Number(params.contrast ?? 1.15).toFixed(2);
		const saturation = Number(params.saturation ?? 1.2).toFixed(2);
		return `eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}:enable='between(t,${start},${end})'`;
	},
	renderer: {
		passes: [
			{
				shader: "color-adjust",
				shaderSource: COLOR_ADJUST_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_brightness: Number(effectParams.brightness ?? 0),
					u_contrast: Number(effectParams.contrast ?? 1.15),
					u_saturation: Number(effectParams.saturation ?? 1.2),
					u_temperature: Number(effectParams.temperature ?? 0),
				}),
			},
		],
	},
};

export const blackAndWhiteEffectDefinition: EffectDefinition = {
	type: "black-and-white",
	name: "Black & White",
	category: "colour",
	keywords: ["black and white", "bw", "monochrome", "grayscale", "noir"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Mix",
			type: "number",
			default: 1,
			min: 0,
			max: 1,
			step: 0.05,
		},
		{
			key: "contrast",
			label: "Contrast",
			type: "number",
			default: 1.15,
			min: 0.5,
			max: 2,
			step: 0.05,
		},
	],
	ffmpegTemplate: (params, start, end) => {
		const sat = Math.max(0, 1 - Number(params.intensity ?? 1)).toFixed(2);
		return `hue=s=${sat}:enable='between(t,${start},${end})'`;
	},
	renderer: {
		passes: [
			{
				shader: "black-and-white",
				shaderSource: MONOCHROME_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 1),
					u_contrast: Number(effectParams.contrast ?? 1.15),
				}),
			},
		],
	},
};

export const sharpenEffectDefinition: EffectDefinition = {
	type: "sharpen",
	name: "Sharpen",
	category: "filter",
	keywords: ["sharpen", "crisp", "clarity", "detail"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "amount",
			label: "Amount",
			type: "number",
			default: 0.45,
			min: 0,
			max: 1.5,
			step: 0.05,
		},
	],
	ffmpegTemplate: (params, start, end) => {
		const luma = (Number(params.amount ?? 0.45) * 1.5).toFixed(2);
		return `unsharp=5:5:${luma}:enable='between(t,${start},${end})'`;
	},
	renderer: {
		passes: [
			{
				shader: "sharpen",
				shaderSource: SHARPEN_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_amount: Number(effectParams.amount ?? 0.45),
				}),
			},
		],
	},
};

export const filmGrainEffectDefinition: EffectDefinition = {
	type: "film-grain",
	name: "Film Grain",
	category: "filter",
	keywords: ["grain", "film", "noise", "analog", "vintage"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Grain",
			type: "number",
			default: 0.4,
			min: 0,
			max: 1,
			step: 0.05,
		},
		{
			key: "size",
			label: "Pixel Size",
			type: "number",
			default: 1.5,
			min: 1,
			max: 6,
			step: 0.5,
		},
	],
	ffmpegTemplate: (params, start, end) => {
		const strength = Math.round(Number(params.intensity ?? 0.4) * 30);
		return `noise=alls=${strength}:allf=t+u:enable='between(t,${start},${end})'`;
	},
	renderer: {
		passes: [
			{
				shader: "film-grain",
				shaderSource: FILM_GRAIN_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 0.4),
					u_size: Number(effectParams.size ?? 1.5),
				}),
			},
		],
	},
};

export const flashEffectDefinition: EffectDefinition = {
	type: "flash",
	name: "Flash",
	category: "overlay",
	keywords: ["flash", "strobe", "pulse", "white", "impact"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Intensity",
			type: "number",
			default: 0.65,
			min: 0,
			max: 1,
			step: 0.05,
		},
		{
			key: "speed",
			label: "Speed (Hz)",
			type: "number",
			default: 2,
			min: 0.5,
			max: 10,
			step: 0.5,
		},
		{
			key: "color",
			label: "Flash Color",
			type: "color",
			default: "#ffffff",
		},
	],
	renderer: {
		passes: [
			{
				shader: "flash",
				shaderSource: FLASH_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 0.65),
					u_speed: Number(effectParams.speed ?? 2),
					u_color: String(effectParams.color ?? "#ffffff"),
				}),
			},
		],
	},
};

export const scanlinesEffectDefinition: EffectDefinition = {
	type: "scanlines",
	name: "CRT Scanlines",
	category: "overlay",
	keywords: ["scanlines", "crt", "retro", "tv", "vhs"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Intensity",
			type: "number",
			default: 0.6,
			min: 0,
			max: 1,
			step: 0.05,
		},
		{
			key: "density",
			label: "Line Spacing",
			type: "number",
			default: 4,
			min: 2,
			max: 16,
			step: 1,
		},
	],
	renderer: {
		passes: [
			{
				shader: "scanlines",
				shaderSource: SCANLINES_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 0.6),
					u_density: Number(effectParams.density ?? 4),
				}),
			},
		],
	},
};

export const neonGlowEffectDefinition: EffectDefinition = {
	type: "neon-glow",
	name: "Neon Glow",
	category: "text",
	keywords: ["glow", "neon", "bloom", "highlight"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Glow",
			type: "number",
			default: 0.7,
			min: 0,
			max: 1.5,
			step: 0.05,
		},
		{
			key: "radius",
			label: "Spread",
			type: "number",
			default: 16,
			min: 4,
			max: 48,
			step: 2,
		},
	],
	renderer: {
		passes: [
			{
				shader: "neon-glow",
				shaderSource: NEON_GLOW_FRAGMENT_SHADER,
				uniforms: ({ effectParams }) => ({
					u_intensity: Number(effectParams.intensity ?? 0.7),
					u_radius: Number(effectParams.radius ?? 16),
				}),
			},
		],
	},
};
