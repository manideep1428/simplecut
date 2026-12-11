"use client";

import {
	ArrowLeft01Icon,
	ArrowRight01Icon,
	Cancel01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useGeminiChatStore } from "@/gemini/chat-store";
import { formatTimelineRange } from "@/gemini/edit/capture";
import {
	clearEditTarget,
	getRangeLabel,
	shiftVideoRange,
	switchEditTarget,
} from "@/gemini/edit/run-edit";
import type { GeminiEditTarget } from "@/gemini/edit/types";

/** The element the next message will edit, shown above the message field. */
export function GeminiEditTargetChip({ target }: { target: GeminiEditTarget }) {
	const isCapturing = useGeminiChatStore((state) => state.isCapturingTarget);
	const isGenerating = useGeminiChatStore((state) => state.isGenerating);
	const range = target.video;
	const canShiftEarlier = range ? range.start > range.clipStart : false;
	const canShiftLater = range ? range.end < range.clipEnd : false;

	return (
		<div className="bg-background flex w-full min-w-0 items-start gap-2 rounded-md border p-1.5">
			<div className="bg-muted relative size-12 shrink-0 overflow-hidden rounded-sm">
				{target.thumbnail ? (
					// A data URL captured from the canvas.
					// eslint-disable-next-line @next/next/no-img-element
					<img src={target.thumbnail} alt="" className="size-full object-cover" />
				) : null}
				{isCapturing && (
					<div className="bg-background/70 absolute inset-0 flex items-center justify-center">
						<Spinner className="size-4" />
					</div>
				)}
			</div>
			<div className="min-w-0 flex-1 text-xs/snug">
				<div className="text-foreground truncate font-medium" title={target.label}>
					Edit: {target.label}
				</div>
				<div className="text-muted-foreground truncate">
					{target.areaLabel}
					{range ? ` · ${getRangeLabel({ target })}` : ""}
				</div>
				{target.alternatives && target.alternatives.length > 0 && (
					<div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
						<span className="text-muted-foreground text-[0.65rem]">Not this?</span>
						{target.alternatives.map((alternative) => (
							<Button
								key={`${alternative.trackId}:${alternative.elementId}`}
								type="button"
								variant="outline"
								size="xs"
								className="max-w-full min-w-0"
								title={`Edit ${alternative.label} instead`}
								disabled={isCapturing || isGenerating}
								onClick={() =>
									void switchEditTarget({
										trackId: alternative.trackId,
										elementId: alternative.elementId,
									})
								}
							>
								<span className="truncate">{alternative.label}</span>
							</Button>
						))}
					</div>
				)}
				{range?.isCut && (
					<div className="text-muted-foreground mt-1 flex items-center gap-1">
						<Button
							type="button"
							variant="outline"
							size="icon-xs"
							aria-label="Edit an earlier part"
							disabled={!canShiftEarlier || isCapturing || isGenerating}
							onClick={() => void shiftVideoRange({ direction: -1 })}
						>
							<HugeiconsIcon icon={ArrowLeft01Icon} />
						</Button>
						<Button
							type="button"
							variant="outline"
							size="icon-xs"
							aria-label="Edit a later part"
							disabled={!canShiftLater || isCapturing || isGenerating}
							onClick={() => void shiftVideoRange({ direction: 1 })}
						>
							<HugeiconsIcon icon={ArrowRight01Icon} />
						</Button>
						<span className="min-w-0 text-[0.65rem]/snug">
							Clip {formatTimelineRange({ start: range.clipStart, end: range.clipEnd })} is
							longer than 10 s. This part is cut out, edited and put back.
						</span>
					</div>
				)}
				{range?.isDownscaled && (
					<div className="text-muted-foreground mt-0.5 text-[0.65rem]/snug">
						Large footage is scaled down for Gemini and fitted back.
					</div>
				)}
			</div>
			<Button
				type="button"
				variant="ghost"
				size="icon-xs"
				aria-label="Don't edit this"
				onClick={clearEditTarget}
			>
				<HugeiconsIcon icon={Cancel01Icon} />
			</Button>
		</div>
	);
}
