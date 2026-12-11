import {
	readElementParamValue,
	writeElementParamValue,
	type ElementParamDefinition,
} from "@/params/registry";
import type { ParamValue } from "@/params";
import type { MediaAsset } from "@/media/types";
import type {
	AudioElement,
	TimelineElement,
	VideoElement,
	VisualElement,
} from "@/timeline";
import { isVisualElement } from "@/timeline";

export interface ElementTarget {
	trackId: string;
	element: TimelineElement;
}

export type SelectionScope = "all" | "media" | "text";

export interface ClassifiedSelection {
	all: ElementTarget[];
	media: ElementTarget[];
	visual: Array<{ trackId: string; element: VisualElement }>;
	text: ElementTarget[];
	audioCapable: ElementTarget[];
	retimable: Array<{ trackId: string; element: AudioElement | VideoElement }>;
	hasMedia: boolean;
	hasText: boolean;
	hasCaptions: boolean;
	hasAudio: boolean;
	hasSpeed: boolean;
	isMixedTypes: boolean;
	summaryLabel: string;
}

export function classifySelection({
	elementsWithTracks,
	mediaAssets,
}: {
	elementsWithTracks: Array<{
		track: { id: string };
		element: TimelineElement;
	}>;
	mediaAssets: MediaAsset[];
}): ClassifiedSelection {
	const all: ElementTarget[] = elementsWithTracks.map(({ track, element }) => ({
		trackId: track.id,
		element,
	}));
	const media = all.filter(
		({ element }) => element.type === "video" || element.type === "image",
	);
	const visual = all.filter(
		(item): item is { trackId: string; element: VisualElement } =>
			isVisualElement(item.element),
	);
	const text = all.filter(({ element }) => element.type === "text");
	const audioCapable = all.filter(({ element }) => {
		if (element.type === "audio") return true;
		if (element.type === "video") {
			const asset = mediaAssets.find((a) => a.id === element.mediaId);
			return asset?.hasAudio !== false;
		}
		return false;
	});
	const retimable = all.filter(
		(item): item is { trackId: string; element: AudioElement | VideoElement } =>
			item.element.type === "video" || item.element.type === "audio",
	);

	const captionCount = text.filter(
		({ element }) =>
			element.type === "text" && Boolean(element.captionChunkId),
	).length;
	const videoCount = media.filter(
		({ element }) => element.type === "video",
	).length;
	const imageCount = media.filter(
		({ element }) => element.type === "image",
	).length;
	const parts: string[] = [];
	if (videoCount > 0) parts.push(`${videoCount} Video${videoCount > 1 ? "s" : ""}`);
	if (imageCount > 0) parts.push(`${imageCount} Image${imageCount > 1 ? "s" : ""}`);
	if (captionCount > 0) parts.push(`${captionCount} Caption${captionCount > 1 ? "s" : ""}`);
	const plainTextCount = text.length - captionCount;
	if (plainTextCount > 0) parts.push(`${plainTextCount} Text`);
	if (parts.length === 0) parts.push(`${all.length} Items`);

	const distinctTypes = new Set(all.map(({ element }) => element.type));

	return {
		all,
		media,
		visual,
		text,
		audioCapable,
		retimable,
		hasMedia: media.length > 0,
		hasText: text.length > 0,
		hasCaptions: captionCount > 0,
		hasAudio: audioCapable.length > 0,
		hasSpeed: retimable.length > 0,
		isMixedTypes: distinctTypes.size > 1,
		summaryLabel: `${all.length} selected · ${parts.join(", ")}`,
	};
}

export function resolveDefaultMultiTab({
	classified,
}: {
	classified: ClassifiedSelection;
}): string {
	// Media controls take priority at top whenever images or videos are selected.
	if (classified.hasMedia) return "transform";
	if (classified.hasText) return "text";
	if (classified.visual.length > 0) return "transform";
	if (classified.hasAudio) return "audio";
	return "effects";
}

export function aggregateParamValue({
	targets,
	param,
}: {
	targets: ElementTarget[];
	param: ElementParamDefinition;
}): { value: ParamValue; isMixed: boolean } {
	let firstValue: ParamValue | null = null;
	let isMixed = false;

	for (const { element } of targets) {
		const candidate = readElementParamValue({ element, param });
		if (candidate === null) continue;
		if (firstValue === null) {
			firstValue = candidate;
		} else if (!Object.is(firstValue, candidate)) {
			isMixed = true;
			break;
		}
	}

	return {
		value: firstValue ?? param.default,
		isMixed,
	};
}

const RELATIVE_DELTA_KEYS = new Set([
	"transform.positionX",
	"transform.positionY",
]);

export function buildBatchParamUpdates({
	targets,
	param,
	nextValue,
	anchorValue,
	isMixed,
}: {
	targets: ElementTarget[];
	param: ElementParamDefinition;
	nextValue: ParamValue;
	anchorValue: ParamValue;
	isMixed: boolean;
}): Array<{
	trackId: string;
	elementId: string;
	updates: Partial<TimelineElement>;
}> {
	const useRelativeDelta =
		isMixed &&
		RELATIVE_DELTA_KEYS.has(param.key) &&
		typeof nextValue === "number" &&
		typeof anchorValue === "number";
	const delta = useRelativeDelta ? nextValue - anchorValue : 0;

	return targets.map(({ trackId, element }) => {
		let targetVal = nextValue;
		if (useRelativeDelta) {
			const current = readElementParamValue({ element, param });
			targetVal =
				typeof current === "number" ? current + delta : nextValue;
		}
		return {
			trackId,
			elementId: element.id,
			updates: writeElementParamValue({ element, param, value: targetVal }),
		};
	});
}
