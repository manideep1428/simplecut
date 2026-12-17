"use client";

import { memo, useState } from "react";
import { toast } from "sonner";
import {
	Copy01Icon,
	CursorMagicSelection02Icon,
	GoogleGeminiIcon,
	RepeatIcon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Badge } from "@/components/ui/badge";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@/components/ui/empty";
import { Marker, MarkerContent } from "@/components/ui/marker";
import {
	Message,
	MessageContent,
	MessageFooter,
} from "@/components/ui/message";
import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { GeminiTurnStatus } from "./gemini-turn-status";
import { retryLastTurn, stopGenerating } from "@/gemini/chat-actions";
import { analysisSubject, turnOutput } from "@/gemini/chat-turn";
import { notifyStopFailed, stopEditJobByUser } from "@/gemini/generation";
import { startPicking } from "@/gemini/edit/run-edit";
import {
	useGeminiChatStore,
	type GeminiModelMessage,
	type GeminiUserMessage,
} from "@/gemini/chat-store";
import { useWorkspaceStore } from "@/editor/workspace-store";
import { GEMINI_LIMITS_LABEL } from "@/gemini/media";
import { GeminiAttachmentChip } from "./gemini-attachment-chip";
import {
	GeminiEditCard,
	GeminiEditTargetSummaryChip,
} from "./gemini-edit-card";
import { GeminiTransformCard } from "./gemini-transform-card";
import { GeminiIconAction } from "./gemini-icon-action";
import { GeminiMarkdown } from "./gemini-markdown";
import { focusGeminiPrompt } from "./gemini-prompt-input";

const SUGGESTIONS = [
	"Add podcast captions with SFX",
	"Add zoom punch and glitch from 2 to 6s",
	"Make captions multiple colors",
	"Show video preview",
];

export function GeminiChatThread({
	variant = "sidebar",
}: {
	variant?: "sidebar" | "fullpage";
}) {
	const messages = useGeminiChatStore((state) => state.messages);
	const isGenerating = useGeminiChatStore((state) => state.isGenerating);
	const isFullpage = variant === "fullpage";

	if (messages.length === 0) return <GeminiEmptyState />;

	const lastMessage = messages.at(-1);

	return (
		<MessageScroller>
			<MessageScrollerViewport aria-label="Gemini conversation">
				<MessageScrollerContent
					aria-busy={isGenerating}
					className={
						isFullpage
							? "mx-auto w-full max-w-3xl gap-9 px-4 pt-6 pb-8"
							: "gap-5 px-3 py-4"
					}
				>
					{messages.map((message, index) =>
						message.role === "user" ? (
							<MessageScrollerItem
								key={message.id}
								messageId={message.id}
								scrollAnchor
							>
								<UserTurn message={message} isFullpage={isFullpage} />
							</MessageScrollerItem>
						) : (
							<MessageScrollerItem key={message.id} messageId={message.id}>
								<ModelTurn
									message={message}
									subject={analysisSubject(messages[index - 1])}
									isLast={message === lastMessage}
									isFullpage={isFullpage}
								/>
							</MessageScrollerItem>
						),
					)}
				</MessageScrollerContent>
			</MessageScrollerViewport>
			<MessageScrollerButton />
		</MessageScroller>
	);
}

export function GeminiFullpageHeroHeader() {
	return (
		<div className="mb-6 flex items-center justify-center gap-3.5 text-center">
			<HugeiconsIcon icon={GoogleGeminiIcon} className="size-8 text-primary shrink-0" />
			<h1 className="text-3xl sm:text-[2rem] font-medium tracking-tight text-foreground">
				How can I help edit today?
			</h1>
		</div>
	);
}

function GeminiEmptyState() {
	const setDraftText = useGeminiChatStore((state) => state.setDraftText);

	return (
		<div className="flex h-full min-h-0 w-full flex-col overflow-x-hidden overflow-y-auto px-4 py-4">
			<Empty className="my-auto h-auto flex-none p-0">
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<HugeiconsIcon icon={GoogleGeminiIcon} />
					</EmptyMedia>
					<EmptyTitle>Ask Gemini 4 Neon about your footage</EmptyTitle>
					<EmptyDescription>
						Attach videos, audio or photos from this project or your computer.{" "}
						{GEMINI_LIMITS_LABEL}. Neon automatically calls tools for captions, video transforms, face swap, music, effects, or generation.
					</EmptyDescription>
				</EmptyHeader>
				<EmptyContent className="flex-row flex-wrap justify-center gap-1.5">
					<Button
						variant="outline"
						size="sm"
						aria-disabled="true"
						className="h-auto max-w-full rounded-full border-border bg-card py-1 whitespace-normal text-center text-muted-foreground hover:bg-muted/60 hover:text-foreground"
						onClick={startPicking}
					>
						<HugeiconsIcon icon={CursorMagicSelection02Icon} data-icon="inline-start" />
						<span>Pick something in the preview to edit</span>
						<Badge
							variant="secondary"
							className="ml-1 border border-border/70 bg-muted text-[10px] font-medium text-muted-foreground"
						>
							Soon
						</Badge>
					</Button>
					{SUGGESTIONS.map((suggestion) => (
						<Button
							key={suggestion}
							variant="outline"
							size="sm"
							className="h-auto max-w-full rounded-full py-1 whitespace-normal text-center"
							onClick={() => {
								setDraftText(suggestion);
								focusGeminiPrompt();
							}}
						>
							{suggestion}
						</Button>
					))}
				</EmptyContent>
			</Empty>
		</div>
	);
}

const UserTurn = memo(function UserTurn({
	message,
	isFullpage,
}: {
	message: GeminiUserMessage;
	isFullpage: boolean;
}) {
	return (
		<Message align="end">
			<MessageContent className="gap-1.5">
				{message.editTarget && (
					<GeminiEditTargetSummaryChip summary={message.editTarget} />
				)}
				{message.style && "name" in message.style && (
					<Badge variant="secondary" className="max-w-full self-end">
						<span className="truncate">Reference style · {message.style.name}</span>
					</Badge>
				)}
				{message.attachments.length > 0 && (
					<div className="flex max-w-[85%] flex-wrap justify-end gap-1.5 self-end">
						{message.attachments.map((attachment) => (
							<GeminiAttachmentChip key={attachment.id} attachment={attachment} />
						))}
					</div>
				)}
				{message.text && (
					<Bubble align="end" variant="secondary" className={isFullpage ? "max-w-[85%] sm:max-w-[72%]" : "max-w-[82%]"}>
						<BubbleContent className={isFullpage
							? "rounded-[1.35rem] border-0 px-4 py-2.5 text-[0.96rem]/relaxed text-foreground whitespace-pre-wrap"
							: "rounded-2xl border-0 px-3.5 py-2 text-sm/relaxed text-secondary-foreground whitespace-pre-wrap"}>
							{message.text}
						</BubbleContent>
					</Bubble>
				)}
			</MessageContent>
		</Message>
	);
});

const ModelTurn = memo(function ModelTurn({
	message,
	subject,
	isLast,
	isFullpage = false,
}: {
	message: GeminiModelMessage;
	subject: ReturnType<typeof analysisSubject>;
	isLast: boolean;
	isFullpage?: boolean;
}) {
	const isActive = message.status === "pending" || message.status === "streaming";
	const output = turnOutput(message);
	const canRetry =
		isLast && (message.status === "error" || message.status === "stopped");

	return (
		<Message>
			<MessageContent className={isFullpage ? "gap-4 text-[0.96rem]/relaxed" : "gap-2.5 text-sm/relaxed"}>
				{message.edit && <GeminiEditCard message={message} />}
				<GeminiTurnStatus
					message={message}
					subject={subject}
					onStop={() => message.editJobId
						? void stopEditJobByUser(message.editJobId).catch(notifyStopFailed)
						: stopGenerating()}
				/>
				{output.showTransform && message.transform && (
					<GeminiTransformCard key={message.transform.videoUrl} transform={message.transform} />
				)}

				{output.showText && (
					<GeminiMarkdown text={message.text} isStreaming={isActive}
						className={isFullpage ? "text-[0.96rem]/relaxed" : undefined} />
				)}

				{message.status === "error" && (
					<div role="alert" className="text-sm/relaxed text-foreground">
						{message.error ?? "Something went wrong."}
					</div>
				)}

				{message.status === "stopped" && (
					<Marker>
						<MarkerContent>Stopped</MarkerContent>
					</Marker>
				)}

				{message.notice && (
					<Marker>
						<MarkerContent>{message.notice}</MarkerContent>
					</Marker>
				)}

				{!isActive && (message.text || canRetry || output.showWorkspace) && (
					<MessageFooter className="gap-1.5 px-0">
						{message.text && <CopyAction text={message.text} />}
						{canRetry && (
							<Button type="button" size="sm" variant="outline" className="h-7 gap-1.5 rounded-lg px-2.5 text-xs"
								onClick={() => void retryLastTurn()}>
								<HugeiconsIcon icon={RepeatIcon} className="size-3.5" />
								Retry
							</Button>
						)}
						{output.showWorkspace && <ChatTurnWorkspaceActions showPreview={output.showTimelinePreview} />}
					</MessageFooter>
				)}
			</MessageContent>
		</Message>
	);
});

function ChatTurnWorkspaceActions({ showPreview }: { showPreview: boolean }) {
	const workspaceMode = useWorkspaceStore((state) => state.workspaceMode);
	const isChatPreviewOpen = useWorkspaceStore((state) => state.isChatPreviewOpen);
	const openChatPreview = useWorkspaceStore((state) => state.openChatPreview);
	const openStudio = useWorkspaceStore((state) => state.openStudio);

	if (workspaceMode !== "chat") return null;

	return (
		<div className="ml-auto flex items-center gap-1.5">
			{showPreview && !isChatPreviewOpen && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={openChatPreview}
					className="h-6 px-2 text-[11px]"
				>
					Preview video
				</Button>
			)}
			<Button
				type="button"
				variant="ghost"
				size="sm"
				onClick={openStudio}
				className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
			>
				Open in Studio
			</Button>
		</div>
	);
}

function CopyAction({ text }: { text: string }) {
	const [copied, setCopied] = useState(false);

	return (
		<GeminiIconAction
			label={copied ? "Copied" : "Copy"}
			onClick={() => {
				navigator.clipboard.writeText(text).then(
					() => {
						setCopied(true);
						window.setTimeout(() => setCopied(false), 2000);
					},
					() => toast.error("Couldn't copy the reply."),
				);
			}}
		>
			<HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} />
		</GeminiIconAction>
	);
}
