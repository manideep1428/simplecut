import {
	applyEffectPasses,
	applyMaskFeather as applyMaskFeatherWasm,
	initializeGpu,
} from "opencut-wasm";
import type { EffectPass, EffectUniformValue } from "@/effects/types";
import { webGlShaderPipeline } from "./webgl-shader-pipeline";
import { createCanvasSurface } from "./canvas-utils";

let gpuAvailable = false;
let initPromise: Promise<void> | null = null;

export function initializeGpuRenderer(): Promise<void> {
	if (!initPromise) {
		initPromise = initializeGpu()
			.then(() => {
				gpuAvailable = true;
			})
			.catch((error: unknown) => {
				gpuAvailable = false;
				const message = error instanceof Error ? error.message : String(error);
				console.warn(`GPU renderer unavailable: ${message}`);
			});
	}
	return initPromise;
}

export function isGpuAvailable(): boolean {
	return gpuAvailable;
}

export const gpuRenderer = {
	applyEffect({
		source,
		width,
		height,
		passes,
	}: {
		source: OffscreenCanvas;
		width: number;
		height: number;
		passes: EffectPass[];
	}): OffscreenCanvas {
		if (passes.length === 0) {
			return source;
		}

		// Execute passes in timeline/stack order, delegating gaussian-blur to
		// opencut-wasm (when active) and custom GLSL passes to WebGL2.
		let current = source;
		let pendingGlsl: EffectPass[] = [];

		const flushGlsl = () => {
			if (pendingGlsl.length === 0) return;
			const processed = webGlShaderPipeline.applyPasses({
				source: current,
				width,
				height,
				passes: pendingGlsl,
			});
			pendingGlsl = [];
			if (processed) {
				const { canvas, context } = createCanvasSurface({ width, height });
				context.drawImage(processed, 0, 0, width, height);
				current = canvas;
			}
		};

		let pendingWasm: EffectPass[] = [];
		const flushWasm = () => {
			if (pendingWasm.length === 0) return;
			const batch = pendingWasm;
			pendingWasm = [];
			if (gpuAvailable) {
				current = applyEffectPasses({
					source: current,
					width,
					height,
					passes: serializeEffectPasses(batch),
				});
			}
		};

		for (const pass of passes) {
			if (pass.shaderSource) {
				flushWasm();
				pendingGlsl.push(pass);
			} else {
				flushGlsl();
				pendingWasm.push(pass);
			}
		}
		flushGlsl();
		flushWasm();

		return current;
	},

	applyMaskFeather({
		maskCanvas,
		width,
		height,
		feather,
	}: {
		maskCanvas: OffscreenCanvas;
		width: number;
		height: number;
		feather: number;
	}): OffscreenCanvas {
		if (!gpuAvailable) {
			return maskCanvas;
		}

		return applyMaskFeatherWasm({
			mask: maskCanvas,
			width,
			height,
			feather,
		});
	},
};

function serializeEffectPasses(passes: EffectPass[]) {
	return passes.map((pass) => ({
		shader: pass.shader,
		uniforms: Object.entries(pass.uniforms).map(([name, value]) => ({
			name,
			value: normalizeUniformValue(value),
		})),
	}));
}

function normalizeUniformValue(value: EffectUniformValue): number[] {
	if (typeof value === "number") return [value];
	if (typeof value === "string") return [0];
	return value;
}
