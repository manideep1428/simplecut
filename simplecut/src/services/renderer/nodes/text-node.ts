import { BaseNode } from "./base-node";
import type { TextElement } from "@/timeline";
import type { EffectPass } from "@/effects/types";
import type { BlendMode, Transform } from "@/rendering";
import { drawMeasuredTextLayout } from "@/text/primitives";
import type { MeasuredTextElement } from "@/text/measure-element";
import { renderCaptionToContext } from "@/captions/canvas-render";
import type {
	CaptionChunk,
	CaptionChunkOverride,
	CaptionStyle,
} from "@/captions/types";
import { clamp } from "@/utils/math";
import { mediaTimeToSeconds } from "@/wasm";

export interface CaptionNodePayload {
	chunk: CaptionChunk;
	style: CaptionStyle;
	override?: CaptionChunkOverride;
	canvasWidth: number;
}

export type TextNodeParams = TextElement & {
	transform: Transform;
	opacity: number;
	blendMode?: BlendMode;
	canvasCenter: { x: number; y: number };
	canvasHeight: number;
	textBaseline?: CanvasTextBaseline;
	captionData?: CaptionNodePayload;
};

export interface ResolvedTextNodeState {
	transform: Transform;
	opacity: number;
	textColor: string;
	backgroundColor: string;
	effectPasses: EffectPass[][];
	measuredText: MeasuredTextElement;
	currentTimeSeconds?: number;
}

export class TextNode extends BaseNode<TextNodeParams, ResolvedTextNodeState> {}

export function renderTextToContext({
	node,
	ctx,
}: {
	node: TextNode;
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}): void {
	const resolved = node.resolved;
	if (!resolved) {
		return;
	}

	if (node.params.captionData) {
		const { chunk, style, override, canvasWidth } = node.params.captionData;
		const pos = override?.position ?? style.position;
		const baseX = (clamp({ value: pos.x, min: 0.04, max: 0.96 }) - 0.5) * canvasWidth;
		const baseY =
			(clamp({ value: pos.y, min: 0.04, max: 0.96 }) - 0.5) *
			node.params.canvasHeight;

		renderCaptionToContext({
			ctx,
			chunk,
			style,
			override,
			canvasWidth,
			canvasHeight: node.params.canvasHeight,
			currentTime: resolved.currentTimeSeconds ?? chunk.startTime,
			chunkStartTime: mediaTimeToSeconds({ time: node.params.startTime }),
			opacity: resolved.opacity,
			transformOffset: {
				x: resolved.transform.position.x - baseX,
				y: resolved.transform.position.y - baseY,
				scaleX: resolved.transform.scaleX,
				scaleY: resolved.transform.scaleY,
				rotate: resolved.transform.rotate,
			},
		});
		return;
	}

	const x = resolved.transform.position.x + node.params.canvasCenter.x;
	const y = resolved.transform.position.y + node.params.canvasCenter.y;
	const baseline = node.params.textBaseline ?? "middle";

	ctx.save();
	ctx.translate(x, y);
	ctx.scale(resolved.transform.scaleX, resolved.transform.scaleY);
	if (resolved.transform.rotate) {
		ctx.rotate((resolved.transform.rotate * Math.PI) / 180);
	}

	drawMeasuredTextLayout({
		ctx,
		layout: resolved.measuredText,
		textColor: resolved.textColor,
		background: resolved.measuredText.resolvedBackground,
		backgroundColor: resolved.backgroundColor,
		textBaseline: baseline,
	});

	ctx.restore();
}
