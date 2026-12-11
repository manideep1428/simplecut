import type { EffectDefinition, EffectPassTemplate, EffectTransformEvaluator } from "@/effects/types";
import {
	FIRST_PARTY_MIT_LICENCE,
	UV_TRANSFORM_FRAGMENT_SHADER,
} from "@/effects/lib/shaders";
import {
	evaluateBounce,
	evaluateFade,
	evaluateShake,
	evaluateSlide,
	evaluateSpin,
	evaluateZoomPunch,
} from "@/effects/lib/transforms";

function buildUvTransformPass(
	evaluator: EffectTransformEvaluator,
	previewSampleOffset = 0.25,
): EffectPassTemplate {
	return {
		shader: "uv-transform",
		shaderSource: UV_TRANSFORM_FRAGMENT_SHADER,
		uniforms: ({ effectParams, width, height, time, progress }) => {
			// When used inside the Assets thumbnail preview (time === undefined), sample mid-motion.
			const durationSeconds = 1.5;
			const elapsedSeconds =
				typeof time === "number" ? time : previewSampleOffset;
			const normalizedProgress =
				typeof progress === "number" ? progress : previewSampleOffset;
			const delta = evaluator({
				effectParams,
				progress: normalizedProgress,
				elapsedSeconds,
				durationSeconds,
				width,
				height,
			});
			return {
				u_scale: [delta.scaleX ?? 1, delta.scaleY ?? 1],
				u_offset: [delta.positionX ?? 0, delta.positionY ?? 0],
				u_rotate: delta.rotate ?? 0,
				u_opacity: delta.opacity ?? 1,
			};
		},
	};
}

export const zoomPunchEffectDefinition: EffectDefinition = {
	type: "zoom-punch",
	name: "Zoom Punch",
	category: "transform",
	keywords: ["zoom", "punch", "pop", "beat", "scale"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Punch Scale",
			type: "number",
			default: 0.35,
			min: 0.05,
			max: 1.5,
			step: 0.05,
		},
		{
			key: "punchDuration",
			label: "Duration (s)",
			type: "number",
			default: 0.45,
			min: 0.12,
			max: 2,
			step: 0.05,
		},
		{
			key: "easing",
			label: "Easing",
			type: "select",
			default: "easeOutCubic",
			options: [
				{ value: "easeOutCubic", label: "Ease Out" },
				{ value: "easeInOutSine", label: "Smooth Sine" },
				{ value: "easeOutBounce", label: "Bounce" },
				{ value: "linear", label: "Linear" },
			],
		},
	],
	transform: evaluateZoomPunch,
	ffmpegTemplate: (params, start, end) => {
		const boost = 1 + Number(params.intensity ?? 0.35);
		return `scale=w='iw*if(between(t,${start},${end}),${boost.toFixed(2)},1)':h='ih*if(between(t,${start},${end}),${boost.toFixed(2)},1)':eval=frame,crop=iw/${boost.toFixed(2)}:ih/${boost.toFixed(2)}`;
	},
	renderer: { passes: [buildUvTransformPass(evaluateZoomPunch, 0.12)] },
};

export const shakeEffectDefinition: EffectDefinition = {
	type: "shake",
	name: "Camera Shake",
	category: "transform",
	keywords: ["shake", "quake", "handheld", "jolt", "vibrate"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Intensity",
			type: "number",
			default: 0.4,
			min: 0.05,
			max: 1.5,
			step: 0.05,
		},
		{
			key: "frequency",
			label: "Speed",
			type: "number",
			default: 18,
			min: 4,
			max: 45,
			step: 1,
		},
	],
	transform: evaluateShake,
	ffmpegTemplate: (params, start, end) => {
		const px = Math.round(14 * Number(params.intensity ?? 0.4));
		return `crop=w=iw-${px * 2}:h=ih-${px * 2}:x='${px}+${px}*sin(t*18)':y='${px}+${px}*cos(t*22)':enable='between(t,${start},${end})'`;
	},
	renderer: { passes: [buildUvTransformPass(evaluateShake, 0.25)] },
};

export const slideEffectDefinition: EffectDefinition = {
	type: "slide",
	name: "Slide In",
	category: "transform",
	keywords: ["slide", "enter", "pan", "wipe"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "direction",
			label: "Direction",
			type: "select",
			default: "left",
			options: [
				{ value: "left", label: "From Right" },
				{ value: "right", label: "From Left" },
				{ value: "up", label: "From Bottom" },
				{ value: "down", label: "From Top" },
			],
		},
		{
			key: "slideDuration",
			label: "Slide Time (s)",
			type: "number",
			default: 0.5,
			min: 0.1,
			max: 3,
			step: 0.05,
		},
		{
			key: "distance",
			label: "Distance",
			type: "number",
			default: 0.6,
			min: 0.1,
			max: 1.2,
			step: 0.05,
		},
	],
	transform: evaluateSlide,
	renderer: { passes: [buildUvTransformPass(evaluateSlide, 0.18)] },
};

export const fadeEffectDefinition: EffectDefinition = {
	type: "fade",
	name: "Fade In / Out",
	category: "transform",
	keywords: ["fade", "dissolve", "opacity", "intro", "outro"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "fadeIn",
			label: "Fade In (s)",
			type: "number",
			default: 0.4,
			min: 0,
			max: 5,
			step: 0.1,
		},
		{
			key: "fadeOut",
			label: "Fade Out (s)",
			type: "number",
			default: 0.4,
			min: 0,
			max: 5,
			step: 0.1,
		},
	],
	transform: evaluateFade,
	ffmpegTemplate: (params, start, end) => {
		const fi = Number(params.fadeIn ?? 0.4);
		const fo = Number(params.fadeOut ?? 0.4);
		const parts: string[] = [];
		if (fi > 0) parts.push(`fade=t=in:st=${start}:d=${fi}`);
		if (fo > 0) parts.push(`fade=t=out:st=${Math.max(start, end - fo)}:d=${fo}`);
		return parts.length ? parts.join(",") : null;
	},
	renderer: { passes: [buildUvTransformPass(evaluateFade, 0.2)] },
};

export const spinEffectDefinition: EffectDefinition = {
	type: "spin",
	name: "Spin",
	category: "transform",
	keywords: ["spin", "rotate", "turn", "twirl"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "rotations",
			label: "Rotations",
			type: "number",
			default: 1,
			min: 0.25,
			max: 5,
			step: 0.25,
		},
		{
			key: "direction",
			label: "Direction",
			type: "select",
			default: "cw",
			options: [
				{ value: "cw", label: "Clockwise" },
				{ value: "ccw", label: "Counter-Clockwise" },
			],
		},
	],
	transform: evaluateSpin,
	renderer: { passes: [buildUvTransformPass(evaluateSpin, 0.15)] },
};

export const bounceEffectDefinition: EffectDefinition = {
	type: "bounce",
	name: "Bounce",
	category: "transform",
	keywords: ["bounce", "spring", "pop", "drop"],
	licence: FIRST_PARTY_MIT_LICENCE,
	params: [
		{
			key: "intensity",
			label: "Bounce Height",
			type: "number",
			default: 0.5,
			min: 0.1,
			max: 1.5,
			step: 0.05,
		},
		{
			key: "bounceDuration",
			label: "Duration (s)",
			type: "number",
			default: 0.6,
			min: 0.15,
			max: 3,
			step: 0.05,
		},
	],
	transform: evaluateBounce,
	renderer: { passes: [buildUvTransformPass(evaluateBounce, 0.18)] },
};
