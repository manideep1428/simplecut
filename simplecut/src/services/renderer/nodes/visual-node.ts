import { BaseNode } from "./base-node";
import type { Effect, EffectPass } from "@/effects/types";
import type { Mask } from "@/masks/types";
import type { ParamValues } from "@/params";
import type { BlendMode, Transform } from "@/rendering";
import type { RetimeConfig, VisualElement } from "@/timeline";

export interface TransitionOutgoingSource {
	type: "video" | "image";
	mediaId: string;
	file?: File;
	url: string;
	startTime: number;
	duration: number;
	trimStart: number;
	retime?: RetimeConfig;
}

export interface IncomingClipTransition {
	id: string;
	type: string;
	duration: number;
	params: ParamValues;
	outgoing?: TransitionOutgoingSource;
}

export interface ResolvedTransitionState {
	fromSource: CanvasImageSource;
	fromWidth: number;
	fromHeight: number;
	pass: EffectPass;
}

export interface VisualNodeParams {
	duration: number;
	timeOffset: number;
	trimStart: number;
	trimEnd: number;
	retime?: RetimeConfig;
	transform: Transform;
	animations?: VisualElement["animations"];
	opacity: number;
	blendMode?: BlendMode;
	effects?: Effect[];
	transitionIn?: IncomingClipTransition;
	masks?: Mask[];
}

export interface ResolvedVisualNodeState {
	localTime: number;
	transform: Transform;
	opacity: number;
	effectPasses: EffectPass[][];
}

export interface ResolvedVisualSourceNodeState extends ResolvedVisualNodeState {
	source: CanvasImageSource;
	sourceWidth: number;
	sourceHeight: number;
	transition?: ResolvedTransitionState;
}

export abstract class VisualNode<
	Params extends VisualNodeParams = VisualNodeParams,
	Resolved extends ResolvedVisualNodeState = ResolvedVisualNodeState,
> extends BaseNode<Params, Resolved> {}
