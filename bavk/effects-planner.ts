import { spawn, type ChildProcess } from "node:child_process";
import { extname } from "node:path";
import { quoteSandboxArg, runMediaTaskInE2B } from "./plugins/e2b-sandbox";
import { isWorkersRuntime } from "./runtime-io";

export interface EffectParamSpec {
	key: string;
	type: "number" | "color" | "boolean" | "select";
	min?: number;
	max?: number;
	default: number | string | boolean;
	label: string;
}

export interface ServerEffectSpec {
	id: string;
	name: string;
	category:
		| "transform"
		| "filter"
		| "glitch"
		| "blur"
		| "colour"
		| "transition"
		| "overlay"
		| "text";
	keywords: string[];
	exportMode: "ffmpeg" | "shader";
	licence: { name: string; spdx: string; sourceUrl: string };
	params: Record<string, EffectParamSpec>;
	ffmpeg?: (params: Record<string, number | string | boolean>, start: number, end: number) => string | null;
}

const MIT_LICENCE = {
	name: "Simple Cut Built-in GLSL / Filter Assets",
	spdx: "MIT",
	sourceUrl: "internal://simplecut/src/effects/lib/shaders.ts",
};

export const SERVER_EFFECT_SPECS: Record<string, ServerEffectSpec> = {
	"zoom-punch": {
		id: "zoom-punch",
		name: "Zoom Punch",
		category: "transform",
		keywords: ["zoom", "punch", "pop", "beat", "scale"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0.05, max: 1.5, default: 0.35, label: "Punch Scale" },
			punchDuration: { key: "punchDuration", type: "number", min: 0.12, max: 2, default: 0.45, label: "Duration (s)" },
		},
		ffmpeg: (p, start, end) => {
			const boost = (1 + Number(p.intensity ?? 0.35)).toFixed(2);
			return `scale=w='iw*if(between(t,${start},${end}),${boost},1)':h='ih*if(between(t,${start},${end}),${boost},1)':eval=frame,crop=iw/${boost}:ih/${boost}`;
		},
	},
	shake: {
		id: "shake",
		name: "Camera Shake",
		category: "transform",
		keywords: ["shake", "quake", "handheld", "jolt"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0.05, max: 1.5, default: 0.4, label: "Intensity" },
			frequency: { key: "frequency", type: "number", min: 4, max: 45, default: 18, label: "Speed" },
		},
		ffmpeg: (p, start, end) => {
			const px = Math.max(2, Math.round(14 * Number(p.intensity ?? 0.4)));
			const freq = Math.round(Number(p.frequency ?? 18));
			return `crop=w=iw-${px * 2}:h=ih-${px * 2}:x='${px}+${px}*sin(t*${freq})':y='${px}+${px}*cos(t*${freq + 4})':enable='between(t,${start},${end})'`;
		},
	},
	slide: {
		id: "slide",
		name: "Slide In",
		category: "transform",
		keywords: ["slide", "enter", "pan"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			slideDuration: { key: "slideDuration", type: "number", min: 0.1, max: 3, default: 0.5, label: "Slide Time (s)" },
			distance: { key: "distance", type: "number", min: 0.1, max: 1.2, default: 0.6, label: "Distance" },
		},
	},
	fade: {
		id: "fade",
		name: "Fade In / Out",
		category: "transform",
		keywords: ["fade", "opacity", "intro", "outro"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			fadeIn: { key: "fadeIn", type: "number", min: 0, max: 5, default: 0.4, label: "Fade In (s)" },
			fadeOut: { key: "fadeOut", type: "number", min: 0, max: 5, default: 0.4, label: "Fade Out (s)" },
		},
		ffmpeg: (p, start, end) => {
			const fi = Number(p.fadeIn ?? 0.4);
			const fo = Number(p.fadeOut ?? 0.4);
			const parts: string[] = [];
			if (fi > 0) parts.push(`fade=t=in:st=${start}:d=${fi}`);
			if (fo > 0) parts.push(`fade=t=out:st=${Math.max(start, end - fo)}:d=${fo}`);
			return parts.length ? parts.join(",") : null;
		},
	},
	spin: {
		id: "spin",
		name: "Spin",
		category: "transform",
		keywords: ["spin", "rotate", "turn"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			rotations: { key: "rotations", type: "number", min: 0.25, max: 5, default: 1, label: "Rotations" },
		},
	},
	bounce: {
		id: "bounce",
		name: "Bounce",
		category: "transform",
		keywords: ["bounce", "spring", "drop"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0.1, max: 1.5, default: 0.5, label: "Bounce Height" },
			bounceDuration: { key: "bounceDuration", type: "number", min: 0.15, max: 3, default: 0.6, label: "Duration (s)" },
		},
	},
	glitch: {
		id: "glitch",
		name: "Glitch",
		category: "glitch",
		keywords: ["glitch", "distort", "digital", "cyber"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1, default: 0.55, label: "Intensity" },
			speed: { key: "speed", type: "number", min: 0.2, max: 3, default: 1, label: "Speed" },
		},
	},
	"rgb-split": {
		id: "rgb-split",
		name: "RGB Split",
		category: "glitch",
		keywords: ["rgb", "split", "chroma"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1, default: 0.5, label: "Intensity" },
			angle: { key: "angle", type: "number", min: 0, max: 360, default: 0, label: "Angle" },
		},
		ffmpeg: (p, start, end) => {
			const px = Math.max(2, Math.round(Number(p.intensity ?? 0.5) * 14));
			return `rgbashift=rh=-${px}:bh=${px}:enable='between(t,${start},${end})'`;
		},
	},
	"chromatic-aberration": {
		id: "chromatic-aberration",
		name: "Chromatic Fringe",
		category: "glitch",
		keywords: ["chromatic", "aberration", "fringe"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1, default: 0.5, label: "Intensity" },
		},
	},
	blur: {
		id: "blur",
		name: "Blur",
		category: "blur",
		keywords: ["blur", "soft", "defocus", "gaussian"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 100, default: 15, label: "Intensity" },
		},
		ffmpeg: (p, start, end) => {
			const sigma = Math.max(0.1, Number(p.intensity ?? 15) / 5).toFixed(2);
			return `gblur=sigma=${sigma}:enable='between(t,${start},${end})'`;
		},
	},
	vignette: {
		id: "vignette",
		name: "Vignette",
		category: "filter",
		keywords: ["vignette", "dark edges", "cinema"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1, default: 0.55, label: "Intensity" },
			softness: { key: "softness", type: "number", min: 0.05, max: 1, default: 0.5, label: "Softness" },
		},
		ffmpeg: (p, start, end) => {
			const angle = (0.35 + Number(p.intensity ?? 0.55) * 0.45).toFixed(2);
			return `vignette=angle=${angle}:enable='between(t,${start},${end})'`;
		},
	},
	"color-adjust": {
		id: "color-adjust",
		name: "Colour Adjust",
		category: "colour",
		keywords: ["color", "colour", "brightness", "contrast", "saturation", "grade"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			brightness: { key: "brightness", type: "number", min: -1, max: 1, default: 0, label: "Brightness" },
			contrast: { key: "contrast", type: "number", min: 0.2, max: 2.5, default: 1.15, label: "Contrast" },
			saturation: { key: "saturation", type: "number", min: 0, max: 2.5, default: 1.2, label: "Saturation" },
			temperature: { key: "temperature", type: "number", min: -1, max: 1, default: 0, label: "Warmth" },
		},
		ffmpeg: (p, start, end) => {
			const br = (Number(p.brightness ?? 0) * 0.5).toFixed(2);
			const co = Number(p.contrast ?? 1.15).toFixed(2);
			const sa = Number(p.saturation ?? 1.2).toFixed(2);
			return `eq=brightness=${br}:contrast=${co}:saturation=${sa}:enable='between(t,${start},${end})'`;
		},
	},
	"black-and-white": {
		id: "black-and-white",
		name: "Black & White",
		category: "colour",
		keywords: ["black and white", "bw", "monochrome", "grayscale", "noir"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1, default: 1, label: "Mix" },
			contrast: { key: "contrast", type: "number", min: 0.5, max: 2, default: 1.15, label: "Contrast" },
		},
		ffmpeg: (p, start, end) => {
			const sat = Math.max(0, 1 - Number(p.intensity ?? 1)).toFixed(2);
			return `hue=s=${sat}:enable='between(t,${start},${end})'`;
		},
	},
	sharpen: {
		id: "sharpen",
		name: "Sharpen",
		category: "filter",
		keywords: ["sharpen", "crisp", "clarity"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			amount: { key: "amount", type: "number", min: 0, max: 1.5, default: 0.45, label: "Amount" },
		},
		ffmpeg: (p, start, end) => {
			const luma = (Number(p.amount ?? 0.45) * 1.5).toFixed(2);
			return `unsharp=5:5:${luma}:enable='between(t,${start},${end})'`;
		},
	},
	"film-grain": {
		id: "film-grain",
		name: "Film Grain",
		category: "filter",
		keywords: ["grain", "film", "noise", "vintage"],
		exportMode: "ffmpeg",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1, default: 0.4, label: "Grain" },
			size: { key: "size", type: "number", min: 1, max: 6, default: 1.5, label: "Pixel Size" },
		},
		ffmpeg: (p, start, end) => {
			const s = Math.round(Number(p.intensity ?? 0.4) * 30);
			return `noise=alls=${s}:allf=t+u:enable='between(t,${start},${end})'`;
		},
	},
	flash: {
		id: "flash",
		name: "Flash",
		category: "overlay",
		keywords: ["flash", "strobe", "pulse"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1, default: 0.65, label: "Intensity" },
			speed: { key: "speed", type: "number", min: 0.5, max: 10, default: 2, label: "Speed (Hz)" },
		},
	},
	scanlines: {
		id: "scanlines",
		name: "CRT Scanlines",
		category: "overlay",
		keywords: ["scanlines", "crt", "retro", "vhs"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1, default: 0.6, label: "Intensity" },
			density: { key: "density", type: "number", min: 2, max: 16, default: 4, label: "Line Spacing" },
		},
	},
	"neon-glow": {
		id: "neon-glow",
		name: "Neon Glow",
		category: "text",
		keywords: ["glow", "neon", "bloom"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			intensity: { key: "intensity", type: "number", min: 0, max: 1.5, default: 0.7, label: "Glow" },
			radius: { key: "radius", type: "number", min: 4, max: 48, default: 16, label: "Spread" },
		},
	},
	crossfade: {
		id: "crossfade",
		name: "Cross Dissolve",
		category: "transition",
		keywords: ["crossfade", "dissolve", "transition"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			duration: { key: "duration", type: "number", min: 0.15, max: 3, default: 0.6, label: "Duration (s)" },
		},
	},
	"wipe-left": {
		id: "wipe-left",
		name: "Wipe",
		category: "transition",
		keywords: ["wipe", "sweep", "transition"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			duration: { key: "duration", type: "number", min: 0.15, max: 3, default: 0.6, label: "Duration (s)" },
			softness: { key: "softness", type: "number", min: 0, max: 1, default: 0.25, label: "Edge Softness" },
		},
	},
	"slide-left": {
		id: "slide-left",
		name: "Slide Cut",
		category: "transition",
		keywords: ["slide", "push", "transition"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			duration: { key: "duration", type: "number", min: 0.15, max: 3, default: 0.5, label: "Duration (s)" },
		},
	},
	"zoom-transition": {
		id: "zoom-transition",
		name: "Zoom Cut",
		category: "transition",
		keywords: ["zoom", "cut", "transition"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			duration: { key: "duration", type: "number", min: 0.15, max: 3, default: 0.5, label: "Duration (s)" },
			intensity: { key: "intensity", type: "number", min: 0.2, max: 2, default: 0.85, label: "Zoom Strength" },
		},
	},
	"glitch-cut": {
		id: "glitch-cut",
		name: "Glitch Cut",
		category: "transition",
		keywords: ["glitch", "cut", "transition"],
		exportMode: "shader",
		licence: MIT_LICENCE,
		params: {
			duration: { key: "duration", type: "number", min: 0.15, max: 2, default: 0.45, label: "Duration (s)" },
			intensity: { key: "intensity", type: "number", min: 0.1, max: 1, default: 0.75, label: "Glitch Power" },
		},
	},
};

export interface TimelineEffectRecord {
	id?: string;
	effectId: string;
	start: number;
	end: number;
	params?: Record<string, number | string | boolean>;
	enabled?: boolean;
}

export interface PlannedEffectsResult {
	ffmpegFilters: string[];
	shaderPasses: Array<{
		effectId: string;
		params: Record<string, number | string | boolean>;
		start: number;
		end: number;
	}>;
}

function defaultsFor(spec: ServerEffectSpec): Record<string, number | string | boolean> {
	return Object.fromEntries(
		Object.entries(spec.params).map(([k, v]) => [k, v.default]),
	);
}

/**
 * Turn timeline effect records into an ordered FFmpeg filter chain and/or
 * headless shader passes. Skips disabled effects and fills param defaults.
 */
export function planEffects(timeline: {
	effects: TimelineEffectRecord[];
}): PlannedEffectsResult {
	const ffmpegFilters: string[] = [];
	const shaderPasses: PlannedEffectsResult["shaderPasses"] = [];

	const sorted = [...(timeline.effects ?? [])].sort((a, b) => a.start - b.start);
	for (const rec of sorted) {
		if (rec.enabled === false) continue;
		const def = SERVER_EFFECT_SPECS[rec.effectId];
		if (!def) continue;

		const p = { ...defaultsFor(def), ...(rec.params ?? {}) };
		const start = Math.max(0, Number(rec.start ?? 0));
		const end = Math.max(start + 0.05, Number(rec.end ?? start + 2));

		if (def.exportMode === "ffmpeg" && def.ffmpeg) {
			const filterStr = def.ffmpeg(p, start, end);
			if (filterStr) {
				ffmpegFilters.push(filterStr);
			}
		} else {
			shaderPasses.push({
				effectId: rec.effectId,
				params: p,
				start,
				end,
			});
		}
	}

	return { ffmpegFilters, shaderPasses };
}

export function runFfmpeg(
	inputPath: string,
	outputPath: string,
	filters: string[],
): ChildProcess {
	const args = ["-y", "-i", inputPath];
	if (filters.length > 0) {
		args.push("-vf", filters.join(","));
	}
	args.push("-c:v", "libx264", "-crf", "18", "-c:a", "copy", outputPath);
	return spawn("ffmpeg", args);
}

export async function renderFfmpegWithFallback(
	inputPath: string,
	outputPath: string,
	filters: string[],
): Promise<number> {
	if (isWorkersRuntime() || process.env.MEDIA_EDIT_MODE === "e2b") {
		const ext = extname(inputPath) || ".mp4";
		const remoteInput = `/workspace/in/effect_input${ext}`;
		const remoteOutput = `/workspace/out/effect_output.mp4`;
		const vfPart = filters.length > 0 ? `-vf ${quoteSandboxArg(filters.join(","))} ` : "";
		const res = await runMediaTaskInE2B({
			inputs: [{ localPath: inputPath, remotePath: remoteInput }],
			requiresFfmpeg: true,
			commands: [
				`ffmpeg -nostdin -v error -y -i ${remoteInput} ${vfPart}-c:v libx264 -crf 18 -c:a copy ${remoteOutput}`,
			],
			outputRemotePath: remoteOutput,
			outputLocalPath: outputPath,
		});
		return res.success ? 0 : 1;
	}

	return new Promise<number>((resolve, reject) => {
		const proc = runFfmpeg(inputPath, outputPath, filters);
		proc.on("error", reject);
		proc.on("close", (code) => resolve(code ?? 1));
	});
}
