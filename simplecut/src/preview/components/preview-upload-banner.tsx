"use client";

import { useMemo } from "react";
import { AlertCircle, CheckCircle2, CloudUpload, Lock, RotateCcw, X } from "lucide-react";
import { useEditor } from "@/editor/use-editor";
import { Button } from "@/components/editor-ui/button";
import { Progress } from "@/components/editor-ui/progress";
import { Spinner } from "@/components/editor-ui/spinner";
import { retryVideoUpload } from "@/media/bunny-upload";
import {
	getProjectUploadTasks,
	isUploadBlockingStage,
	useMediaUploadStore,
} from "@/media/upload-store";

export function PreviewUploadBanner() {
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id);
	const tasksMap = useMediaUploadStore((s) => s.tasks);
	const removeTask = useMediaUploadStore((s) => s.removeTask);

	const tasks = useMemo(
		() => getProjectUploadTasks(tasksMap, projectId),
		[tasksMap, projectId],
	);

	if (tasks.length === 0) {
		return null;
	}

	const primary = tasks[0]!;
	const isBlocking = isUploadBlockingStage(primary.stage);
	const isError = primary.stage === "error";
	const isReady = primary.stage === "ready";
	const providerLabel =
		primary.storageProvider === "bunny"
			? "Bunny CDN"
			: primary.storageProvider === "local"
				? "Cloud CDN"
				: "Bunny CDN";

	const stageDescription = isError
		? primary.error || "Upload failed"
		: isReady
			? `Uploaded to ${providerLabel} & saved to Convex — Editing enabled`
			: primary.stage === "saving"
				? `Saving ${providerLabel} URL to Convex…`
				: primary.stage === "preparing"
					? "Preparing video for Bunny CDN upload…"
					: `Uploading to ${providerLabel}… Editing unlocks when finished`;

	return (
		<div
			role="status"
			aria-live="polite"
			data-testid="preview-upload-banner"
			data-upload-stage={primary.stage}
			className={
				isError
					? "border-destructive/40 bg-destructive/10 text-foreground flex w-full shrink-0 flex-col gap-1.5 border-b px-3 py-2"
					: isReady
						? "border-primary/40 bg-primary/10 text-foreground flex w-full shrink-0 flex-col gap-1.5 border-b px-3 py-2"
						: "border-primary/35 bg-primary/10 text-foreground flex w-full shrink-0 flex-col gap-1.5 border-b px-3 py-2"
			}
		>
			<div className="flex min-w-0 items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-2">
					{isError ? (
						<AlertCircle className="text-destructive size-4 shrink-0" />
					) : isReady ? (
						<CheckCircle2 className="text-primary size-4 shrink-0" />
					) : (
						<Spinner className="text-primary size-4 shrink-0" />
					)}
					<div className="flex min-w-0 flex-col">
						<div className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
							<CloudUpload className="size-3.5 shrink-0 opacity-80" />
							<span className="truncate">{primary.filename}</span>
							{tasks.length > 1 && (
								<span className="text-muted-foreground shrink-0 text-[11px]">
									+{tasks.length - 1} more
								</span>
							)}
						</div>
						<span className="text-muted-foreground truncate text-[11px]">
							{stageDescription}
						</span>
					</div>
				</div>

				<div className="flex shrink-0 items-center gap-1.5">
					{isBlocking && (
						<span className="bg-background/80 text-foreground border-border inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums">
							<Lock className="size-3 text-amber-500" />
							{primary.progress}%
						</span>
					)}
					{isError && (
						<>
							<Button
								type="button"
								size="sm"
								variant="secondary"
								className="h-6 gap-1 px-2 text-[11px]"
								onClick={() => {
									if (primary.mediaId) {
										void retryVideoUpload({
											projectId: primary.projectId,
											mediaId: primary.mediaId,
										});
									}
								}}
							>
								<RotateCcw className="size-3" />
								Retry
							</Button>
							<Button
								type="button"
								size="icon"
								variant="ghost"
								className="size-6"
								aria-label="Dismiss upload error"
								onClick={() => removeTask(primary.id)}
							>
								<X className="size-3.5" />
							</Button>
						</>
					)}
				</div>
			</div>

			{!isError && (
				<Progress
					value={primary.progress}
					className="h-1.5 w-full"
					aria-label="Video upload progress"
				/>
			)}
		</div>
	);
}
