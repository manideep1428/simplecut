"use client";

import { useState } from "react";
import type { ParamDefinition, ParamValue, ParamValues } from "@/params";
import type { ClipTransition, Effect } from "@/effects/types";
import type { EffectElement, ImageElement, VideoElement, VisualElement } from "@/timeline";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import { useEditor } from "@/editor/use-editor";
import { BatchCommand } from "@/commands";
import {
	RemoveClipEffectCommand,
	RemoveClipTransitionCommand,
	SetClipTransitionCommand,
	ToggleClipEffectCommand,
} from "@/commands/timeline/element";
import { useElementPreview } from "@/timeline/hooks/use-element-preview";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { useKeyframedParamProperty } from "@/components/editor/panels/properties/hooks/use-keyframed-param-property";
import { buildEffectParamPath, resolveAnimationPathValueAtTime } from "@/animation";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
	SectionFields,
} from "@/components/section";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { Button } from "@/components/editor-ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Delete02Icon,
	ViewIcon,
	ViewOffSlashIcon,
	MagicWand05Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/utils/ui";
import { Separator } from "@/components/editor-ui/separator";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { mediaTimeFromSeconds } from "@/wasm";

export function StandaloneEffectTab({
	element,
	trackId,
}: {
	element: EffectElement;
	trackId: string;
}) {
	registerDefaultEffects();
	const { renderElement, previewUpdates, commit } = useElementPreview({
		trackId,
		elementId: element.id,
		fallback: element,
	});

	const effect: Effect = {
		id: element.id,
		type: element.effectType,
		params: element.params,
		enabled: true,
	};

	const previewParam = (key: string) => (value: number | string | boolean) => {
		previewUpdates({
			params: { ...(renderElement as EffectElement).params, [key]: value },
		});
	};

	return (
		<div className="flex flex-col h-full">
			<div className="border-b px-3.5 h-11 shrink-0 flex items-center">
				<SectionTitle>Effect</SectionTitle>
			</div>
			<EffectSection
				effect={effect}
				renderParams={(renderElement as EffectElement).params}
				previewParam={previewParam}
				onCommit={commit}
			/>
		</div>
	);
}

export function ClipEffectsTab({
	element,
	trackId,
	targets,
}: {
	element: VisualElement;
	trackId: string;
	targets?: Array<{ trackId: string; element: VisualElement }>;
}) {
	registerDefaultEffects();
	if (targets && targets.length > 1) {
		return <MultiClipEffectsTab targets={targets} />;
	}
	return <SingleClipEffectsTab element={element} trackId={trackId} />;
}

function MultiClipEffectsTab({
	targets,
}: {
	targets: Array<{ trackId: string; element: VisualElement }>;
}) {
	const editor = useEditor();
	const previewTracks = editor.timeline.getPreviewTracks();
	const getLiveElement = (target: { trackId: string; element: VisualElement }) => {
		if (!previewTracks) return target.element;
		const track = [...previewTracks.overlay, previewTracks.main].find(
			(t) => t.id === target.trackId,
		);
		const found = track?.elements.find((e) => e.id === target.element.id);
		return (found as VisualElement | undefined) ?? target.element;
	};

	const uniqueEffects: Array<{
		effect: Effect;
		matchCount: number;
	}> = [];
	const seenTypes = new Set<string>();
	for (const target of targets) {
		for (const ef of target.element.effects ?? []) {
			if (!effectsRegistry.has(ef.type) || seenTypes.has(ef.type)) continue;
			seenTypes.add(ef.type);
			const matchCount = targets.filter((candidate) =>
				(candidate.element.effects ?? []).some((e) => e.type === ef.type),
			).length;
			uniqueEffects.push({ effect: ef, matchCount });
		}
	}

	const mediaTargets = targets.filter(
		(t) => t.element.type === "video" || t.element.type === "image",
	);
	const firstTransition = mediaTargets
		.map((t) => (t.element as VideoElement | ImageElement).transitionIn)
		.find((tr): tr is ClipTransition => Boolean(tr && effectsRegistry.has(tr.type)));

	const previewSharedEffectParam =
		(effectType: string) =>
		(key: string) =>
		(value: ParamValue) => {
			editor.timeline.previewElements({
				updates: targets
					.filter((t) => (t.element.effects ?? []).some((e) => e.type === effectType))
					.map((t) => {
						const live = getLiveElement(t);
						return {
							trackId: t.trackId,
							elementId: t.element.id,
							updates: {
								effects: (live.effects ?? []).map((existing) =>
									existing.type !== effectType
										? existing
										: {
												...existing,
												params: { ...existing.params, [key]: value },
											},
								),
							},
						};
					}),
			});
		};

	const handleToggleType = (effectType: string) => {
		const cmds = targets.flatMap((t) =>
			(t.element.effects ?? [])
				.filter((e) => e.type === effectType)
				.map(
					(e) =>
						new ToggleClipEffectCommand({
							trackId: t.trackId,
							elementId: t.element.id,
							effectId: e.id,
						}),
				),
		);
		if (cmds.length === 1) editor.command.execute({ command: cmds[0]! });
		else if (cmds.length > 1) editor.command.execute({ command: new BatchCommand(cmds) });
	};

	const handleRemoveType = (effectType: string) => {
		const cmds = targets.flatMap((t) =>
			(t.element.effects ?? [])
				.filter((e) => e.type === effectType)
				.map(
					(e) =>
						new RemoveClipEffectCommand({
							trackId: t.trackId,
							elementId: t.element.id,
							effectId: e.id,
						}),
				),
		);
		if (cmds.length === 1) editor.command.execute({ command: cmds[0]! });
		else if (cmds.length > 1) editor.command.execute({ command: new BatchCommand(cmds) });
	};

	return (
		<div className="flex flex-col h-full">
			<div className="border-b px-3.5 h-11 shrink-0 flex items-center justify-between">
				<SectionTitle>Effects ({targets.length} clips)</SectionTitle>
			</div>

			{firstTransition && effectsRegistry.has(firstTransition.type) && (
				<TransitionInSection
					transitionIn={
						(getLiveElement(mediaTargets[0]!) as VideoElement | ImageElement)
							.transitionIn ?? firstTransition
					}
					onPreviewParam={(key, value) => {
						editor.timeline.previewElements({
							updates: mediaTargets
								.filter(
									(t) =>
										(t.element as VideoElement | ImageElement).transitionIn
											?.type === firstTransition.type,
								)
								.map((t) => {
									const liveTr =
										(getLiveElement(t) as VideoElement | ImageElement)
											.transitionIn ?? firstTransition;
									return {
										trackId: t.trackId,
										elementId: t.element.id,
										updates: {
											transitionIn: {
												...liveTr,
												duration:
													key === "duration" &&
													typeof value === "number" &&
													value > 0
														? mediaTimeFromSeconds({ seconds: value })
														: liveTr.duration,
												params: { ...liveTr.params, [key]: value },
											},
										},
									};
								}),
						});
					}}
					onCommit={() => editor.timeline.commitPreview()}
					onToggle={() => {
						const cmds = mediaTargets.map(
							(t) =>
								new SetClipTransitionCommand({
									trackId: t.trackId,
									elementId: t.element.id,
									transitionType: firstTransition.type,
									enabled: !firstTransition.enabled,
								}),
						);
						if (cmds.length > 0) {
							editor.command.execute({ command: new BatchCommand(cmds) });
						}
					}}
					onRemove={() => {
						const cmds = mediaTargets.map(
							(t) =>
								new RemoveClipTransitionCommand({
									trackId: t.trackId,
									elementId: t.element.id,
								}),
						);
						if (cmds.length > 0) {
							editor.command.execute({ command: new BatchCommand(cmds) });
						}
					}}
				/>
			)}

			{uniqueEffects.length === 0 && !firstTransition ? (
				<EmptyView />
			) : (
				<ul className="flex flex-col">
					{uniqueEffects.map(({ effect, matchCount }) => {
						const liveHost =
							targets.find((t) =>
								(t.element.effects ?? []).some((e) => e.type === effect.type),
							) ?? targets[0]!;
						const liveEffect =
							getLiveElement(liveHost).effects?.find(
								(e) => e.type === effect.type,
							) ?? effect;
						return (
							<li key={effect.type} className="list-none">
								<EffectSection
									effect={liveEffect}
									renderParams={liveEffect.params}
									sectionKeyOverride={`multi-fx:${effect.type}`}
									titleSuffix={
										matchCount < targets.length
											? `${matchCount}/${targets.length}`
											: undefined
									}
									previewParam={previewSharedEffectParam(effect.type)}
									onCommit={() => editor.timeline.commitPreview()}
									onToggle={() => handleToggleType(effect.type)}
									onRemove={() => handleRemoveType(effect.type)}
								/>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}

function SingleClipEffectsTab({
	element,
	trackId,
}: {
	element: VisualElement;
	trackId: string;
}) {
	registerDefaultEffects();
	const [dragIndex, setDragIndex] = useState<number | null>(null);
	const [dropIndex, setDropIndex] = useState<number | null>(null);
	const editor = useEditor();
	const { renderElement, previewUpdates, commit } = useElementPreview({
		trackId,
		elementId: element.id,
		fallback: element,
	});
	const { localTime, isPlayheadWithinElementRange } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
	});

	const effects: Effect[] = element.effects ?? [];
	const transitionIn: ClipTransition | undefined =
		element.type === "video" || element.type === "image"
			? ((renderElement as VideoElement | ImageElement).transitionIn ??
				element.transitionIn)
			: undefined;

	const getRenderParams = ({ effectId }: { effectId: string }): ParamValues => {
		return (
			(renderElement as VisualElement).effects?.find((ef) => ef.id === effectId)
				?.params ??
			effects.find((ef) => ef.id === effectId)?.params ??
			{}
		);
	};

	const buildPreviewParam =
		(effectId: string) =>
		(key: string) =>
		(value: number | string | boolean) => {
			const updatedEffects = (
				(renderElement as VisualElement).effects ?? []
			).map((existing) =>
				existing.id !== effectId
					? existing
					: { ...existing, params: { ...existing.params, [key]: value } },
			);
			previewUpdates({ effects: updatedEffects });
		};

	const handleDragStart = ({ index }: { index: number }) => setDragIndex(index);

	const handleDragOver = ({
		event,
		index,
	}: {
		event: React.DragEvent;
		index: number;
	}) => {
		event.preventDefault();
		if (index !== dropIndex) setDropIndex(index);
	};

	const handleDrop = ({ toIndex }: { toIndex: number }) => {
		if (dragIndex !== null && dragIndex !== toIndex) {
			editor.timeline.reorderClipEffects({
				trackId,
				elementId: element.id,
				fromIndex: dragIndex,
				toIndex,
			});
		}
		setDragIndex(null);
		setDropIndex(null);
	};

	const handleDragEnd = () => {
		setDragIndex(null);
		setDropIndex(null);
	};

	return (
		<div className="flex flex-col h-full">
			<div className="border-b px-3.5 h-11 shrink-0 flex items-center">
				<SectionTitle>Effects</SectionTitle>
			</div>

			{transitionIn && effectsRegistry.has(transitionIn.type) && (
				<TransitionInSection
					transitionIn={transitionIn}
					onPreviewParam={(key, value) => {
						const nextParams = { ...transitionIn.params, [key]: value };
						const nextDuration =
							key === "duration" && typeof value === "number" && value > 0
								? mediaTimeFromSeconds({ seconds: value })
								: transitionIn.duration;
						previewUpdates({
							transitionIn: {
								...transitionIn,
								duration: nextDuration,
								params: nextParams,
							},
						});
					}}
					onCommit={commit}
					onToggle={() =>
						editor.timeline.setClipTransition({
							trackId,
							elementId: element.id,
							transitionType: transitionIn.type,
							enabled: !transitionIn.enabled,
						})
					}
					onRemove={() =>
						editor.timeline.removeClipTransition({
							trackId,
							elementId: element.id,
						})
					}
				/>
			)}

			{effects.length === 0 && !transitionIn ? (
				<EmptyView />
			) : (
				<ul className="flex flex-col">
					{effects.map((effect, index) => {
						const resolvedDragIndex = dragIndex ?? -1;
						const isDragging = dragIndex === index;
						const isDropTarget =
							dropIndex === index && dragIndex !== null && dragIndex !== index;
						const showTopDropIndicator =
							isDropTarget && index < resolvedDragIndex;
						const showBottomDropIndicator =
							isDropTarget && index > resolvedDragIndex;

						return (
							<li
								key={effect.id}
								draggable
								onDragStart={() => handleDragStart({ index })}
								onDragOver={(event) => handleDragOver({ event, index })}
								onDrop={() => handleDrop({ toIndex: index })}
								onDragEnd={handleDragEnd}
								className={cn(
									"group list-none",
									isDragging && "opacity-40",
									showTopDropIndicator && "border-t-2 border-primary-strong",
									showBottomDropIndicator && "border-b-2 border-primary-strong",
								)}
							>
								<EffectSection
									effect={effect}
									renderParams={getRenderParams({ effectId: effect.id })}
									previewParam={buildPreviewParam(effect.id)}
									onCommit={commit}
									keyframeContext={{
										trackId,
										elementId: element.id,
										element,
										localTime,
										isPlayheadWithinElementRange,
									}}
									onToggle={() =>
										editor.timeline.toggleClipEffect({
											trackId,
											elementId: element.id,
											effectId: effect.id,
										})
									}
									onRemove={() =>
										editor.timeline.removeClipEffect({
											trackId,
											elementId: element.id,
											effectId: effect.id,
										})
									}
								/>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}

function TransitionInSection({
	transitionIn,
	onPreviewParam,
	onCommit,
	onToggle,
	onRemove,
}: {
	transitionIn: ClipTransition;
	onPreviewParam: (key: string, value: ParamValue) => void;
	onCommit: () => void;
	onToggle: () => void;
	onRemove: () => void;
}) {
	const definition = effectsRegistry.get(transitionIn.type);
	return (
		<Section sectionKey={`clip-transition:${transitionIn.id}`} showTopBorder={false}>
			<SectionHeader
				trailing={
					<div className="flex items-center gap-1">
						<Button
							variant={transitionIn.enabled ? "secondary" : "ghost"}
							size="icon"
							aria-label={`Toggle ${definition.name}`}
							onClick={onToggle}
						>
							<HugeiconsIcon
								icon={transitionIn.enabled ? ViewIcon : ViewOffSlashIcon}
							/>
						</Button>
						<Button
							variant="ghost"
							size="icon"
							aria-label={`Remove ${definition.name}`}
							onClick={onRemove}
						>
							<HugeiconsIcon icon={Delete02Icon} />
						</Button>
					</div>
				}
			>
				<SectionTitle
					className={cn(!transitionIn.enabled && "text-muted-foreground")}
				>
					Transition: {definition.name}
				</SectionTitle>
			</SectionHeader>
			<SectionContent className={cn("p-0", !transitionIn.enabled && "opacity-50")}>
				<SectionFields>
					{definition.params.map((param) => (
						<div key={param.key} className="flex flex-col gap-3.5">
							<div className="px-4">
								<PropertyParamField
									param={param}
									value={transitionIn.params[param.key] ?? param.default}
									onPreview={(v) => onPreviewParam(param.key, v)}
									onCommit={onCommit}
								/>
							</div>
							<Separator />
						</div>
					))}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

function EmptyView() {
	const setActiveTab = useAssetsPanelStore((s) => s.setActiveTab);

	return (
		<div className="flex flex-col h-full items-center justify-center gap-4 text-center">
			<HugeiconsIcon
				icon={MagicWand05Icon}
				className="size-10 text-muted-foreground"
				strokeWidth={1}
			/>
			<div className="flex flex-col gap-2">
				<h3 className="font-medium text-foreground">No effects</h3>
				<p className="text-muted-foreground text-sm text-balance max-w-44">
					Add effects to this layer from the Assets panel.
				</p>
			</div>
			<Button
				variant="default"
				size="sm"
				className="text-black"
				onClick={() => setActiveTab("effects")}
			>
				Open effects
			</Button>
		</div>
	);
}

interface ClipEffectKeyframeContext {
	trackId: string;
	elementId: string;
	element: VisualElement;
	localTime: ReturnType<typeof useElementPlayhead>["localTime"];
	isPlayheadWithinElementRange: boolean;
}

function KeyframedEffectParamField({
	param,
	effect,
	baseValue,
	ctx,
}: {
	param: ParamDefinition;
	effect: Effect;
	baseValue: ParamValue;
	ctx: ClipEffectKeyframeContext;
}) {
	const propertyPath = buildEffectParamPath({
		effectId: effect.id,
		paramKey: param.key,
	});
	const resolvedValue = resolveAnimationPathValueAtTime({
		animations: ctx.element.animations,
		propertyPath,
		localTime: ctx.localTime,
		fallbackValue: baseValue,
	});
	const keyframed = useKeyframedParamProperty({
		param,
		trackId: ctx.trackId,
		elementId: ctx.elementId,
		animations: ctx.element.animations,
		propertyPath,
		localTime: ctx.localTime,
		isPlayheadWithinElementRange: ctx.isPlayheadWithinElementRange,
		resolvedValue,
		buildBaseUpdates: ({ value }) => ({
			effects: (ctx.element.effects ?? []).map((existing) =>
				existing.id !== effect.id
					? existing
					: { ...existing, params: { ...existing.params, [param.key]: value } },
			),
		}),
	});

	return (
		<PropertyParamField
			param={param}
			value={resolvedValue}
			onPreview={keyframed.onPreview}
			onCommit={keyframed.onCommit}
			keyframe={{
				isActive: keyframed.isKeyframedAtTime,
				isDisabled: !ctx.isPlayheadWithinElementRange,
				onToggle: keyframed.toggleKeyframe,
			}}
		/>
	);
}

function EffectSection({
	effect,
	renderParams,
	previewParam,
	onCommit,
	keyframeContext,
	onToggle,
	onRemove,
	sectionKeyOverride,
	titleSuffix,
}: {
	effect: Effect;
	renderParams: ParamValues;
	previewParam: (key: string) => (value: number | string | boolean) => void;
	onCommit: () => void;
	keyframeContext?: ClipEffectKeyframeContext;
	onToggle?: () => void;
	onRemove?: () => void;
	sectionKeyOverride?: string;
	titleSuffix?: string;
}) {
	const definition = effectsRegistry.get(effect.type);

	return (
		<Section
			sectionKey={
				sectionKeyOverride ?? (onToggle ? `clip-effect:${effect.id}` : undefined)
			}
			showTopBorder={false}
		>
			<SectionHeader
				className={cn(onToggle && "cursor-move")}
				trailing={
					onToggle && (
						<div className="flex items-center gap-1">
							<Button
								variant={effect.enabled ? "secondary" : "ghost"}
								size="icon"
								aria-label={`Toggle ${definition.name}`}
								onClick={onToggle}
							>
								<HugeiconsIcon
									icon={effect.enabled ? ViewIcon : ViewOffSlashIcon}
								/>
							</Button>
							<Button
								variant="ghost"
								size="icon"
								aria-label={`Remove ${definition.name}`}
								onClick={onRemove}
							>
								<HugeiconsIcon icon={Delete02Icon} />
							</Button>
						</div>
					)
				}
			>
				<SectionTitle
					className={cn(onToggle && !effect.enabled && "text-muted-foreground")}
				>
					{definition.name}
					{titleSuffix ? (
						<span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
							({titleSuffix})
						</span>
					) : null}
				</SectionTitle>
			</SectionHeader>
			<SectionContent
				className={cn("p-0", onToggle && !effect.enabled && "opacity-50")}
			>
				<SectionFields>
					{definition.params.map((param) => (
						<div key={param.key} className="flex flex-col gap-3.5">
							<div className="px-4">
								{keyframeContext ? (
									<KeyframedEffectParamField
										param={param}
										effect={effect}
										baseValue={renderParams[param.key] ?? param.default}
										ctx={keyframeContext}
									/>
								) : (
									<PropertyParamField
										param={param}
										value={renderParams[param.key] ?? param.default}
										onPreview={previewParam(param.key)}
										onCommit={onCommit}
									/>
								)}
							</div>
							<Separator />
						</div>
					))}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}
