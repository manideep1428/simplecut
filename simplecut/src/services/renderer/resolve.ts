import { mediaTimeToSeconds, roundMediaTime } from "@/wasm";
import { getElementLocalTime } from "@/animation";
import { resolveEffectParamsAtTime } from "@/animation/effect-param-channel";
import {
	buildGaussianBlurPasses,
	intensityToSigma,
} from "@/effects/definitions/blur";
import {
	effectsRegistry,
	registerDefaultEffects,
	resolveEffectPasses,
} from "@/effects";
import { resolveTransformEffects } from "@/effects/lib/transforms";
import type { Effect, EffectPass } from "@/effects/types";
import { getSourceTimeAtClipTime } from "@/retime";
import {
	resolveGraphicElementParamsAtTime,
} from "@/graphics";
import {
	buildTextBackgroundFromElement,
	getTextMeasurementContext,
	measureTextElement,
} from "@/text/measure-element";
import { resolveColorAtTime, resolveOpacityAtTime } from "@/animation/values";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import { videoCache } from "@/services/video-cache/service";
import type { CanvasRenderer } from "./canvas-renderer";
import type { AnyBaseNode } from "./nodes/base-node";
import {
	BlurBackgroundNode,
	type BackdropSource,
	type ResolvedBlurBackgroundNodeState,
} from "./nodes/blur-background-node";
import {
	EffectLayerNode,
	type ResolvedEffectLayerNodeState,
} from "./nodes/effect-layer-node";
import {
	GraphicNode,
	type ResolvedGraphicNodeState,
} from "./nodes/graphic-node";
import { ImageNode, loadImageSource } from "./nodes/image-node";
import { StickerNode, loadStickerSource } from "./nodes/sticker-node";
import { TextNode, type ResolvedTextNodeState } from "./nodes/text-node";
import { VideoNode } from "./nodes/video-node";
import type {
	ResolvedTransitionState,
	ResolvedVisualNodeState,
	ResolvedVisualSourceNodeState,
	VisualNodeParams,
} from "./nodes/visual-node";

type ResolveContext = {
	renderer: CanvasRenderer;
	time: number;
};

export async function resolveRenderTree({
	node,
	renderer,
	time,
}: {
	node: AnyBaseNode;
	renderer: CanvasRenderer;
	time: number;
}): Promise<void> {
	await resolveNode({
		node,
		context: {
			renderer,
			time,
		},
	});
}

async function resolveNode({
	node,
	context,
}: {
	node: AnyBaseNode;
	context: ResolveContext;
}): Promise<void> {
	if (node instanceof VideoNode) {
		node.resolved = await resolveVideoNode({ node, context });
	} else if (node instanceof ImageNode) {
		node.resolved = await resolveImageNode({ node, context });
	} else if (node instanceof StickerNode) {
		node.resolved = await resolveStickerNode({ node, context });
	} else if (node instanceof GraphicNode) {
		node.resolved = resolveGraphicNode({ node, context });
	} else if (node instanceof TextNode) {
		node.resolved = resolveTextNode({ node, context });
	} else if (node instanceof BlurBackgroundNode) {
		node.resolved = await resolveBlurBackgroundNode({ node, context });
	} else if (node instanceof EffectLayerNode) {
		node.resolved = resolveEffectLayerNode({ node, context });
	}

	await Promise.all(
		node.children.map((child) => resolveNode({ node: child, context })),
	);
}

function resolveEffectPassGroups({
	effects,
	animations,
	localTime,
	duration,
	width,
	height,
}: {
	effects: Effect[] | undefined;
	animations: VisualNodeParams["animations"];
	localTime: number;
	duration: number;
	width: number;
	height: number;
}): EffectPass[][] {
	registerDefaultEffects();
	const elapsedSeconds = mediaTimeToSeconds({
		time: roundMediaTime({ time: localTime }),
	});
	const durationSeconds = Math.max(
		0.001,
		mediaTimeToSeconds({ time: roundMediaTime({ time: duration }) }),
	);
	const progress = Math.max(0, Math.min(1, elapsedSeconds / durationSeconds));

	return (effects ?? [])
		.filter((effect) => effect.enabled && effectsRegistry.has(effect.type))
		.map((effect) => {
			const definition = effectsRegistry.get(effect.type);
			// Transform effects attached directly to a clip animate via node transform/opacity.
			if (definition.transform) {
				return [];
			}
			const resolvedParams = resolveEffectParamsAtTime({
				effectId: effect.id,
				params: effect.params,
				animations,
				localTime,
			});
			return resolveEffectPasses({
				definition,
				effectParams: resolvedParams,
				width,
				height,
				time: elapsedSeconds,
				progress,
			});
		});
}

function resolveVisualState({
	params,
	context,
	sourceWidth,
	sourceHeight,
}: {
	params: VisualNodeParams;
	context: ResolveContext;
	sourceWidth: number;
	sourceHeight: number;
}): ResolvedVisualNodeState | null {
	const clipTime = context.time - params.timeOffset;
	if (clipTime < 0 || clipTime >= params.duration) {
		return null;
	}

	registerDefaultEffects();
	const localTime = getElementLocalTime({
		timelineTime: context.time,
		elementStartTime: params.timeOffset,
		elementDuration: params.duration,
	});
	const baseTransform = resolveTransformAtTime({
		baseTransform: params.transform,
		animations: params.animations,
		localTime,
	});
	const baseOpacity = resolveOpacityAtTime({
		baseOpacity: params.opacity,
		animations: params.animations,
		localTime,
	});
	const elapsedSeconds = mediaTimeToSeconds({
		time: roundMediaTime({ time: localTime }),
	});
	const durationSeconds = mediaTimeToSeconds({
		time: roundMediaTime({ time: params.duration }),
	});
	const containScale = Math.min(
		context.renderer.width / sourceWidth,
		context.renderer.height / sourceHeight,
	);
	const baseEffectWidth = Math.round(
		Math.abs(sourceWidth * containScale * baseTransform.scaleX),
	);
	const baseEffectHeight = Math.round(
		Math.abs(sourceHeight * containScale * baseTransform.scaleY),
	);
	const fxTransform = resolveTransformEffects({
		effects: params.effects,
		animations: params.animations,
		localTimeTicks: localTime,
		elapsedSeconds,
		durationSeconds,
		width: Math.max(1, context.renderer.width),
		height: Math.max(1, context.renderer.height),
	});
	const transform = {
		scaleX: baseTransform.scaleX * fxTransform.scaleX,
		scaleY: baseTransform.scaleY * fxTransform.scaleY,
		position: {
			x: baseTransform.position.x + fxTransform.positionX,
			y: baseTransform.position.y + fxTransform.positionY,
		},
		rotate: baseTransform.rotate + fxTransform.rotate,
	};
	const opacity = baseOpacity * fxTransform.opacity;
	const effectWidth = Math.round(
		Math.abs(sourceWidth * containScale * transform.scaleX),
	);
	const effectHeight = Math.round(
		Math.abs(sourceHeight * containScale * transform.scaleY),
	);

	return {
		localTime,
		transform,
		opacity,
		effectPasses: resolveEffectPassGroups({
			effects: params.effects,
			animations: params.animations,
			localTime,
			duration: params.duration,
			width: Math.max(1, effectWidth || baseEffectWidth),
			height: Math.max(1, effectHeight || baseEffectHeight),
		}),
	};
}

async function resolveOutgoingTransition({
	params,
	context,
	targetWidth,
	targetHeight,
}: {
	params: VisualNodeParams;
	context: ResolveContext;
	targetWidth: number;
	targetHeight: number;
}): Promise<ResolvedTransitionState | undefined> {
	const tr = params.transitionIn;
	if (!tr || !tr.outgoing || tr.duration <= 0) return undefined;

	const elapsedTicks = context.time - params.timeOffset;
	if (elapsedTicks < 0 || elapsedTicks >= tr.duration) {
		return undefined;
	}

	registerDefaultEffects();
	if (!effectsRegistry.has(tr.type)) return undefined;

	const outgoing = tr.outgoing;
	let fromSource: CanvasImageSource | null = null;
	let fromWidth = targetWidth;
	let fromHeight = targetHeight;

	if (outgoing.type === "video" && outgoing.file) {
		const outgoingElapsed = Math.min(
			Math.max(0, context.time - outgoing.startTime),
			Math.max(0, outgoing.duration - 1),
		);
		const outgoingSourceTicks =
			outgoing.trimStart +
			getSourceTimeAtClipTime({
				clipTime: outgoingElapsed,
				retime: outgoing.retime,
			});
		const outFrame = await videoCache.getFrameAt({
			mediaId: outgoing.mediaId,
			file: outgoing.file,
			time: mediaTimeToSeconds({
				time: roundMediaTime({ time: outgoingSourceTicks }),
			}),
		});
		if (outFrame) {
			fromSource = outFrame.canvas;
			fromWidth = outFrame.canvas.width;
			fromHeight = outFrame.canvas.height;
		}
	} else if (outgoing.type === "image") {
		const outImg = await loadImageSource({ url: outgoing.url });
		fromSource = outImg.source;
		fromWidth = outImg.width;
		fromHeight = outImg.height;
	}

	if (!fromSource) return undefined;

	const progress = Math.max(0, Math.min(1, elapsedTicks / tr.duration));
	const def = effectsRegistry.get(tr.type);
	const passes = resolveEffectPasses({
		definition: def,
		effectParams: tr.params,
		width: targetWidth,
		height: targetHeight,
		time: mediaTimeToSeconds({ time: roundMediaTime({ time: elapsedTicks }) }),
		progress,
	});
	const pass = passes[0];
	if (!pass) return undefined;

	return {
		fromSource,
		fromWidth,
		fromHeight,
		pass,
	};
}

async function resolveVideoNode({
	node,
	context,
}: {
	node: VideoNode;
	context: ResolveContext;
}): Promise<ResolvedVisualSourceNodeState | null> {
	const clipTime = context.time - node.params.timeOffset;
	if (clipTime < 0 || clipTime >= node.params.duration) {
		return null;
	}

	const sourceTimeTicks =
		node.params.trimStart +
		getSourceTimeAtClipTime({
			clipTime,
			retime: node.params.retime,
		});
	const frame = await videoCache.getFrameAt({
		mediaId: node.params.mediaId,
		file: node.params.file,
		time: mediaTimeToSeconds({ time: roundMediaTime({ time: sourceTimeTicks }) }),
	});
	if (!frame) {
		return null;
	}

	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: frame.canvas.width,
		sourceHeight: frame.canvas.height,
	});
	if (!visualState) {
		return null;
	}

	const transition = await resolveOutgoingTransition({
		params: node.params,
		context,
		targetWidth: frame.canvas.width,
		targetHeight: frame.canvas.height,
	});

	return {
		...visualState,
		source: frame.canvas,
		sourceWidth: frame.canvas.width,
		sourceHeight: frame.canvas.height,
		...(transition ? { transition } : {}),
	};
}

async function resolveImageNode({
	node,
	context,
}: {
	node: ImageNode;
	context: ResolveContext;
}): Promise<ResolvedVisualSourceNodeState | null> {
	const source = await loadImageSource({
		url: node.params.url,
		maxSourceSize: node.params.maxSourceSize,
	});
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: source.width,
		sourceHeight: source.height,
	});
	if (!visualState) {
		return null;
	}

	const transition = await resolveOutgoingTransition({
		params: node.params,
		context,
		targetWidth: source.width,
		targetHeight: source.height,
	});

	return {
		...visualState,
		source: source.source,
		sourceWidth: source.width,
		sourceHeight: source.height,
		...(transition ? { transition } : {}),
	};
}

async function resolveStickerNode({
	node,
	context,
}: {
	node: StickerNode;
	context: ResolveContext;
}): Promise<ResolvedVisualSourceNodeState | null> {
	const source = await loadStickerSource({ stickerId: node.params.stickerId });
	const sourceWidth = node.params.intrinsicWidth ?? source.width;
	const sourceHeight = node.params.intrinsicHeight ?? source.height;
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth,
		sourceHeight,
	});
	if (!visualState) {
		return null;
	}

	return {
		...visualState,
		source: source.source,
		sourceWidth,
		sourceHeight,
	};
}

function resolveGraphicNode({
	node,
	context,
}: {
	node: GraphicNode;
	context: ResolveContext;
}): ResolvedGraphicNodeState | null {
	const { width, height } = node.getSourceSize();
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: width,
		sourceHeight: height,
	});
	if (!visualState) {
		return null;
	}

	return {
		...visualState,
		resolvedParams: resolveGraphicElementParamsAtTime({
			element: node.params,
			localTime: visualState.localTime,
		}),
	};
}

function resolveTextNode({
	node,
	context,
}: {
	node: TextNode;
	context: ResolveContext;
}): ResolvedTextNodeState | null {
	if (
		context.time < node.params.startTime ||
		context.time >= node.params.startTime + node.params.duration
	) {
		return null;
	}

	const localTime = getElementLocalTime({
		timelineTime: context.time,
		elementStartTime: node.params.startTime,
		elementDuration: node.params.duration,
	});
	const background = buildTextBackgroundFromElement({ element: node.params });
	const baseTransform = resolveTransformAtTime({
		baseTransform: node.params.transform,
		animations: node.params.animations,
		localTime,
	});
	const baseOpacity = resolveOpacityAtTime({
		baseOpacity: node.params.opacity,
		animations: node.params.animations,
		localTime,
	});
	const elapsedSeconds = mediaTimeToSeconds({
		time: roundMediaTime({ time: localTime }),
	});
	const durationSeconds = mediaTimeToSeconds({
		time: roundMediaTime({ time: node.params.duration }),
	});
	const fxTransform = resolveTransformEffects({
		effects: node.params.effects,
		animations: node.params.animations,
		localTimeTicks: localTime,
		elapsedSeconds,
		durationSeconds,
		width: Math.max(1, context.renderer.width),
		height: Math.max(1, context.renderer.height),
	});

	return {
		transform: {
			scaleX: baseTransform.scaleX * fxTransform.scaleX,
			scaleY: baseTransform.scaleY * fxTransform.scaleY,
			position: {
				x: baseTransform.position.x + fxTransform.positionX,
				y: baseTransform.position.y + fxTransform.positionY,
			},
			rotate: baseTransform.rotate + fxTransform.rotate,
		},
		opacity: baseOpacity * fxTransform.opacity,
		textColor: resolveColorAtTime({
			baseColor:
				typeof node.params.params.color === "string"
					? node.params.params.color
					: "#ffffff",
			animations: node.params.animations,
			propertyPath: "color",
			localTime,
		}),
		backgroundColor: resolveColorAtTime({
			baseColor: background.color,
			animations: node.params.animations,
			propertyPath: "background.color",
			localTime,
		}),
		effectPasses: resolveEffectPassGroups({
			effects: node.params.effects,
			animations: node.params.animations,
			localTime,
			duration: node.params.duration,
			width: context.renderer.width,
			height: context.renderer.height,
		}),
		measuredText: measureTextElement({
			element: node.params,
			canvasHeight: node.params.canvasHeight,
			localTime,
			ctx: getTextMeasurementContext(),
		}),
		currentTimeSeconds: context.time,
	};
}

async function resolveBlurBackgroundNode({
	node,
	context,
}: {
	node: BlurBackgroundNode;
	context: ResolveContext;
}): Promise<ResolvedBlurBackgroundNodeState | null> {
	const clipTime = context.time - node.params.timeOffset;
	if (clipTime < 0 || clipTime >= node.params.duration) {
		return null;
	}

	const backdropSource = await resolveBackdropSource({ node, clipTime });
	if (!backdropSource) {
		return null;
	}

	return {
		backdropSource,
		passes: buildGaussianBlurPasses({
			sigmaX: intensityToSigma({
				intensity: node.params.blurIntensity,
				resolution: context.renderer.width,
				reference: 1920,
			}),
			sigmaY: intensityToSigma({
				intensity: node.params.blurIntensity,
				resolution: context.renderer.height,
				reference: 1080,
			}),
		}),
	};
}

async function resolveBackdropSource({
	node,
	clipTime,
}: {
	node: BlurBackgroundNode;
	clipTime: number;
}): Promise<BackdropSource | null> {
	if (node.params.mediaType === "video") {
		const sourceTimeTicks =
			node.params.trimStart +
			getSourceTimeAtClipTime({
				clipTime,
				retime: node.params.retime,
			});
		const frame = await videoCache.getFrameAt({
			mediaId: node.params.mediaId,
			file: node.params.file,
			time: mediaTimeToSeconds({ time: roundMediaTime({ time: sourceTimeTicks }) }),
		});
		if (!frame) {
			return null;
		}

		return {
			source: frame.canvas,
			width: frame.canvas.width,
			height: frame.canvas.height,
		};
	}

	const source = await loadImageSource({ url: node.params.url });
	return {
		source: source.source,
		width: source.width,
		height: source.height,
	};
}

function resolveEffectLayerNode({
	node,
	context,
}: {
	node: EffectLayerNode;
	context: ResolveContext;
}): ResolvedEffectLayerNodeState | null {
	const time = context.time;
	if (
		time < node.params.timeOffset - 1e-6 ||
		time >= node.params.timeOffset + node.params.duration + 1e-6
	) {
		return null;
	}

	registerDefaultEffects();
	if (!effectsRegistry.has(node.params.effectType)) {
		return null;
	}

	const localTime = Math.max(0, time - node.params.timeOffset);
	const elapsedSeconds = mediaTimeToSeconds({
		time: roundMediaTime({ time: localTime }),
	});
	const durationSeconds = Math.max(
		0.001,
		mediaTimeToSeconds({
			time: roundMediaTime({ time: node.params.duration }),
		}),
	);
	const progress = Math.max(0, Math.min(1, elapsedSeconds / durationSeconds));
	const resolvedParams = resolveEffectParamsAtTime({
		effectId: node.params.effectType,
		params: node.params.effectParams,
		animations: node.params.animations,
		localTime,
	});

	const definition = effectsRegistry.get(node.params.effectType);
	const passes = resolveEffectPasses({
		definition,
		effectParams: Object.keys(resolvedParams).length > 0
			? resolvedParams
			: node.params.effectParams,
		width: context.renderer.width,
		height: context.renderer.height,
		time: elapsedSeconds,
		progress,
	});
	if (passes.length === 0) {
		return null;
	}

	return {
		passes,
	};
}
