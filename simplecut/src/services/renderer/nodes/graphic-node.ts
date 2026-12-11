import { createCanvasSurface } from "../canvas-utils";
import {
	DEFAULT_GRAPHIC_SOURCE_SIZE,
	getGraphicDefinition,
	registerDefaultGraphics,
} from "@/graphics";
import type { ParamValues } from "@/params";
import type { StudioMotion } from "@/studio-layers/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { loadImageSource } from "./image-node";
import {
	VisualNode,
	type ResolvedVisualNodeState,
	type VisualNodeParams,
} from "./visual-node";

export interface GraphicNodeParams extends VisualNodeParams {
	definitionId: string;
	params: ParamValues;
	studioMotion?: StudioMotion;
}

export interface ResolvedGraphicNodeState extends ResolvedVisualNodeState {
	resolvedParams: ParamValues;
}

export class GraphicNode extends VisualNode<
	GraphicNodeParams,
	ResolvedGraphicNodeState
> {
	private cachedKey: string | null = null;
	private cachedSource: OffscreenCanvas | null = null;

	constructor(params: GraphicNodeParams) {
		super(params);
		registerDefaultGraphics();
	}

	getSourceSize() {
		const motion = this.params.studioMotion;
		return motion
			? { width: motion.atlas?.width ?? 512, height: motion.atlas?.height ?? 288 }
			: { width: DEFAULT_GRAPHIC_SOURCE_SIZE, height: DEFAULT_GRAPHIC_SOURCE_SIZE };
	}

	async getSource({
		resolvedParams,
		localTime,
	}: {
		resolvedParams: ParamValues;
		localTime: number;
	}): Promise<OffscreenCanvas | null> {
		if (this.params.studioMotion) {
			const atlas = this.params.studioMotion.atlas;
			if (!atlas) return null;
			const sourceTicks = localTime + (this.params.trimStart ?? 0);
			const frame = Math.max(0, Math.min(atlas.frames - 1, Math.floor(sourceTicks * atlas.fps / TICKS_PER_SECOND)));
			const cacheKey = atlas.url + "#" + frame;
			if (this.cachedKey === cacheKey && this.cachedSource) return this.cachedSource;
			const { source } = await loadImageSource({ url: atlas.url });
			const { canvas, context } = createCanvasSurface({ width: atlas.width, height: atlas.height });
			context.drawImage(source,
				(frame % atlas.columns) * atlas.width, Math.floor(frame / atlas.columns) * atlas.height,
				atlas.width, atlas.height, 0, 0, atlas.width, atlas.height);
			this.cachedKey = cacheKey;
			this.cachedSource = canvas;
			return canvas;
		}
		const definition = getGraphicDefinition({
			definitionId: this.params.definitionId,
		});
		const cacheKey = JSON.stringify({
			definitionId: this.params.definitionId,
			params: resolvedParams,
		});
		if (this.cachedSource && this.cachedKey === cacheKey) {
			return this.cachedSource;
		}

		const { canvas, context } = createCanvasSurface({
			width: DEFAULT_GRAPHIC_SOURCE_SIZE,
			height: DEFAULT_GRAPHIC_SOURCE_SIZE,
		});

		definition.render({
			ctx: context,
			params: resolvedParams,
			width: DEFAULT_GRAPHIC_SOURCE_SIZE,
			height: DEFAULT_GRAPHIC_SOURCE_SIZE,
		});

		this.cachedKey = cacheKey;
		this.cachedSource = canvas;
		return canvas;
	}
}
