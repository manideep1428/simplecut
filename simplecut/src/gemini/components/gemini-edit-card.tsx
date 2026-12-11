"use client";

import { useEffect, useState } from "react";
import {
	ArrowRight01Icon,
	CheckmarkCircle02Icon,
	Undo02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { useEditor } from "@/editor/use-editor";
import { useGeminiChatStore, type GeminiModelMessage } from "@/gemini/chat-store";
import { canUndoEdit } from "@/gemini/edit/apply";
import {
	continueOnNextPart,
	getAppliedCommand,
	undoEditFromMessage,
} from "@/gemini/edit/run-edit";
import type {
	GeminiEditProgress,
	GeminiEditTargetSummary,
} from "@/gemini/edit/types";
import { formatClock } from "@/gemini/media";

function useElapsedSeconds({
	since,
	isActive,
}: {
	since: number | undefined;
	isActive: boolean;
}): number {
	const [mountedAt] = useState(() => Date.now());
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!isActive) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [isActive]);
	return Math.max(0, Math.round((now - (since ?? mountedAt)) / 1000));
}

function describeStage({ edit }: { edit: GeminiEditProgress }): string {
	switch (edit.stage) {
		case "preparing":
			return edit.elementType === "video"
				? `Cutting ${edit.rangeLabel ?? "the clip"} for AI edit`
				: "Preparing the image";
		case "planning":
			return "Working out the edit";
		case "uploading":
			return (edit.progress ?? 0) >= 1 ? "Processing the upload" : "Uploading";
		case "generating":
			return "Repainting the selection";
		case "finishing":
			return "Finishing the video";
		case "downloading":
			return "Downloading the result";
		case "applying":
			return "Putting the result in place";
		case "done":
			return "Done";
	}
}

/** Progress and result of an "Edit with AI" reply. */
export function GeminiEditCard({ message }: { message: GeminiModelMessage }) {
	const edit = message.edit;
	const isActive = message.status === "pending" || message.status === "streaming";
	const elapsed = useElapsedSeconds({
		since: edit?.stageStartedAt,
		isActive,
	});
	if (!edit) return null;

	const showProgress =
		isActive &&
		edit.progress !== undefined &&
		edit.progress < 1 &&
		(edit.stage === "preparing" ||
			edit.stage === "uploading" ||
			edit.stage === "downloading" ||
			edit.stage === "applying");

	return (
		<div className="flex flex-col gap-2">
			{isActive && (
				<div className="text-muted-foreground flex flex-col gap-1.5 text-xs">
					<div className="flex items-center gap-2">
						<Spinner className="size-3.5" />
						<span className="shimmer min-w-0 flex-1 truncate">
							{describeStage({ edit })}
						</span>
						<span className="tabular-nums">
							{showProgress
								? `${Math.round((edit.progress ?? 0) * 100)}%`
								: formatClock({ seconds: elapsed })}
						</span>
					</div>
					{showProgress && (
						<Progress value={Math.round((edit.progress ?? 0) * 100)} aria-label="Edit progress" />
					)}
					{edit.stage === "generating" && edit.elementType === "video" && (
						<span className="text-[0.65rem]">Video edits usually take a few minutes.</span>
					)}
				</div>
			)}

			{message.text && <p className="text-sm/relaxed">{message.text}</p>}

			{edit.notes && edit.notes.length > 0 && (
				<ul className="text-muted-foreground flex list-disc flex-col gap-0.5 pl-4 text-xs">
					{edit.notes.map((note) => (
						<li key={note}>{note}</li>
					))}
				</ul>
			)}

			{edit.outcome && <EditOutcome message={message} edit={edit} />}
		</div>
	);
}

function EditOutcome({
	message,
	edit,
}: {
	message: GeminiModelMessage;
	edit: GeminiEditProgress;
}) {
	const outcome = edit.outcome;
	const isGenerating = useGeminiChatStore((state) => state.isGenerating);
	// Re-checks after every editor change, so Undo hides once something else happens.
	const canUndo = useEditor(() => {
		const command = getAppliedCommand({ messageId: message.id });
		return command ? canUndoEdit({ command }) : false;
	});
	if (!outcome || outcome.kind === "none") return null;

	const undoButton =
		!outcome.undone && canUndo ? (
			<Button
				variant="outline"
				size="sm"
				onClick={() => undoEditFromMessage({ messageId: message.id })}
			>
				<HugeiconsIcon icon={Undo02Icon} data-icon="inline-start" />
				Undo
			</Button>
		) : null;

	if (outcome.kind === "properties") {
		return (
			<div className="bg-background flex flex-col gap-2 rounded-md border p-2 text-xs">
				<div className="flex items-center gap-1.5 font-medium">
					<HugeiconsIcon icon={CheckmarkCircle02Icon} className="text-primary-strong size-3.5" />
					{outcome.undone ? "Undone" : "Changed"}
				</div>
				<ul className="flex flex-col gap-0.5">
					{outcome.changes.map((change) => (
						<li key={change.label} className="flex justify-between gap-3">
							<span className="text-muted-foreground">{change.label}</span>
							<span className="truncate">{change.value}</span>
						</li>
					))}
				</ul>
				{undoButton && <div className="flex gap-1.5">{undoButton}</div>}
			</div>
		);
	}

	return (
		<div className="bg-background flex flex-col gap-2 rounded-md border p-2 text-xs">
			<div className="flex items-center gap-2">
				{outcome.thumbnailUrl ? (
					// A data URL thumbnail of the imported result.
					// eslint-disable-next-line @next/next/no-img-element
					<img
						src={outcome.thumbnailUrl}
						alt=""
						className="bg-muted size-12 shrink-0 rounded-sm object-cover"
					/>
				) : null}
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-1.5 font-medium">
						<HugeiconsIcon icon={CheckmarkCircle02Icon} className="text-primary-strong size-3.5" />
						{outcome.undone
							? "Undone"
							: outcome.applied
								? outcome.mediaKind === "video"
									? `Replaced ${edit.rangeLabel ?? "the clip"} with the edit`
									: "Replaced the image with the edit"
								: "Added to your media"}
					</div>
					<div className="text-muted-foreground truncate" title={outcome.assetName}>
						{outcome.assetName}
					</div>
				</div>
			</div>
			<div className="flex flex-wrap gap-1.5">
				{undoButton}
				{outcome.next && !outcome.undone && outcome.applied && (
					<Button
						variant="outline"
						size="sm"
						disabled={isGenerating}
						onClick={() => void continueOnNextPart({ messageId: message.id })}
					>
						Same edit on {outcome.next.rangeLabel}
						<HugeiconsIcon icon={ArrowRight01Icon} data-icon="inline-end" />
					</Button>
				)}
			</div>
		</div>
	);
}

/** The picked element, shown on the person's message. */
export function GeminiEditTargetSummaryChip({
	summary,
}: {
	summary: GeminiEditTargetSummary;
}) {
	return (
		<div className="bg-background flex max-w-[85%] items-center gap-2 self-end rounded-md border p-1 pr-2 text-xs">
			{summary.thumbnail ? (
				// A data URL captured from the canvas.
				// eslint-disable-next-line @next/next/no-img-element
				<img src={summary.thumbnail} alt="" className="bg-muted size-8 shrink-0 rounded-sm object-cover" />
			) : null}
			<div className="min-w-0">
				<div className="truncate font-medium">{summary.label}</div>
				<div className="text-muted-foreground truncate">
					{summary.areaLabel}
					{summary.rangeLabel ? ` · ${summary.rangeLabel}` : ""}
				</div>
			</div>
		</div>
	);
}
