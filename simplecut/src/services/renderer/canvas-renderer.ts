import type { FrameRate } from "opencut-wasm";
import type { AnyBaseNode } from "./nodes/base-node";
import { createCanvasSurface } from "./canvas-utils";
import { buildFrameDescriptor } from "./compositor/frame-descriptor";
import { wasmCompositor } from "./compositor/wasm-compositor";
import type { FrameItemDescriptor, TextureUploadDescriptor } from "./compositor/types";
import { resolveRenderTree } from "./resolve";
import { webGlShaderPipeline } from "./webgl-shader-pipeline";
import {
	measureSpanAsync,
	measureSpanSync,
	onRenderPerfFrameComplete,
} from "@/diagnostics/render-perf";

export type CanvasRendererParams = {
	width: number;
	height: number;
	fps: FrameRate;
};

export class CanvasRenderer {
	canvas: OffscreenCanvas;
	context: OffscreenCanvasRenderingContext2D;
	width: number;
	height: number;
	fps: FrameRate;

	constructor({ width, height, fps }: CanvasRendererParams) {
		this.width = width;
		this.height = height;
		this.fps = fps;

		const surface = createCanvasSurface({ width, height });
		this.canvas = surface.canvas;
		this.context = surface.context;
	}

	getOutputCanvas(): HTMLCanvasElement {
		wasmCompositor.ensureInitialized({
			width: this.width,
			height: this.height,
		});
		return wasmCompositor.getCanvas();
	}

	setSize({ width, height }: { width: number; height: number }) {
		this.width = width;
		this.height = height;

		const surface = createCanvasSurface({ width, height });
		this.canvas = surface.canvas;
		this.context = surface.context;
	}

	async render({ node, time }: { node: AnyBaseNode; time: number }) {
		await measureSpanAsync({
			name: "resolve",
			fn: () => resolveRenderTree({ node, renderer: this, time }),
		});
		const { frame, textures } = await measureSpanAsync({
			name: "buildFrame",
			fn: () => buildFrameDescriptor({ node, renderer: this }),
		});
		wasmCompositor.ensureInitialized({
			width: this.width,
			height: this.height,
		});

		const hasCustomScenePasses = frame.items.some(
			(item) => item.type === "sceneEffect" && (item.customPasses?.length ?? 0) > 0,
		);

		if (!hasCustomScenePasses) {
			measureSpanSync({
				name: "syncTextures",
				fn: () => wasmCompositor.syncTextures(textures),
			});
			measureSpanSync({
				name: "renderFrame",
				fn: () => wasmCompositor.render(frame),
			});
			return;
		}

		// Execute custom GLSL sceneEffect stages in exact timeline layer order so
		// tracks above (such as Captions) composite cleanly on top.
		const extraTextures: TextureUploadDescriptor[] = [];
		let currentItems: FrameItemDescriptor[] = [];
		let stageIndex = 0;

		const flushStage = (customPasses: NonNullable<Extract<FrameItemDescriptor, { type: "sceneEffect" }>["customPasses"]>) => {
			wasmCompositor.syncTextures([...textures, ...extraTextures]);
			wasmCompositor.render({
				width: frame.width,
				height: frame.height,
				clear: frame.clear,
				items: currentItems,
			});

			const wgpuCanvas = wasmCompositor.getCanvas();
			const filtered = webGlShaderPipeline.applyPasses({
				source: wgpuCanvas,
				width: frame.width,
				height: frame.height,
				passes: customPasses,
			});
			const stageCanvas = createCanvasSurface({
				width: frame.width,
				height: frame.height,
			});
			stageCanvas.context.drawImage(
				filtered ?? wgpuCanvas,
				0,
				0,
				frame.width,
				frame.height,
			);

			const stageId = `scene:post:${stageIndex}`;
			stageIndex++;
			extraTextures.push({
				kind: "rendered",
				id: stageId,
				contentHash: `${stageId}:${time}:${JSON.stringify(customPasses.map((p) => p.uniforms))}`,
				width: frame.width,
				height: frame.height,
				draw: (ctx) => {
					ctx.drawImage(stageCanvas.canvas, 0, 0, frame.width, frame.height);
				},
			});
			currentItems = [
				{
					type: "layer",
					textureId: stageId,
					transform: {
						centerX: frame.width / 2,
						centerY: frame.height / 2,
						width: frame.width,
						height: frame.height,
						rotationDegrees: 0,
						flipX: false,
						flipY: false,
					},
					opacity: 1,
					blendMode: "normal",
					effectPassGroups: [],
					mask: null,
				},
			];
		};

		for (const item of frame.items) {
			if (item.type === "sceneEffect" && item.customPasses && item.customPasses.length > 0) {
				if (item.effectPassGroups.length > 0) {
					currentItems.push({ type: "sceneEffect", effectPassGroups: item.effectPassGroups });
				}
				flushStage(item.customPasses);
			} else if (item.type === "sceneEffect") {
				if (item.effectPassGroups.length > 0) {
					currentItems.push({ type: "sceneEffect", effectPassGroups: item.effectPassGroups });
				}
			} else {
				currentItems.push(item);
			}
		}

		wasmCompositor.syncTextures([...textures, ...extraTextures]);
		measureSpanSync({
			name: "renderFrame",
			fn: () =>
				wasmCompositor.render({
					width: frame.width,
					height: frame.height,
					clear: frame.clear,
					items: currentItems,
				}),
		});
	}

	async renderToCanvas({
		node,
		time,
		targetCanvas,
	}: {
		node: AnyBaseNode;
		time: number;
		targetCanvas: HTMLCanvasElement;
	}) {
		await this.render({ node, time });

		const ctx = targetCanvas.getContext("2d");
		if (!ctx) {
			throw new Error("Failed to get target canvas context");
		}

		measureSpanSync({
			name: "drawImage",
			fn: () =>
				ctx.drawImage(
					wasmCompositor.getCanvas(),
					0,
					0,
					targetCanvas.width,
					targetCanvas.height,
				),
		});
		onRenderPerfFrameComplete();
	}
}
