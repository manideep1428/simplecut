import { createCanvasSurface } from "./canvas-utils";
import {
	effectsRegistry,
	registerDefaultEffects,
	resolveEffectPasses,
} from "@/effects";
import { buildDefaultParamValues } from "@/params/registry";
import type { ParamValues } from "@/params";
import { BLUR_PREVIEW_FRAGMENT_SHADER } from "@/effects/lib/shaders";
import { webGlShaderPipeline } from "./webgl-shader-pipeline";

const PREVIEW_SIZE = 160;
const PREVIEW_IMAGE_PATH = "/effects/preview.jpg";

class EffectPreviewService {
	private testSourceCanvas: OffscreenCanvas | null = null;
	private previewImageElement: HTMLImageElement | null = null;
	private onReadyCallbacks = new Set<() => void>();

	readonly PREVIEW_SIZE = PREVIEW_SIZE;

	constructor() {
		this.loadPreviewImage();
	}

	onPreviewImageReady({ callback }: { callback: () => void }): () => void {
		this.onReadyCallbacks.add(callback);
		return () => this.onReadyCallbacks.delete(callback);
	}

	renderPreview({
		effectType,
		params,
		targetCanvas,
		uniformDimensions,
	}: {
		effectType: string;
		params: ParamValues;
		targetCanvas: HTMLCanvasElement;
		uniformDimensions?: { width: number; height: number };
	}): void {
		const size = PREVIEW_SIZE;
		const targetCtx = targetCanvas.getContext(
			"2d",
		) as CanvasRenderingContext2D | null;
		if (!targetCtx) {
			return;
		}

		targetCanvas.width = size;
		targetCanvas.height = size;

		const source = this.getTestSource({ width: size, height: size });
		if (!source) {
			targetCtx.clearRect(0, 0, size, size);
			return;
		}

		try {
			registerDefaultEffects();
			const definition = effectsRegistry.get(effectType);
			const resolvedParams =
				Object.keys(params).length > 0
					? params
					: buildDefaultParamValues(definition.params);

			const passes = resolveEffectPasses({
				definition,
				effectParams: resolvedParams,
				width: uniformDimensions?.width ?? size,
				height: uniformDimensions?.height ?? size,
				time: 0.35,
				progress: 0.45,
			});

			if (definition.isTransition && passes[0]) {
				const target = this.getTransitionSecondSource({
					width: size,
					height: size,
				});
				const blended = webGlShaderPipeline.applyTransition({
					fromSource: source,
					toSource: target,
					width: size,
					height: size,
					pass: passes[0],
				});
				if (blended) {
					targetCtx.drawImage(blended, 0, 0, size, size);
					return;
				}
			}

			const previewPasses = passes.map((p) =>
				p.shader === "gaussian-blur" && !p.shaderSource
					? { ...p, shaderSource: BLUR_PREVIEW_FRAGMENT_SHADER }
					: p,
			);
			const result =
				webGlShaderPipeline.applyPasses({
					source,
					width: size,
					height: size,
					passes: previewPasses,
				}) ?? source;

			targetCtx.drawImage(result, 0, 0, size, size);
		} catch (error) {
			console.warn("Failed to render effect preview", { effectType, error });
			targetCtx.clearRect(0, 0, size, size);
			targetCtx.drawImage(source, 0, 0, size, size);
		}
	}

	private loadPreviewImage(): void {
		if (typeof window === "undefined") return;
		const image = new Image();
		image.onload = () => {
			this.testSourceCanvas = null;
			for (const callback of this.onReadyCallbacks) {
				callback();
			}
		};
		image.src = PREVIEW_IMAGE_PATH;
		this.previewImageElement = image;
	}

	private getTransitionSecondSource({
		width,
		height,
	}: {
		width: number;
		height: number;
	}): OffscreenCanvas {
		const { canvas, context } = createCanvasSurface({ width, height });
		const grad = context.createLinearGradient(0, 0, width, height);
		grad.addColorStop(0, "#10b981");
		grad.addColorStop(1, "#0f172a");
		context.fillStyle = grad;
		context.fillRect(0, 0, width, height);
		context.fillStyle = "rgba(255,255,255,0.85)";
		context.beginPath();
		context.arc(width * 0.5, height * 0.5, width * 0.2, 0, Math.PI * 2);
		context.fill();
		return canvas;
	}

	private createTestSource({
		width,
		height,
	}: {
		width: number;
		height: number;
	}): OffscreenCanvas | null {
		const isImageReady =
			this.previewImageElement?.complete &&
			(this.previewImageElement.naturalWidth ?? 0) > 0;
		if (!isImageReady || !this.previewImageElement) {
			return null;
		}

		const { canvas, context } = createCanvasSurface({ width, height });
		context.drawImage(this.previewImageElement, 0, 0, width, height);
		return canvas;
	}

	private getTestSource({
		width,
		height,
	}: {
		width: number;
		height: number;
	}): OffscreenCanvas | null {
		if (
			!this.testSourceCanvas ||
			this.testSourceCanvas.width !== width ||
			this.testSourceCanvas.height !== height
		) {
			this.testSourceCanvas = this.createTestSource({ width, height });
		}
		return this.testSourceCanvas;
	}
}

export const effectPreviewService = new EffectPreviewService();
