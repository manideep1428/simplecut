"use client";

import { bavkFetch } from "@/lib/bavk-client";
import { useState, useEffect, useRef } from "react";
import { useEditor } from "@/editor/use-editor";
import { formatTimecode } from "opencut-wasm";
import { invokeAction } from "@/actions";
import { EditableTimecode } from "@/components/editable-timecode";
import { Button } from "@/components/editor-ui/button";
import {
	FullScreenIcon,
	PauseIcon,
	PlayIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Separator } from "@/components/editor-ui/separator";
import {
	Select,
	SelectTrigger,
	SelectContent,
	SelectItem,
	SelectSeparator,
} from "@/components/editor-ui/select";
import { dimensionToAspectRatio } from "@/utils/geometry";
import {
	DEFAULT_CANVAS_SIZE,
	PREVIEW_ASPECT_RATIO_PRESETS,
} from "@/canvas/sizes";
import type { TCanvasSize } from "@/project/types";
import { usePreviewViewport } from "./preview-viewport";
import { GridPopover } from "./guide-popover";
import { usePreviewStore } from "@/preview/preview-store";
import { GeminiPickButton } from "@/gemini/components/gemini-pick-button";
import {
	fetchProxyAsFile,
	usePreviewQualityStore,
	type PreviewQualityMode,
} from "@/captions/proxy-cache";
import { toast } from "sonner";
import type { MediaTime } from "@/wasm";
import {
	isEditLockedByUpload,
	useMediaUploadStore,
} from "@/media/upload-store";

export function PreviewToolbar({
	onToggleFullscreen,
}: {
	onToggleFullscreen: () => void;
}) {
	return (
		<div className="@container w-full min-w-0">
			<div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 pt-3 pb-2.5 @[560px]:grid @[560px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @[560px]:px-5 @[560px]:pt-5 @[560px]:pb-3">
				<div className="min-w-0 shrink-0">
					<TimecodeDisplay />
				</div>
				<div className="shrink-0 @[560px]:justify-self-center">
					<PlayPauseButton />
				</div>
				<div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 @[560px]:ml-0 @[560px]:justify-self-end @[560px]:gap-2.5">
					<ZoomSelect />
					<PreviewQualitySelect />
					<Separator orientation="vertical" className="hidden h-4 @[310px]:block" />
					<GeminiPickButton />
					{/* v0.4.0 */}
					{/* <GridPopover>
						<Button
							variant={activeGuideDefinition ? "secondary" : "text"}
							size="icon"
						>
							{activeGuideDefinition ? (
								activeGuideDefinition.renderTriggerIcon()
							) : (
								<HugeiconsIcon icon={GridTableIcon} />
							)}
						</Button>
					</GridPopover> */}
					<Button
						variant="text"
						size="icon"
						onClick={onToggleFullscreen}
						aria-label="Toggle fullscreen"
					>
						<HugeiconsIcon icon={FullScreenIcon} />
					</Button>
				</div>
			</div>
		</div>
	);
}

function TimecodeDisplay() {
	const editor = useEditor();
	const totalDuration = useEditor((e) => e.timeline.getTotalDuration());
	const fps = useEditor((e) => e.project.getActive().settings.fps);
	const [currentTime, setCurrentTime] = useState<MediaTime>(() =>
		editor.playback.getCurrentTime(),
	);

	useEffect(() => {
		const unsubscribeUpdate = editor.playback.onUpdate(setCurrentTime);
		const unsubscribeSeek = editor.playback.onSeek(setCurrentTime);
		return () => {
			unsubscribeUpdate();
			unsubscribeSeek();
		};
	}, [editor.playback]);

	return (
		<div className="flex max-w-full flex-wrap items-center whitespace-nowrap">
			<EditableTimecode
				time={currentTime}
				duration={totalDuration}
				format="HH:MM:SS:FF"
				fps={fps}
				onTimeChange={({ time }) => editor.playback.seek({ time })}
				className="mx-0 text-center text-[11px] @[230px]:text-xs"
			/>
			<span className="text-muted-foreground px-1 font-mono text-[11px] @[230px]:px-1.5 @[230px]:text-xs">/</span>
			<span className="text-muted-foreground font-mono text-[11px] tabular-nums @[230px]:text-xs">
				{formatTimecode({
					time: totalDuration,
					format: "HH:MM:SS:FF",
					rate: fps,
				})}
			</span>
		</div>
	);
}

function areSizesEqual(a: TCanvasSize | null | undefined, b: TCanvasSize | null | undefined) {
	if (!a || !b) return false;
	return a.width === b.width && a.height === b.height;
}

function ZoomSelect() {
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActiveOrNull());
	const isEditLocked = useMediaUploadStore((s) =>
		isEditLockedByUpload(s.tasks, activeProject?.metadata.id),
	);
	const canvasSize = activeProject?.settings.canvasSize ?? DEFAULT_CANVAS_SIZE;
	const originalCanvasSize = activeProject?.settings.originalCanvasSize ?? null;
	const { isAtFit, fitToScreen } = usePreviewViewport();

	const [selectedOption, setSelectedOption] = useState<string>(() => {
		if (!originalCanvasSize || areSizesEqual(originalCanvasSize, canvasSize)) {
			return "fit";
		}
		const ratio = dimensionToAspectRatio(canvasSize);
		return (
			PREVIEW_ASPECT_RATIO_PRESETS.find((preset) => preset.label === ratio)
				?.label ?? "fit"
		);
	});
	const lastAppliedSizeRef = useRef<TCanvasSize | null>(null);
	const prevCanvasSizeRef = useRef<TCanvasSize>(canvasSize);

	useEffect(() => {
		const prevSize = prevCanvasSizeRef.current;
		prevCanvasSizeRef.current = canvasSize;

		if (areSizesEqual(prevSize, canvasSize)) {
			return;
		}

		if (areSizesEqual(lastAppliedSizeRef.current, canvasSize)) {
			lastAppliedSizeRef.current = null;
			return;
		}

		if (areSizesEqual(originalCanvasSize, canvasSize)) {
			setSelectedOption("fit");
			return;
		}

		const ratio = dimensionToAspectRatio(canvasSize);
		const matched = PREVIEW_ASPECT_RATIO_PRESETS.find(
			(preset) => preset.label === ratio,
		);
		if (matched) {
			setSelectedOption(matched.label);
		} else {
			setSelectedOption("fit");
		}
	}, [canvasSize, originalCanvasSize]);

	const displayLabel = selectedOption === "fit" ? "Fit" : selectedOption;

	const onValueChange = (value: string) => {
		if (value === "fit") {
			setSelectedOption("fit");
			const fitTargetSize = originalCanvasSize ?? DEFAULT_CANVAS_SIZE;
			if (!areSizesEqual(fitTargetSize, canvasSize)) {
				lastAppliedSizeRef.current = fitTargetSize;
				editor.project.updateSettings({
					settings: {
						canvasSize: fitTargetSize,
						canvasSizeMode: "preset",
					},
				});
			}
			fitToScreen();
			return;
		}

		const preset = PREVIEW_ASPECT_RATIO_PRESETS.find(
			(item) => item.label === value,
		);
		if (!preset) return;

		setSelectedOption(preset.label);
		if (!areSizesEqual(preset.canvasSize, canvasSize)) {
			lastAppliedSizeRef.current = preset.canvasSize;
			editor.project.updateSettings({
				settings: {
					canvasSize: preset.canvasSize,
					canvasSizeMode: "preset",
				},
			});
		}
		fitToScreen();
	};

	return (
		<Select
			value={isAtFit ? selectedOption : ""}
			onValueChange={onValueChange}
			disabled={isEditLocked}
		>
			<SelectTrigger className="h-7 shrink-0 text-xs tabular-nums">{displayLabel}</SelectTrigger>
			<SelectContent>
				<SelectItem value="fit">Fit</SelectItem>
				<SelectSeparator />
				{PREVIEW_ASPECT_RATIO_PRESETS.map((preset) => (
					<SelectItem key={preset.label} value={preset.label}>
						{preset.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function PreviewQualitySelect() {
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActive()?.metadata.id);
	const quality = usePreviewQualityStore((s) => s.quality);
	const isGenerating720p = usePreviewQualityStore((s) => s.isGenerating720p);
	const setQuality = usePreviewQualityStore((s) => s.setQuality);
	const setGenerating720p = usePreviewQualityStore((s) => s.setGenerating720p);

	const label =
		isGenerating720p
			? "720p..."
			: quality === "auto"
				? "Proxy"
				: quality === "720p"
					? "720p"
					: "Original";

	const handleQualityChange = async (value: string) => {
		const next = value as PreviewQualityMode;
		if (next !== "720p") {
			setQuality(next);
			return;
		}

		setQuality("720p");
		const assets = editor.media.getAssets().filter((a) => a.type === "video");
		const needs720p = assets.filter((a) => a.storageKey && !a.proxy720Url);
		if (needs720p.length === 0 || !projectId) return;

		setGenerating720p(true);
		try {
			for (const asset of needs720p) {
				const res = await bavkFetch("/api/media/proxy-720p", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						projectId,
						mediaId: asset.id,
						filename: asset.name,
						objectKey: asset.storageKey,
					}),
				});
				if (res.ok) {
					const data = (await res.json()) as { proxy720Url?: string };
					if (data.proxy720Url) {
						asset.proxy720Url = data.proxy720Url;
						await fetchProxyAsFile({
							url: data.proxy720Url,
							filename: `proxy_720p_${asset.name}`,
						});
					}
				}
			}
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Could not generate 720p proxy",
			);
		} finally {
			setGenerating720p(false);
		}
	};

	return (
		<Select value={quality} onValueChange={handleQualityChange}>
			<SelectTrigger className="h-7 shrink-0 text-xs">{label}</SelectTrigger>
			<SelectContent>
				<SelectItem value="auto">Proxy (480p)</SelectItem>
				<SelectItem value="720p">720p HD (on demand)</SelectItem>
				<SelectItem value="original">Original quality</SelectItem>
			</SelectContent>
		</Select>
	);
}

function PlayPauseButton() {
	const isPlaying = useEditor((e) => e.playback.getIsPlaying());

	return (
		<Button
			variant="text"
			size="icon"
			onClick={() => invokeAction("toggle-play")}
		>
			<HugeiconsIcon icon={isPlaying ? PauseIcon : PlayIcon} />
		</Button>
	);
}
