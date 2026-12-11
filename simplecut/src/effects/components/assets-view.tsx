"use client";

import { useEffect, useRef, useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { BatchCommand } from "@/commands";
import {
	AddClipEffectCommand,
	SetClipTransitionCommand,
} from "@/commands/timeline/element";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { Input } from "@/components/editor-ui/input";
import {
	EFFECT_TARGET_ELEMENT_TYPES,
	getEffectsByCategory,
	registerDefaultEffects,
} from "@/effects";
import type { EffectCategory, EffectDefinition } from "@/effects/types";
import { effectPreviewService } from "@/services/renderer/effect-preview";
import { useEditor } from "@/editor/use-editor";
import { buildEffectElement, isVisualElement } from "@/timeline/element-utils";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { cn } from "@/utils/ui";

const CATEGORY_TABS: Array<{ id: EffectCategory | "all"; label: string }> = [
	{ id: "all", label: "All" },
	{ id: "transform", label: "Transform" },
	{ id: "glitch", label: "Glitch" },
	{ id: "colour", label: "Colour" },
	{ id: "blur", label: "Blur" },
	{ id: "filter", label: "Filter" },
	{ id: "transition", label: "Transition" },
	{ id: "overlay", label: "Overlay" },
	{ id: "text", label: "Text" },
];

export function EffectsView() {
	registerDefaultEffects();
	const [category, setCategory] = useState<EffectCategory | "all">("all");
	const [searchQuery, setSearchQuery] = useState("");

	const effects = useMemo(
		() => getEffectsByCategory({ category, query: searchQuery }),
		[category, searchQuery],
	);

	return (
		<PanelView title="Effects" contentClassName="px-2.5 pb-4">
			<div className="flex flex-col gap-2.5 pt-1 pb-2.5">
				<Input
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					placeholder="Search effects..."
					className="h-8 text-xs"
				/>
				<div className="flex flex-wrap gap-1">
					{CATEGORY_TABS.map((tab) => {
						const active = category === tab.id;
						return (
							<button
								key={tab.id}
								type="button"
								onClick={() => setCategory(tab.id)}
								className={cn(
									"rounded-sm px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer",
									active
										? "bg-primary text-black"
										: "bg-muted/70 text-foreground/80 hover:bg-muted hover:text-foreground",
								)}
							>
								{tab.label}
							</button>
						);
					})}
				</div>
			</div>

			{effects.length === 0 ? (
				<p className="text-muted-foreground py-8 text-center text-xs">
					No matching effects.
				</p>
			) : (
				<EffectsGrid effects={effects} />
			)}
		</PanelView>
	);
}

function EffectsGrid({ effects }: { effects: EffectDefinition[] }) {
	return (
		<div
			className="grid gap-2"
			style={{ gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}
		>
			{effects.map((effect) => (
				<EffectItem key={effect.type} effect={effect} />
			))}
		</div>
	);
}

function EffectPreviewCanvas({ effectType }: { effectType: string }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const render = () => {
			if (canvasRef.current) {
				effectPreviewService.renderPreview({
					effectType,
					params: {},
					targetCanvas: canvasRef.current,
				});
			}
		};

		render();
		return effectPreviewService.onPreviewImageReady({ callback: render });
	}, [effectType]);

	return <canvas ref={canvasRef} className="size-full" />;
}

function EffectItem({ effect }: { effect: EffectDefinition }) {
	const editor = useEditor();
	const setActiveTab = usePropertiesStore((s) => s.setActiveTab);

	const handleAddToTimeline = useCallback(() => {
		const selected = editor.selection.getSelectedElements();
		if (selected.length > 0) {
			const withTracks = editor.timeline.getElementsWithTracks({
				elements: selected,
			});
			const visualTargets = withTracks.filter((item) =>
				isVisualElement(item.element),
			);

			if (visualTargets.length > 0) {
				const firstVisual = visualTargets[0]!;
				if (effect.isTransition) {
					const transitionTargets = visualTargets.filter(
						(item) =>
							item.element.type === "video" || item.element.type === "image",
					);
					if (transitionTargets.length === 1) {
						editor.timeline.setClipTransition({
							trackId: transitionTargets[0]!.track.id,
							elementId: transitionTargets[0]!.element.id,
							transitionType: effect.type,
						});
						setActiveTab({
							elementType: transitionTargets[0]!.element.type,
							tabId: "effects",
						});
					} else if (transitionTargets.length > 1) {
						editor.command.execute({
							command: new BatchCommand(
								transitionTargets.map(
									(item) =>
										new SetClipTransitionCommand({
											trackId: item.track.id,
											elementId: item.element.id,
											transitionType: effect.type,
										}),
								),
							),
						});
					} else {
						toast.info("Select a video or image clip to apply a transition.");
					}
					return;
				}

				if (visualTargets.length === 1) {
					editor.timeline.addClipEffect({
						trackId: firstVisual.track.id,
						elementId: firstVisual.element.id,
						effectType: effect.type,
					});
					setActiveTab({
						elementType: firstVisual.element.type,
						tabId: "effects",
					});
				} else {
					editor.command.execute({
						command: new BatchCommand(
							visualTargets.map(
								(item) =>
									new AddClipEffectCommand({
										trackId: item.track.id,
										elementId: item.element.id,
										effectType: effect.type,
									}),
							),
						),
					});
				}
				return;
			}
		}

		if (effect.isTransition) {
			toast.info("Select or drop onto a video/image clip to apply a transition.");
			return;
		}

		const currentTime = editor.playback.getCurrentTime();
		const element = buildEffectElement({
			effectType: effect.type,
			startTime: currentTime,
		});

		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect" },
			element,
		});
	}, [editor, effect.isTransition, effect.type, setActiveTab]);

	const preview = <EffectPreviewCanvas effectType={effect.type} />;

	return (
		<DraggableItem
			name={effect.name}
			preview={preview}
			dragData={{
				id: effect.type,
				name: effect.name,
				type: "effect",
				effectType: effect.type,
				targetElementTypes: EFFECT_TARGET_ELEMENT_TYPES,
			}}
			onAddToTimeline={handleAddToTimeline}
			aspectRatio={1}
			isRounded
			variant="card"
			containerClassName="w-full"
		/>
	);
}
