"use client";

import {
	Cancel01Icon,
	MusicNote03Icon,
	Video01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Attachment,
	AttachmentAction,
	AttachmentActions,
	AttachmentContent,
	AttachmentDescription,
	AttachmentMedia,
	AttachmentTitle,
} from "@/components/ui/attachment";
import { Spinner } from "@/components/ui/spinner";
import type { GeminiAttachment } from "@/gemini/chat-store";
import { formatBytes, formatClock } from "@/gemini/media";
import { cn } from "@/utils/ui";

function describeAttachment({
	attachment,
}: {
	attachment: GeminiAttachment;
}): string {
	switch (attachment.status) {
		case "uploading":
			return `Uploading ${Math.round(attachment.progress * 100)}%`;
		case "processing":
			return "Processing on Gemini…";
		case "error":
			return attachment.error ?? "Upload failed";
		case "ready":
			return [
				attachment.durationSeconds !== undefined
					? formatClock({ seconds: attachment.durationSeconds })
					: null,
				formatBytes({ bytes: attachment.sizeBytes }),
			]
				.filter(Boolean)
				.join(" · ");
	}
}

/** A video or audio clip attached to a message, with its upload state. */
export function GeminiAttachmentChip({
	attachment,
	onRemove,
	className,
}: {
	attachment: GeminiAttachment;
	onRemove?: () => void;
	className?: string;
}) {
	const isBusy =
		attachment.status === "uploading" || attachment.status === "processing";
	const description = describeAttachment({ attachment });

	return (
		<Attachment
			size="xs"
			state={attachment.status === "ready" ? "done" : attachment.status}
			className={cn("max-w-full min-w-0 bg-background", className)}
			title={`${attachment.name}\n${description}`}
		>
			<AttachmentMedia>
				{isBusy ? (
					<Spinner className="size-3.5" />
				) : (
					<HugeiconsIcon
						icon={attachment.kind === "video" ? Video01Icon : MusicNote03Icon}
					/>
				)}
			</AttachmentMedia>
			<AttachmentContent>
				<AttachmentTitle>{attachment.name}</AttachmentTitle>
				<AttachmentDescription>{description}</AttachmentDescription>
			</AttachmentContent>
			{onRemove && (
				<AttachmentActions>
					<AttachmentAction
						aria-label={`Remove ${attachment.name}`}
						onClick={onRemove}
					>
						<HugeiconsIcon icon={Cancel01Icon} />
					</AttachmentAction>
				</AttachmentActions>
			)}
		</Attachment>
	);
}
