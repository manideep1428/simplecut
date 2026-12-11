"use client";

import { AudioLines, Settings2 } from "lucide-react";
import { ScrollArea } from "@/components/editor-ui/scroll-area";
import { Button } from "@/components/editor-ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/editor-ui/select";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/editor-ui/tooltip";
import { useEditor } from "@/editor/use-editor";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import { usePropertiesStore } from "./stores/properties-store";
import {
	getMultiPropertiesConfig,
	getPropertiesConfig,
	type PropertiesTabDef,
} from "./registry";
import type { SelectionScope } from "./multi-selection";
import { cn } from "@/utils/ui";
import { EmptyView } from "./empty-view";
import { PropertiesSoundEffectsTab } from "@/sound-effects/components/properties-sound-effects-tab";
import {
	isEditLockedByUpload,
	useMediaUploadStore,
} from "@/media/upload-store";

function PropertiesTabRail({
	tabs,
	activeTabId,
	onSelectTab,
}: {
	tabs: PropertiesTabDef[];
	activeTabId: string;
	onSelectTab: (tabId: string) => void;
}) {
	return (
		<TooltipProvider delayDuration={0}>
			<div className="flex shrink-0 flex-col gap-0.5 border-r p-1 scrollbar-hidden overflow-y-auto">
				{tabs.map((tab) => (
					<Tooltip key={tab.id}>
						<TooltipTrigger asChild>
							<Button
								variant={tab.id === activeTabId ? "secondary" : "ghost"}
								size="icon"
								onClick={() => onSelectTab(tab.id)}
								aria-label={tab.label}
								className={cn(
									"shrink-0",
									"h-8 w-8",
									tab.id !== activeTabId && "text-muted-foreground",
								)}
							>
								{tab.icon}
							</Button>
						</TooltipTrigger>
						<TooltipContent side="right">{tab.label}</TooltipContent>
					</Tooltip>
				))}
			</div>
		</TooltipProvider>
	);
}

export function PropertiesPanel() {
	const editor = useEditor();
	const activeProjectId = useEditor(
		(e) => e.project.getActiveOrNull()?.metadata.id,
	);
	const isEditLocked = useMediaUploadStore((s) =>
		isEditLockedByUpload(s.tasks, activeProjectId),
	);
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	useEditor((e) => e.media.getAssets());
	const { selectedElements } = useElementSelection();
	const {
		activeTabPerType,
		setActiveTab,
		multiScope,
		setMultiScope,
		focusedElementId,
		setFocusedElementId,
	} = usePropertiesStore();

	if (selectedElements.length === 0) {
		const systemTabs: PropertiesTabDef[] = [
			{
				id: "system",
				label: "System Properties",
				icon: <Settings2 className="size-4" />,
				content: () => (
					<EmptyView
						onOpenSoundEffects={() =>
							setActiveTab({ elementType: "system", tabId: "sound-effects" })
						}
					/>
				),
			},
			{
				id: "sound-effects",
				label: "Sound Effects",
				icon: <AudioLines className="size-4" />,
				content: () => <PropertiesSoundEffectsTab />,
			},
		];
		const activeSystemTabId =
			activeTabPerType["system"] === "sound-effects" ? "sound-effects" : "system";
		const activeSystemTab =
			systemTabs.find((tab) => tab.id === activeSystemTabId) ?? systemTabs[0]!;

		return (
			<div className="panel bg-background flex h-full min-w-0 overflow-hidden rounded-sm border">
				<PropertiesTabRail
					tabs={systemTabs}
					activeTabId={activeSystemTab.id}
					onSelectTab={(tabId) =>
						setActiveTab({ elementType: "system", tabId })
					}
				/>
				<div
					className={cn(
						"flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
						isEditLocked && "pointer-events-none opacity-55",
					)}
				>
					{activeSystemTab.content({ trackId: "system" })}
				</div>
			</div>
		);
	}

	const mediaAssets = editor.media.getAssets();
	const elementsWithTracks = editor.timeline.getElementsWithTracks({
		elements: selectedElements,
	});

	if (elementsWithTracks.length === 0) return null;

	// Single selection: identical fast path
	if (elementsWithTracks.length === 1) {
		const { element, track } = elementsWithTracks[0]!;
		const config = getPropertiesConfig({ element, mediaAssets });
		const visibleTabs = config.tabs;

		const storedTabId = activeTabPerType[element.type];
		const isStoredTabVisible = visibleTabs.some((t) => t.id === storedTabId);
		const activeTabId = isStoredTabVisible ? storedTabId : config.defaultTab;
		const activeTab =
			visibleTabs.find((t) => t.id === activeTabId) ?? visibleTabs[0];

		if (!activeTab) return null;

		return (
			<div className="panel bg-background flex h-full min-w-0 overflow-hidden rounded-sm border">
				<PropertiesTabRail
					tabs={visibleTabs}
					activeTabId={activeTab.id}
					onSelectTab={(tabId) =>
						setActiveTab({ elementType: element.type, tabId })
					}
				/>
				{activeTab.id === "sound-effects" ? (
					<div
						className={cn(
							"flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
							isEditLocked && "pointer-events-none opacity-55",
						)}
					>
						{activeTab.content({ trackId: track.id })}
					</div>
				) : (
					<ScrollArea
						className={cn(
							"min-w-0 flex-1 scrollbar-hidden",
							isEditLocked && "pointer-events-none opacity-55",
						)}
					>
						{activeTab.content({ trackId: track.id })}
					</ScrollArea>
				)}
			</div>
		);
	}

	// Multi-selection: batch edit all/scope or focus a single element differently
	const focusedMatch = focusedElementId
		? elementsWithTracks.find(({ element }) => element.id === focusedElementId)
		: undefined;

	const { classified, config: multiConfig } = getMultiPropertiesConfig({
		elementsWithTracks,
		mediaAssets,
		scope: multiScope,
	});

	const effectiveConfig = focusedMatch
		? getPropertiesConfig({ element: focusedMatch.element, mediaAssets })
		: multiConfig;
	const visibleTabs = effectiveConfig.tabs;
	const scopeBucketKey = focusedMatch
		? focusedMatch.element.type
		: `multi:${classified.hasMedia ? "media" : "text"}`;
	const storedTabId = activeTabPerType[scopeBucketKey];
	const isStoredTabVisible = visibleTabs.some((t) => t.id === storedTabId);
	const activeTabId = isStoredTabVisible
		? storedTabId
		: effectiveConfig.defaultTab;
	const activeTab =
		visibleTabs.find((t) => t.id === activeTabId) ?? visibleTabs[0];

	if (!activeTab) return null;

	const availableScopes: Array<{ id: SelectionScope; label: string }> = [
		{ id: "all", label: `All (${elementsWithTracks.length})` },
		...(classified.hasMedia && classified.hasText
			? [
					{ id: "media" as const, label: `Media (${classified.media.length})` },
					{ id: "text" as const, label: `Text (${classified.text.length})` },
				]
			: []),
	];

	return (
		<div className="panel bg-background flex h-full min-w-0 overflow-hidden rounded-sm border">
			<PropertiesTabRail
				tabs={visibleTabs}
				activeTabId={activeTab.id}
				onSelectTab={(tabId) =>
					setActiveTab({ elementType: scopeBucketKey, tabId })
				}
			/>

			<div className="flex min-w-0 flex-1 flex-col overflow-hidden">
				<div
					data-testid="multi-selection-header"
					className="flex flex-col gap-2 border-b bg-muted/20 px-3 py-2.5 shrink-0"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="truncate text-[11px] font-medium text-foreground">
							{classified.summaryLabel}
						</span>
						{focusedMatch && (
							<button
								type="button"
								onClick={() => setFocusedElementId({ elementId: null })}
								className="text-[11px] text-primary hover:underline shrink-0 cursor-pointer"
							>
								Edit all
							</button>
						)}
					</div>

					{availableScopes.length > 1 && !focusedMatch && (
						<div className="flex flex-wrap gap-1">
							{availableScopes.map((item) => (
								<button
									key={item.id}
									type="button"
									onClick={() => setMultiScope({ scope: item.id })}
									className={cn(
										"rounded px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
										multiScope === item.id
											? "bg-primary text-black"
											: "bg-accent text-muted-foreground hover:text-foreground",
									)}
								>
									{item.label}
								</button>
							))}
						</div>
					)}

					<Select
						value={focusedMatch ? focusedMatch.element.id : "__all__"}
						onValueChange={(value) =>
							setFocusedElementId({
								elementId: value === "__all__" ? null : value,
							})
						}
					>
						<SelectTrigger
							className="h-7 text-xs"
							aria-label="Edit target"
							data-testid="multi-focus-select"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="__all__">
								All selected ({elementsWithTracks.length})
							</SelectItem>
							{elementsWithTracks.map(({ element }, index) => (
								<SelectItem key={element.id} value={element.id}>
									#{index + 1} · {element.type.toUpperCase()} ·{" "}
									{element.name || element.id.slice(0, 8)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>

				{activeTab.id === "sound-effects" ? (
					<div
						className={cn(
							"flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
							isEditLocked && "pointer-events-none opacity-55",
						)}
					>
						{activeTab.content({
							trackId: focusedMatch
								? focusedMatch.track.id
								: elementsWithTracks[0]!.track.id,
						})}
					</div>
				) : (
					<ScrollArea
						className={cn(
							"min-w-0 flex-1 scrollbar-hidden",
							isEditLocked && "pointer-events-none opacity-55",
						)}
					>
						{activeTab.content({
							trackId: focusedMatch
								? focusedMatch.track.id
								: elementsWithTracks[0]!.track.id,
						})}
					</ScrollArea>
				)}
			</div>
		</div>
	);
}
