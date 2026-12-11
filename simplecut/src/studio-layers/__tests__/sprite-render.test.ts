import { expect, test } from "bun:test";
import { createCanvas, Image } from "@napi-rs/canvas";
import { GraphicNode } from "@/services/renderer/nodes/graphic-node";
import { buildFrameDescriptor } from "@/services/renderer/compositor/frame-descriptor";
import { resolveRenderTree } from "@/services/renderer/resolve";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { TICKS_PER_SECOND } from "@/wasm";
import { STUDIO_MOTION_DEFINITION } from "../types";

test("Studio animation draws transparent frames at source time after trimming", async () => {
	const source = createCanvas(4, 2);
	const context = source.getContext("2d");
	context.fillStyle = "#ff0000";
	context.fillRect(0, 0, 1, 1);
	context.fillStyle = "#0000ff";
	context.fillRect(2, 0, 1, 1);
	const oldCanvas = globalThis.OffscreenCanvas;
	const oldImage = globalThis.Image;
	globalThis.Image = Image as unknown as typeof globalThis.Image;
	globalThis.OffscreenCanvas = function (width: number, height: number) {
		return createCanvas(width, height);
	} as unknown as typeof globalThis.OffscreenCanvas;
	try {
		const node = new GraphicNode({
			definitionId: STUDIO_MOTION_DEFINITION,
			params: {},
			duration: TICKS_PER_SECOND,
			timeOffset: 0,
			trimStart: TICKS_PER_SECOND,
			trimEnd: 0,
			opacity: 1,
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
			studioMotion: {
				status: "ready",
				projectId: "project",
				layerId: "layer",
				attempt: "attempt",
				recipe: { template: "paris", part: "scene", duration: 2, color: "#ffffff", speed: 1 },
				atlas: { url: source.toDataURL("image/png"), width: 2, height: 2, fps: 1, columns: 2, frames: 2 },
			},
		});
		const renderer = { width: 8, height: 8 } as CanvasRenderer;
		await resolveRenderTree({ node, renderer, time: 0 });
		const descriptor = await buildFrameDescriptor({ node, renderer });
		expect(descriptor.frame.items).toHaveLength(1);
		const texture = descriptor.textures[0];
		expect(texture?.kind).toBe("external");
		if (texture?.kind !== "external") throw new Error("Expected an animation source.");
		const rendered = (texture.source as OffscreenCanvas).getContext("2d");
		expect(Array.from(rendered!.getImageData(0, 0, 2, 1).data)).toEqual([0, 0, 255, 255, 0, 0, 0, 0]);
		expect(node.getSourceSize()).toEqual({ width: 2, height: 2 });
	} finally {
		globalThis.OffscreenCanvas = oldCanvas;
		globalThis.Image = oldImage;
	}
});
