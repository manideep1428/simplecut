"use client";

import { useCallback, useEffect } from "react";
import { MessageScrollerProvider } from "@/components/ui/message-scroller";
import { EditorCore } from "@/core";
import { BatchCommand } from "@/commands";
import { AddMediaAssetCommand } from "@/commands/media";
import { InsertElementCommand } from "@/commands/timeline";
import { processMediaAssets } from "@/media/processing";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { useFileUpload } from "@/media/use-file-upload";
import { attachMedia, syncChatProject } from "@/gemini/chat-actions";
import { useGeminiChatStore } from "@/gemini/chat-store";
import { mediaTimeFromSeconds } from "@/wasm";
import { cn } from "@/utils/ui";
import {
	GeminiChatThread,
	GeminiFullpageHeroHeader,
} from "./gemini-chat-thread";
import { GeminiPromptInput } from "./gemini-prompt-input";

async function addFilesToProjectTimelineIfNeeded({
	files,
}: {
	files: File[];
}): Promise<void> {
	try {
		const editor = EditorCore.getInstance();
		const project = editor.project.getActiveOrNull();
		if (!project) return;
		const existingAssets = editor.media.getAssets();
		const missingFiles = files.filter(
			(f) => !existingAssets.some((a) => a.name === f.name && a.file.size === f.size),
		);
		if (missingFiles.length === 0) return;

		const processed = await processMediaAssets({ files: missingFiles });
		const currentScene = editor.scenes.getActiveSceneOrNull();
		let nextStartTime = editor.timeline.getTotalDuration();
		if (currentScene && currentScene.tracks.main.elements.length === 0) {
			nextStartTime = mediaTimeFromSeconds({ seconds: 0 });
		}

		for (const asset of processed) {
			const addMediaCmd = new AddMediaAssetCommand({
				projectId: project.metadata.id,
				asset,
			});
			const assetId = addMediaCmd.getAssetId();
			const duration =
				asset.duration != null
					? mediaTimeFromSeconds({ seconds: asset.duration })
					: DEFAULT_NEW_ELEMENT_DURATION;
			const trackType = asset.type === "audio" ? "audio" : "video";
			const element = buildElementFromMedia({
				mediaId: assetId,
				mediaType: asset.type,
				name: asset.name,
				duration,
				startTime: nextStartTime,
				buffer:
					asset.type === "audio"
						? new AudioBuffer({ length: 1, sampleRate: 44100 })
						: undefined,
			});
			const insertCmd = new InsertElementCommand({
				element,
				placement: { mode: "auto", trackType },
			});
			editor.command.execute({
				command: new BatchCommand([addMediaCmd, insertCmd]),
			});
			nextStartTime = mediaTimeFromSeconds({
				seconds:
					(asset.duration ?? 5) +
					Number(nextStartTime) / 1_000_000,
			});
		}
	} catch (err) {
		console.warn("[GeminiChatSurface] Could not insert file to project timeline:", err);
	}
}

export function GeminiChatSurface({
	projectId,
	variant = "sidebar",
}: {
	projectId: string;
	variant?: "sidebar" | "fullpage";
}) {
	const handleFilesSelected = useCallback(
		(files: File[]) => {
			if (variant === "fullpage") {
				void addFilesToProjectTimelineIfNeeded({ files });
			}
			void attachMedia({
				sources: files.map((file) => ({ type: "file" as const, file })),
			});
		},
		[variant],
	);

	const { isDragOver, dragProps, openFilePicker, fileInputProps } =
		useFileUpload({
			accept: "video/*,audio/*,image/png,image/jpeg,image/webp,image/heic,image/heif",
			multiple: true,
			onFilesSelected: handleFilesSelected,
		});

	const hasMessages = useGeminiChatStore((state) => state.messages.length > 0);

	useEffect(() => {
		syncChatProject({ projectId });
	}, [projectId]);

	const isFullpage = variant === "fullpage";
	const showCenteredEmptyHero = isFullpage && !hasMessages;

	return (
		<MessageScrollerProvider autoScroll>
			<div
				className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden"
				{...dragProps}
			>
				<input {...fileInputProps} />
				{showCenteredEmptyHero ? (
					<div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-16 pt-6">
						<div className="w-full max-w-3xl">
							<GeminiFullpageHeroHeader />
							<GeminiPromptInput
								onUploadFromComputer={openFilePicker}
								variant="fullpage"
							/>
						</div>
					</div>
				) : (
					<>
						<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
							<GeminiChatThread variant={variant} />
						</div>
						<div
							className={cn(
								"shrink-0 w-full",
								isFullpage
									? "mx-auto max-w-3xl px-4 pt-2 pb-5"
									: "px-3 pt-0 pb-3",
							)}
						>
							<GeminiPromptInput
								onUploadFromComputer={openFilePicker}
								variant={variant}
							/>
						</div>
					</>
				)}
				<div
					aria-hidden={!isDragOver}
					className={cn(
						"pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-background/90 text-sm font-medium opacity-0 transition-opacity backdrop-blur-xs",
						isDragOver && "opacity-100",
					)}
				>
					Drop videos, audio or photos to attach
				</div>
			</div>
		</MessageScrollerProvider>
	);
}
