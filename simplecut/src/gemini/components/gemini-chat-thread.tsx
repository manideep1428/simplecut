"use client";

import { memo, useState } from "react";
import { toast } from "sonner";
import {
	BrainIcon,
	Copy01Icon,
	CursorMagicSelection02Icon,
	GoogleGeminiIcon,
	Image02Icon,
	Loading03Icon,
	MusicNote03Icon,
	RepeatIcon,
	Tick02Icon,
	Video01Icon,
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
import {
	Trace,
	TraceCollapsible,
	TraceCollapsibleContent,
	TraceCollapsibleTrigger,
	TraceDescription,
	TraceIcon,
	TraceLine,
	TraceTitle,
} from "@/components/ui/trace";
import { retryLastTurn, stopGenerating } from "@/gemini/chat-actions";
import { analysisSubject, turnOutput } from "@/gemini/chat-turn";
import { stopEditJobByUser } from "@/gemini/generation";
import { startPicking } from "@/gemini/edit/run-edit";
import {
	useGeminiChatStore,
	type GeminiModelMessage,
	type GeminiProgressState,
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
							? "mx-auto w-full max-w-3xl gap-6 px-4 pt-6 pb-8"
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
								<UserTurn message={message} />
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
}: {
	message: GeminiUserMessage;
}) {
	return (
		<Message align="end">
			<MessageContent className="gap-1.5">
				{message.editTarget && (
					<GeminiEditTargetSummaryChip summary={message.editTarget} />
				)}
				{message.attachments.length > 0 && (
					<div className="flex max-w-[85%] flex-wrap justify-end gap-1.5 self-end">
						{message.attachments.map((attachment) => (
							<GeminiAttachmentChip key={attachment.id} attachment={attachment} />
						))}
					</div>
				)}
				{message.text && (
					<Bubble align="end" variant="secondary" className="max-w-[82%]">
						<BubbleContent className="rounded-2xl border border-border/60 bg-secondary px-3.5 py-2 text-sm/relaxed text-secondary-foreground whitespace-pre-wrap">
							{message.text}
						</BubbleContent>
					</Bubble>
				)}
			</MessageContent>
		</Message>
	);
});

const TurnProgress = memo(function TurnProgress({
	progress,
	jobId,
}: {
	progress: GeminiProgressState;
	jobId?: string;
}) {
	const { step, detail, updates, current, total } = progress;
	const percent = typeof current === "number" && total && total > 0
		? Math.min(100, Math.max(0, Math.round(current / total * 100)))
		: undefined;
	const history = updates.slice(0, -1);
	return (
		<div className="min-w-0 rounded-xl border border-border bg-card p-3 text-xs">
			<div className="flex items-center gap-2.5">
				<HugeiconsIcon
					icon={Loading03Icon}
					className="size-4 shrink-0 text-primary motion-safe:animate-spin"
				/>
				<div role="status" aria-live="polite" className="min-w-0 flex-1">
					<div className="font-medium leading-snug text-foreground">{step}</div>
					{detail && <div className="mt-0.5 text-[11px] text-muted-foreground">{detail}</div>}
				</div>
				{percent !== undefined && (
					<span className="text-[11px] text-muted-foreground tabular-nums">{percent}%</span>
				)}
				<Button type="button" variant="outline" size="sm"
					onClick={() => jobId ? void stopEditJobByUser(jobId) : stopGenerating()}
					className="h-6 shrink-0 px-2 text-[11px]">
					Stop
				</Button>
			</div>
			{percent !== undefined && (
				<div role="progressbar" aria-label={step} aria-valuenow={percent}
					className="mt-2.5 h-1 overflow-hidden rounded-full bg-muted">
					<div className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-150"
						style={{ width: percent + "%" }} />
				</div>
			)}
			{history.length > 0 && (
				<details className="mt-2 text-[11px] text-muted-foreground">
					<summary className="cursor-pointer hover:text-foreground">Activity</summary>
					<ol className="mt-1.5 space-y-1 border-l border-border pl-3">
						{history.map((entry, i) => <li key={i}>{entry}</li>)}
					</ol>
				</details>
			)}
		</div>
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
	const isThinking = isActive && !message.text && !message.processingSteps && !message.edit;
	const tools = message.toolLabels ?? [];
	const canRetry =
		isLast && (message.status === "error" || message.status === "stopped");

	return (
		<Message>
			<MessageContent className={isFullpage ? "gap-3 text-[0.94rem]/relaxed" : "gap-2.5 text-sm/relaxed"}>
				{isFullpage && (
					<div className="flex items-center gap-2 text-xs font-medium text-foreground/85">
						<span className="flex size-6 items-center justify-center rounded-full border border-border bg-muted text-foreground">
							<HugeiconsIcon icon={GoogleGeminiIcon} className="size-3.5" />
						</span>
						<span>Simple Cut</span>
					</div>
				)}
				{message.edit && <GeminiEditCard message={message} />}
				{isActive && message.liveProgress && (
					<TurnProgress progress={message.liveProgress} jobId={message.editJobId} />
				)}
				{output.showTransform && message.transform && (
					<GeminiTransformCard key={message.transform.videoUrl} transform={message.transform} />
				)}

				{(message.thoughts || (!isActive && message.processingSteps > 0)) && (
					<div className="rounded-xl border border-border/80 bg-muted/35 p-2.5">
						<Trace className="gap-2">
							{message.thoughts && (
								<ReasoningLine
									text={message.thoughts}
									isRunning={isThinking}
									seconds={message.thoughtSeconds}
								/>
							)}
							{!isActive && tools.length > 0 && tools.map((label, index) => (
								<TraceLine key={index} className="px-0.5 text-[11px]">
									<TraceIcon><HugeiconsIcon icon={Tick02Icon} /></TraceIcon>
									<TraceTitle>{label}</TraceTitle>
									{tools.length > 1 && <TraceDescription>{index + 1} of {tools.length}</TraceDescription>}
								</TraceLine>
							))}
							{!isActive && !tools.length && message.processingSteps > 0 && (
								<TraceLine className="px-0.5 text-[11px]">
									<TraceIcon>
										<HugeiconsIcon icon={subject === "audio" ? MusicNote03Icon : subject === "video" ? Video01Icon : subject === "image" ? Image02Icon : BrainIcon} />
									</TraceIcon>
									<TraceTitle>Analyzed {subject}</TraceTitle>
									<TraceDescription className="font-mono text-[10px]">
										{message.processingSteps} {message.processingSteps === 1 ? "step" : "steps"}
									</TraceDescription>
								</TraceLine>
							)}
						</Trace>
					</div>
				)}

				{output.showText && (
					<GeminiMarkdown text={message.text} isStreaming={isActive} />
				)}

				{message.status === "error" && (
					<div className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs/relaxed text-foreground">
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
							<GeminiIconAction label="Retry" onClick={() => void retryLastTurn()}>
								<HugeiconsIcon icon={RepeatIcon} />
							</GeminiIconAction>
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

/**
 * "Thinking" while the model reasons, then "Thought" with the duration. It
 * stays collapsed while the reply or a tool is streaming.
 */
function ReasoningLine({
	text,
	isRunning,
	seconds,
}: {
	text: string;
	isRunning: boolean;
	seconds?: number;
}) {
	const [open, setOpen] = useState<boolean>();

	if (!isRunning && !text) return null;

	const line = (
		<TraceLine status={isRunning ? "running" : undefined} className="w-full">
			<TraceIcon className="text-foreground/75">
				<HugeiconsIcon
					icon={isRunning ? Loading03Icon : BrainIcon}
					className={isRunning ? "animate-spin" : undefined}
				/>
			</TraceIcon>
			<TraceTitle className="font-medium text-foreground/90">
				{isRunning ? "Thinking" : "Thought"}
			</TraceTitle>
			{!isRunning && seconds !== undefined && (
				<TraceDescription className="rounded bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
					{seconds}s
				</TraceDescription>
			)}
		</TraceLine>
	);

	if (!text) return line;

	return (
		<TraceCollapsible open={open ?? false} onOpenChange={setOpen}>
			<TraceCollapsibleTrigger className="w-full justify-between px-0.5 py-0.5">
				{line}
			</TraceCollapsibleTrigger>
			<TraceCollapsibleContent>
				<div className="max-h-60 overflow-y-auto scrollbar-thin pr-1">
					{open && <GeminiMarkdown
						text={text}
						isStreaming={isRunning}
						className="text-xs/relaxed text-muted-foreground"
					/>}
				</div>
			</TraceCollapsibleContent>
		</TraceCollapsible>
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
