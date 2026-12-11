import type { ReactNode } from "react";
import type {
	EffectElement,
	GraphicElement,
	ImageElement,
	MaskableElement,
	RetimableElement,
	StickerElement,
	TextElement,
	VisualElement,
	VideoElement,
	AudioElement,
	TimelineElement,
} from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	TextFontIcon,
	ArrowExpandIcon,
	RainDropIcon,
	MusicNote03Icon,
	MagicWand05Icon,
	DashboardSpeed02Icon,
} from "@hugeicons/core-free-icons";
import { AudioLines } from "lucide-react";
import { ElementParamsTab } from "./components/element-params-tab";
import { ClipEffectsTab, StandaloneEffectTab } from "@/effects/components/effects-tab";
import { MasksTab } from "@/masks/components/masks-tab";
import { SpeedTab } from "@/speed/components/speed-tab";
import { GraphicTab } from "@/graphics/components/graphic-tab";
import { PropertiesSoundEffectsTab } from "@/sound-effects/components/properties-sound-effects-tab";
import { OcShapesIcon } from "@/components/icons";
import {
	classifySelection,
	resolveDefaultMultiTab,
	type ClassifiedSelection,
	type SelectionScope,
} from "./multi-selection";

const TRANSFORM_PARAM_KEYS = [
	"transform.positionX",
	"transform.positionY",
	"transform.scaleX",
	"transform.scaleY",
	"transform.rotate",
] as const;

const BLENDING_PARAM_KEYS = ["opacity", "blendMode"] as const;
const AUDIO_PARAM_KEYS = ["volume", "muted"] as const;
const TEXT_PARAM_KEYS = [
	"content",
	"fontFamily",
	"fontSize",
	"color",
	"textAlign",
	"fontWeight",
	"fontStyle",
	"textDecoration",
	"letterSpacing",
	"lineHeight",
	"background.enabled",
	"background.color",
	"background.cornerRadius",
	"background.paddingX",
	"background.paddingY",
	"background.offsetX",
	"background.offsetY",
] as const;

export type TabContentProps = {
	trackId: string;
};

export type PropertiesTabDef = {
	id: string;
	label: string;
	icon: ReactNode;
	content: (props: TabContentProps) => ReactNode;
};

export type ElementPropertiesConfig = {
	defaultTab: string;
	tabs: PropertiesTabDef[];
};

function buildTransformTab({
	element,
}: {
	element: VisualElement;
}): PropertiesTabDef {
	return {
		id: "transform",
		label: "Transform",
		icon: <HugeiconsIcon icon={ArrowExpandIcon} size={16} />,
		content: ({ trackId }) => (
			<ElementParamsTab
				element={element}
				trackId={trackId}
				paramKeys={TRANSFORM_PARAM_KEYS}
				sectionKey="transform"
			/>
		),
	};
}

function buildBlendingTab({
	element,
}: {
	element: VisualElement;
}): PropertiesTabDef {
	return {
		id: "blending",
		label: "Blending",
		icon: <HugeiconsIcon icon={RainDropIcon} size={16} />,
		content: ({ trackId }) => (
			<ElementParamsTab
				element={element}
				trackId={trackId}
				paramKeys={BLENDING_PARAM_KEYS}
				sectionKey="blending"
			/>
		),
	};
}

function buildAudioTab({
	element,
}: {
	element: AudioElement | VideoElement;
}): PropertiesTabDef {
	return {
		id: "audio",
		label: "Audio",
		icon: <HugeiconsIcon icon={MusicNote03Icon} size={16} />,
		content: ({ trackId }) => (
			<ElementParamsTab
				element={element}
				trackId={trackId}
				paramKeys={AUDIO_PARAM_KEYS}
				sectionKey="audio"
			/>
		),
	};
}

function buildSoundEffectsTab({
	element,
}: {
	element: AudioElement | VideoElement;
}): PropertiesTabDef {
	return {
		id: "sound-effects",
		label: "Sound Effects",
		icon: <AudioLines className="size-4" />,
		content: () => <PropertiesSoundEffectsTab element={element} />,
	};
}

function buildSpeedTab({
	element,
}: {
	element: RetimableElement;
}): PropertiesTabDef {
	return {
		id: "speed",
		label: "Speed",
		icon: <HugeiconsIcon icon={DashboardSpeed02Icon} size={16} />,
		content: ({ trackId }) => <SpeedTab element={element} trackId={trackId} />,
	};
}

function buildMasksTab({
	element,
}: {
	element: MaskableElement;
}): PropertiesTabDef {
	return {
		id: "masks",
		label: "Masks",
		icon: <OcShapesIcon size={16} />,
		content: ({ trackId }) => <MasksTab element={element} trackId={trackId} />,
	};
}

function buildClipEffectsTab({
	element,
}: {
	element: VisualElement;
}): PropertiesTabDef {
	return {
		id: "effects",
		label: "Effects",
		icon: <HugeiconsIcon icon={MagicWand05Icon} size={16} />,
		content: ({ trackId }) => (
			<ClipEffectsTab element={element} trackId={trackId} />
		),
	};
}

function buildTextTab({ element }: { element: TextElement }): PropertiesTabDef {
	return {
		id: "text",
		label: "Text",
		icon: <HugeiconsIcon icon={TextFontIcon} size={16} />,
		content: ({ trackId }) => (
			<ElementParamsTab
				element={element}
				trackId={trackId}
				paramKeys={TEXT_PARAM_KEYS}
				sectionKey="text"
			/>
		),
	};
}

function buildGraphicTab({
	element,
}: {
	element: GraphicElement;
}): PropertiesTabDef {
	return {
		id: "graphic",
		label: "Graphic",
		icon: <OcShapesIcon size={16} />,
		content: ({ trackId }) => <GraphicTab element={element} trackId={trackId} />,
	};
}

function buildStandaloneEffectTab({
	element,
}: {
	element: EffectElement;
}): PropertiesTabDef {
	return {
		id: "effects",
		label: "Effects",
		icon: <HugeiconsIcon icon={MagicWand05Icon} size={16} />,
		content: ({ trackId }) => (
			<StandaloneEffectTab element={element} trackId={trackId} />
		),
	};
}

function getTextConfig({
	element,
}: {
	element: TextElement;
}): ElementPropertiesConfig {
	return {
		defaultTab: "text",
		tabs: [
			buildTextTab({ element }),
			buildTransformTab({ element }),
			buildBlendingTab({ element }),
		],
	};
}

function getVideoConfig({
	element,
	mediaAsset,
}: {
	element: VideoElement;
	mediaAsset: MediaAsset | undefined;
}): ElementPropertiesConfig {
	const showAudioTab = mediaAsset?.hasAudio !== false;
	return {
		defaultTab: "transform",
		tabs: [
			buildTransformTab({ element }),
			...(showAudioTab ? [buildAudioTab({ element })] : []),
			buildSoundEffectsTab({ element }),
			buildSpeedTab({ element }),
			buildBlendingTab({ element }),
			buildMasksTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

function getImageConfig({
	element,
}: {
	element: ImageElement;
}): ElementPropertiesConfig {
	return {
		defaultTab: "transform",
		tabs: [
			buildTransformTab({ element }),
			buildBlendingTab({ element }),
			buildMasksTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

function getStickerConfig({
	element,
}: {
	element: StickerElement;
}): ElementPropertiesConfig {
	return {
		defaultTab: "transform",
		tabs: [
			buildTransformTab({ element }),
			buildBlendingTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

function getGraphicConfig({
	element,
}: {
	element: GraphicElement;
}): ElementPropertiesConfig {
	return {
		defaultTab: "graphic",
		tabs: [
			buildGraphicTab({ element }),
			buildTransformTab({ element }),
			buildBlendingTab({ element }),
			buildMasksTab({ element }),
			buildClipEffectsTab({ element }),
		],
	};
}

function getAudioConfig({
	element,
}: {
	element: AudioElement;
}): ElementPropertiesConfig {
	return {
		defaultTab: "audio",
		tabs: [
			buildAudioTab({ element }),
			buildSoundEffectsTab({ element }),
			buildSpeedTab({ element }),
		],
	};
}

function getEffectConfig({
	element,
}: {
	element: EffectElement;
}): ElementPropertiesConfig {
	return {
		defaultTab: "effects",
		tabs: [buildStandaloneEffectTab({ element })],
	};
}

export function getPropertiesConfig({
	element,
	mediaAssets,
}: {
	element: TimelineElement;
	mediaAssets: MediaAsset[];
}): ElementPropertiesConfig {
	switch (element.type) {
		case "text":
			return getTextConfig({ element });
		case "video": {
			const mediaAsset = mediaAssets.find((a) => a.id === element.mediaId);
			return getVideoConfig({ element, mediaAsset });
		}
		case "image":
			return getImageConfig({ element });
		case "sticker":
			return getStickerConfig({ element });
		case "graphic":
			return getGraphicConfig({ element });
		case "audio":
			return getAudioConfig({ element });
		case "effect":
			return getEffectConfig({ element });
	}
}

export function getMultiPropertiesConfig({
	elementsWithTracks,
	mediaAssets,
	scope,
}: {
	elementsWithTracks: Array<{
		track: { id: string };
		element: TimelineElement;
	}>;
	mediaAssets: MediaAsset[];
	scope: SelectionScope;
}): {
	classified: ClassifiedSelection;
	config: ElementPropertiesConfig;
} {
	const classified = classifySelection({ elementsWithTracks, mediaAssets });
	const scopedElements =
		scope === "media" && classified.media.length > 0
			? elementsWithTracks.filter(
					({ element }) =>
						element.type === "video" || element.type === "image",
				)
			: scope === "text" && classified.text.length > 0
				? elementsWithTracks.filter(({ element }) => element.type === "text")
				: elementsWithTracks;

	const scoped = classifySelection({
		elementsWithTracks: scopedElements,
		mediaAssets,
	});

	const tabs: PropertiesTabDef[] = [];
	const visualTargets = scoped.visual;
	const textTargets = scoped.text;
	const audioTargets = scoped.audioCapable;
	const speedTargets = scoped.retimable;

	// If images or videos are selected (even mixed with text/captions), put media controls first.
	if (scoped.hasMedia) {
		if (visualTargets.length > 0) {
			tabs.push({
				id: "transform",
				label: "Transform",
				icon: <HugeiconsIcon icon={ArrowExpandIcon} size={16} />,
				content: () => (
					<ElementParamsTab
						element={visualTargets[0]!.element}
						trackId={visualTargets[0]!.trackId}
						targets={visualTargets}
						paramKeys={TRANSFORM_PARAM_KEYS}
						sectionKey="transform"
					/>
				),
			});
			tabs.push({
				id: "effects",
				label: "Effects",
				icon: <HugeiconsIcon icon={MagicWand05Icon} size={16} />,
				content: () => (
					<ClipEffectsTab
						element={visualTargets[0]!.element}
						trackId={visualTargets[0]!.trackId}
						targets={visualTargets}
					/>
				),
			});
			tabs.push({
				id: "blending",
				label: "Blending",
				icon: <HugeiconsIcon icon={RainDropIcon} size={16} />,
				content: () => (
					<ElementParamsTab
						element={visualTargets[0]!.element}
						trackId={visualTargets[0]!.trackId}
						targets={visualTargets}
						paramKeys={BLENDING_PARAM_KEYS}
						sectionKey="blending"
					/>
				),
			});
		}
		if (audioTargets.length > 0) {
			tabs.push({
				id: "audio",
				label: "Audio",
				icon: <HugeiconsIcon icon={MusicNote03Icon} size={16} />,
				content: () => (
					<ElementParamsTab
						element={audioTargets[0]!.element}
						trackId={audioTargets[0]!.trackId}
						targets={audioTargets}
						paramKeys={AUDIO_PARAM_KEYS}
						sectionKey="audio"
					/>
				),
			});
			tabs.push({
				id: "sound-effects",
				label: "Sound Effects",
				icon: <AudioLines className="size-4" />,
				content: () => (
					<PropertiesSoundEffectsTab element={audioTargets[0]!.element} />
				),
			});
		}
		if (speedTargets.length > 0) {
			tabs.push({
				id: "speed",
				label: "Speed",
				icon: <HugeiconsIcon icon={DashboardSpeed02Icon} size={16} />,
				content: () => (
					<SpeedTab
						element={speedTargets[0]!.element}
						trackId={speedTargets[0]!.trackId}
						targets={speedTargets}
					/>
				),
			});
		}
		if (textTargets.length > 0) {
			tabs.push({
				id: "text",
				label: "Text",
				icon: <HugeiconsIcon icon={TextFontIcon} size={16} />,
				content: () => (
					<ElementParamsTab
						element={textTargets[0]!.element}
						trackId={textTargets[0]!.trackId}
						targets={textTargets}
						paramKeys={TEXT_PARAM_KEYS}
						sectionKey="text"
					/>
				),
			});
		}
	} else {
		if (textTargets.length > 0) {
			tabs.push({
				id: "text",
				label: "Text",
				icon: <HugeiconsIcon icon={TextFontIcon} size={16} />,
				content: () => (
					<ElementParamsTab
						element={textTargets[0]!.element}
						trackId={textTargets[0]!.trackId}
						targets={textTargets}
						paramKeys={TEXT_PARAM_KEYS}
						sectionKey="text"
					/>
				),
			});
		}
		if (visualTargets.length > 0) {
			tabs.push({
				id: "transform",
				label: "Transform",
				icon: <HugeiconsIcon icon={ArrowExpandIcon} size={16} />,
				content: () => (
					<ElementParamsTab
						element={visualTargets[0]!.element}
						trackId={visualTargets[0]!.trackId}
						targets={visualTargets}
						paramKeys={TRANSFORM_PARAM_KEYS}
						sectionKey="transform"
					/>
				),
			});
			tabs.push({
				id: "blending",
				label: "Blending",
				icon: <HugeiconsIcon icon={RainDropIcon} size={16} />,
				content: () => (
					<ElementParamsTab
						element={visualTargets[0]!.element}
						trackId={visualTargets[0]!.trackId}
						targets={visualTargets}
						paramKeys={BLENDING_PARAM_KEYS}
						sectionKey="blending"
					/>
				),
			});
			tabs.push({
				id: "effects",
				label: "Effects",
				icon: <HugeiconsIcon icon={MagicWand05Icon} size={16} />,
				content: () => (
					<ClipEffectsTab
						element={visualTargets[0]!.element}
						trackId={visualTargets[0]!.trackId}
						targets={visualTargets}
					/>
				),
			});
		}
		if (audioTargets.length > 0) {
			tabs.push({
				id: "audio",
				label: "Audio",
				icon: <HugeiconsIcon icon={MusicNote03Icon} size={16} />,
				content: () => (
					<ElementParamsTab
						element={audioTargets[0]!.element}
						trackId={audioTargets[0]!.trackId}
						targets={audioTargets}
						paramKeys={AUDIO_PARAM_KEYS}
						sectionKey="audio"
					/>
				),
			});
			tabs.push({
				id: "sound-effects",
				label: "Sound Effects",
				icon: <AudioLines className="size-4" />,
				content: () => (
					<PropertiesSoundEffectsTab element={audioTargets[0]!.element} />
				),
			});
		}
		if (speedTargets.length > 0) {
			tabs.push({
				id: "speed",
				label: "Speed",
				icon: <HugeiconsIcon icon={DashboardSpeed02Icon} size={16} />,
				content: () => (
					<SpeedTab
						element={speedTargets[0]!.element}
						trackId={speedTargets[0]!.trackId}
						targets={speedTargets}
					/>
				),
			});
		}
	}

	return {
		classified,
		config: {
			defaultTab: resolveDefaultMultiTab({ classified: scoped }),
			tabs,
		},
	};
}
