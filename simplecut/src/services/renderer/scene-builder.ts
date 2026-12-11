import type { SceneTracks, TextElement, TimelineTrack } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { groupTranscriptWords } from "@/captions/grouping";
import {
	resolvePreviewMediaAsset,
	type PreviewQualityMode,
} from "@/captions/proxy-cache";
import type { CaptionChunk, ProjectCaptionsState } from "@/captions/types";
import { mediaTimeToSeconds } from "@/wasm";
import { RootNode } from "./nodes/root-node";
import { VideoNode } from "./nodes/video-node";
import type { IncomingClipTransition } from "./nodes/visual-node";
import { ImageNode } from "./nodes/image-node";
import { TextNode } from "./nodes/text-node";
import { StickerNode } from "./nodes/sticker-node";
import { GraphicNode } from "./nodes/graphic-node";
import { ColorNode } from "./nodes/color-node";
import { BlurBackgroundNode } from "./nodes/blur-background-node";
import { EffectLayerNode } from "./nodes/effect-layer-node";
import type { AnyBaseNode } from "./nodes/base-node";
import type { TBackground, TCanvasSize } from "@/project/types";
import { DEFAULT_BACKGROUND_BLUR_INTENSITY } from "@/background/blur";
import {
	buildTransformFromParams,
	readBlendModeFromParams,
	readOpacityFromParams,
} from "@/rendering";

const PREVIEW_MAX_IMAGE_SIZE = 2048;

function getVisibleSortedElements({ track }: { track: TimelineTrack }) {
	return track.elements
		.filter((element) => !("hidden" in element && element.hidden))
		.slice()
		.sort((a, b) => {
			if (a.startTime !== b.startTime) return a.startTime - b.startTime;
			return a.id.localeCompare(b.id);
		});
}

function buildCaptionPayload({
	element,
	captions,
	chunkMap,
	canvasWidth,
}: {
	element: TextElement;
	captions: ProjectCaptionsState | undefined;
	chunkMap: Map<string, CaptionChunk>;
	canvasWidth: number;
}) {
	if (!element.captionChunkId || !captions) return undefined;

	const startSeconds = mediaTimeToSeconds({ time: element.startTime });
	const endSeconds = startSeconds + mediaTimeToSeconds({ time: element.duration });

	let chunk = chunkMap.get(element.captionChunkId);
	if (!chunk && captions.transcript) {
		const overlappingWords = captions.transcript.words.filter(
			(w) => w.end > startSeconds && w.start < endSeconds,
		);
		if (overlappingWords.length > 0) {
			chunk = {
				id: element.captionChunkId,
				index: 0,
				startTime: startSeconds,
				endTime: endSeconds,
				wordIds: overlappingWords.map((w) => w.id),
				words: overlappingWords,
				text: overlappingWords.map((w) => w.text).join(" "),
			};
		}
	}

	if (!chunk) {
		const rawText =
			typeof element.params.content === "string"
				? element.params.content
				: element.name;
		const tokens = rawText.trim().split(/\s+/).filter(Boolean);
		const step = Math.max(0.1, (endSeconds - startSeconds) / Math.max(1, tokens.length));
		chunk = {
			id: element.captionChunkId,
			index: 0,
			startTime: startSeconds,
			endTime: endSeconds,
			wordIds: [],
			words: tokens.map((t, idx) => ({
				id: `${element.captionChunkId}_${idx}`,
				text: t,
				start: startSeconds + idx * step,
				end: startSeconds + (idx + 1) * step,
			})),
			text: rawText,
		};
	}

	const existingOverride = captions.overrides[element.captionChunkId];
	const overridePatch: NonNullable<typeof existingOverride> = {
		...existingOverride,
	};
	let hasElementOverride = false;

	if (
		typeof element.params.fontFamily === "string" &&
		element.params.fontFamily.trim().length > 0 &&
		element.params.fontFamily !== captions.style.fontFamily
	) {
		overridePatch.fontFamily = element.params.fontFamily;
		hasElementOverride = true;
	}
	if (
		typeof element.params.fontSize === "number" &&
		Number.isFinite(element.params.fontSize) &&
		element.params.fontSize !== captions.style.fontSize
	) {
		overridePatch.fontSize = element.params.fontSize;
		hasElementOverride = true;
	}
	if (
		typeof element.params.color === "string" &&
		element.params.color !== captions.style.textColor
	) {
		overridePatch.textColor = element.params.color;
		hasElementOverride = true;
	}
	if (
		(element.params.textAlign === "left" ||
			element.params.textAlign === "center" ||
			element.params.textAlign === "right") &&
		element.params.textAlign !== captions.style.alignment
	) {
		overridePatch.alignment = element.params.textAlign;
		hasElementOverride = true;
	}

	return {
		chunk,
		style: captions.style,
		override: hasElementOverride ? overridePatch : existingOverride,
		canvasWidth,
	};
}

function buildTrackNodes({
	tracks,
	mediaMap,
	canvasSize,
	isPreview,
	captions,
	previewQuality,
}: {
	tracks: TimelineTrack[];
	mediaMap: Map<string, MediaAsset>;
	canvasSize: TCanvasSize;
	isPreview?: boolean;
	captions?: ProjectCaptionsState;
	previewQuality?: PreviewQualityMode;
}): AnyBaseNode[] {
	const nodes: AnyBaseNode[] = [];
	const chunkMap = new Map<string, CaptionChunk>();
	if (captions?.transcript) {
		const chunks = groupTranscriptWords({
			words: captions.transcript.words,
			wordsPerCaption: captions.style.wordsPerCaption,
			hiddenChunkIds: captions.hiddenChunkIds,
		});
		for (const chunk of chunks) {
			chunkMap.set(chunk.id, chunk);
		}
	}

	for (const track of tracks) {
		const elements = getVisibleSortedElements({ track });
		let previousVisualElement: (typeof elements)[number] | null = null;

		for (const element of elements) {
			if (element.type === "effect") {
				nodes.push(
					new EffectLayerNode({
						effectType: element.effectType,
						effectParams: element.params,
						timeOffset: element.startTime,
						duration: element.duration,
						animations: element.animations,
					}),
				);
				continue;
			}

			if (element.type === "video" || element.type === "image") {
				const mediaAsset = mediaMap.get(element.mediaId);
				if (!mediaAsset?.file || !mediaAsset?.url) {
					previousVisualElement = element;
					continue;
				}

				let transitionInParam: IncomingClipTransition | undefined;
				if (element.transitionIn?.enabled && previousVisualElement) {
					const prev = previousVisualElement;
					if (prev.type === "video" || prev.type === "image") {
						const prevAsset = mediaMap.get(prev.mediaId);
						if (prevAsset?.url) {
							const resolvedPrevAsset =
								isPreview && previewQuality && prevAsset.type === "video"
									? resolvePreviewMediaAsset({
											asset: prevAsset,
											quality: previewQuality,
										})
									: prevAsset;
							transitionInParam = {
								id: element.transitionIn.id,
								type: element.transitionIn.type,
								duration: element.transitionIn.duration,
								params: element.transitionIn.params,
								outgoing:
									prev.type === "video" && resolvedPrevAsset.type === "video"
										? {
												type: "video",
												mediaId: resolvedPrevAsset.id,
												file: resolvedPrevAsset.file,
												url: resolvedPrevAsset.url ?? prevAsset.url,
												startTime: prev.startTime,
												duration: prev.duration,
												trimStart: prev.trimStart,
												retime: prev.retime,
											}
										: prev.type === "image" && prevAsset.type === "image"
											? {
													type: "image",
													mediaId: prevAsset.id,
													url: prevAsset.url,
													startTime: prev.startTime,
													duration: prev.duration,
													trimStart: prev.trimStart,
												}
											: undefined,
							};
						}
					}
				}

				if (element.type === "video" && mediaAsset.type === "video") {
					const resolvedAsset =
						isPreview && previewQuality
							? resolvePreviewMediaAsset({
									asset: mediaAsset,
									quality: previewQuality,
								})
							: mediaAsset;
					nodes.push(
						new VideoNode({
							mediaId: resolvedAsset.id,
							url: resolvedAsset.url ?? mediaAsset.url,
							file: resolvedAsset.file,
							duration: element.duration,
							timeOffset: element.startTime,
							trimStart: element.trimStart,
							trimEnd: element.trimEnd,
							retime: element.retime,
							transform: buildTransformFromParams({ params: element.params }),
							animations: element.animations,
							opacity: readOpacityFromParams({ params: element.params }),
							blendMode: readBlendModeFromParams({ params: element.params }),
							effects: element.effects ?? [],
							...(transitionInParam ? { transitionIn: transitionInParam } : {}),
							masks: element.masks ?? [],
						}),
					);
				}
				if (element.type === "image" && mediaAsset.type === "image") {
					nodes.push(
						new ImageNode({
							url: mediaAsset.url,
							duration: element.duration,
							timeOffset: element.startTime,
							trimStart: element.trimStart,
							trimEnd: element.trimEnd,
							transform: buildTransformFromParams({ params: element.params }),
							animations: element.animations,
							opacity: readOpacityFromParams({ params: element.params }),
							blendMode: readBlendModeFromParams({ params: element.params }),
							effects: element.effects ?? [],
							...(transitionInParam ? { transitionIn: transitionInParam } : {}),
							masks: element.masks ?? [],
							...(isPreview && {
								maxSourceSize: PREVIEW_MAX_IMAGE_SIZE,
							}),
						}),
					);
				}
				previousVisualElement = element;
			}

			if (element.type === "text") {
				const captionData = buildCaptionPayload({
					element,
					captions,
					chunkMap,
					canvasWidth: canvasSize.width,
				});
				nodes.push(
					new TextNode({
						...element,
						transform: buildTransformFromParams({ params: element.params }),
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						canvasCenter: { x: canvasSize.width / 2, y: canvasSize.height / 2 },
						canvasHeight: canvasSize.height,
						textBaseline: "middle",
						effects: element.effects ?? [],
						...(captionData ? { captionData } : {}),
					}),
				);
			}

			if (element.type === "sticker") {
				nodes.push(
					new StickerNode({
						stickerId: element.stickerId,
						intrinsicWidth: element.intrinsicWidth,
						intrinsicHeight: element.intrinsicHeight,
						duration: element.duration,
						timeOffset: element.startTime,
						trimStart: element.trimStart,
						trimEnd: element.trimEnd,
						transform: buildTransformFromParams({ params: element.params }),
						animations: element.animations,
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						effects: element.effects ?? [],
					}),
				);
			}

			if (element.type === "graphic") {
				nodes.push(
					new GraphicNode({
						definitionId: element.definitionId,
						params: element.params,
						studioMotion: element.studioMotion,
						duration: element.duration,
						timeOffset: element.startTime,
						trimStart: element.trimStart,
						trimEnd: element.trimEnd,
						transform: buildTransformFromParams({ params: element.params }),
						animations: element.animations,
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						effects: element.effects ?? [],
						masks: element.masks ?? [],
					}),
				);
			}
		}
	}

	return nodes;
}

function buildBlurBackgroundNodes({
	track,
	mediaMap,
	blurIntensity,
}: {
	track: TimelineTrack | undefined;
	mediaMap: Map<string, MediaAsset>;
	blurIntensity: number;
}): AnyBaseNode[] {
	if (!track) {
		return [];
	}

	const nodes: AnyBaseNode[] = [];
	const elements = getVisibleSortedElements({ track });

	for (const element of elements) {
		if (element.type !== "video" && element.type !== "image") {
			continue;
		}

		const mediaAsset = mediaMap.get(element.mediaId);
		if (
			!mediaAsset?.file ||
			!mediaAsset?.url ||
			(mediaAsset.type !== "video" && mediaAsset.type !== "image")
		) {
			continue;
		}

		nodes.push(
			new BlurBackgroundNode({
				mediaId: mediaAsset.id,
				url: mediaAsset.url,
				file: mediaAsset.file,
				mediaType: mediaAsset.type,
				duration: element.duration,
				timeOffset: element.startTime,
				trimStart: element.trimStart,
				trimEnd: element.trimEnd,
				retime: element.type === "video" ? element.retime : undefined,
				blurIntensity,
			}),
		);
	}

	return nodes;
}

export type BuildSceneParams = {
	canvasSize: TCanvasSize;
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	duration: number;
	background: TBackground;
	isPreview?: boolean;
	captions?: ProjectCaptionsState;
	previewQuality?: PreviewQualityMode;
};

export function buildScene({
	canvasSize,
	tracks,
	mediaAssets,
	duration,
	background,
	isPreview,
	captions,
	previewQuality,
}: BuildSceneParams) {
	const rootNode = new RootNode({ duration });
	const mediaMap = new Map(mediaAssets.map((m) => [m.id, m]));

	const visibleTracks = [
		...tracks.overlay.filter((track) => !("hidden" in track && track.hidden)),
		...(!tracks.main.hidden ? [tracks.main] : []),
	];
	const orderedTracksBottomToTop = visibleTracks.slice().reverse();
	const mainTrack = tracks.main.hidden ? undefined : tracks.main;

	const allNodes = buildTrackNodes({
		tracks: orderedTracksBottomToTop,
		mediaMap,
		canvasSize,
		isPreview,
		captions,
		previewQuality,
	});

	if (background.type === "blur") {
		const blurNodes = buildBlurBackgroundNodes({
			track: mainTrack,
			mediaMap,
			blurIntensity:
				background.blurIntensity ?? DEFAULT_BACKGROUND_BLUR_INTENSITY,
		});
		for (const node of blurNodes) {
			rootNode.add(node);
		}
	} else if (
		background.type === "color" &&
		background.color !== "transparent"
	) {
		rootNode.add(new ColorNode({ color: background.color }));
	}

	for (const node of allNodes) {
		rootNode.add(node);
	}

	return rootNode;
}
