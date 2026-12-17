"use client";

import { StudioTools } from "@/studio-layers/studio-tools";
import { PersonalStylePill } from "@/components/onboarding/personal-style-pill";

import { useMemo, useRef } from "react";
import {
	ArrowDown01Icon,
	ArrowUp02Icon,
	BrainIcon,
	Image02Icon,
	MusicNote03Icon,
	PlusSignIcon,
	StopIcon,
	Upload04Icon,
	Video01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupTextarea,
} from "@/components/ui/input-group";
import { useEditor } from "@/editor/use-editor";
import {
	isEditLockedByUpload,
	useMediaUploadStore,
} from "@/media/upload-store";
import {
	attachMedia,
	isDraftSendable,
	removeAttachment,
	sendDraft,
	stopGenerating,
} from "@/gemini/chat-actions";
import { useGeminiChatStore } from "@/gemini/chat-store";
import {
	GEMINI_IMAGE_EDIT_COST_HINT,
	GEMINI_MAX_PROMPT_CHARS,
	GEMINI_PROPERTY_EDIT_HINT,
	GEMINI_THINKING_LEVELS,
	GEMINI_VIDEO_EDIT_COST_HINT,
	type GeminiThinkingLevel,
} from "@/gemini/constants";
import {
	toggleCursorAgentMode,
} from "@/gemini/edit/run-edit";
import type { GeminiEditTarget } from "@/gemini/edit/types";
import { formatClock, GEMINI_LIMITS_LABEL } from "@/gemini/media";
import { focusGeminiPrompt, GEMINI_PROMPT_INPUT_ID } from "@/gemini/focus";
import { cn } from "@/utils/ui";
import { GeminiAttachmentChip } from "./gemini-attachment-chip";
import { usePluginPicker } from "./plugin-picker";
import { GeminiEditTargetChip } from "./gemini-edit-target-chip";

const PROMPT_INPUT_ID = GEMINI_PROMPT_INPUT_ID;

export { focusGeminiPrompt };

const THINKING_LEVEL_OPTIONS: Record<
	GeminiThinkingLevel,
	{ label: string; description: string }
> = {
	low: { label: "Low", description: "Fastest, fewest tokens" },
	medium: { label: "Medium", description: "Balanced. Recommended" },
	high: { label: "High", description: "Deepest reasoning, slowest" },
};

/**
 * The message field: attachments above the text, then the attach menu, the
 * thinking level and the send button (the shadcn Prompt Input pattern).
 */
export function GeminiPromptInput({
	onUploadFromComputer,
	variant = "sidebar",
}: {
	onUploadFromComputer: () => void;
	variant?: "sidebar" | "fullpage";
}) {
	const isFullpage = variant === "fullpage";
	const draftText = useGeminiChatStore((state) => state.draftText);
	const draftAttachments = useGeminiChatStore(
		(state) => state.draftAttachments,
	);
	const isGenerating = useGeminiChatStore((state) => state.isGenerating);
	const editTarget = useGeminiChatStore((state) => state.editTarget);
	const isCapturingTarget = useGeminiChatStore(
		(state) => state.isCapturingTarget,
	);
	const activeProjectId = useEditor(
		(e) => e.project.getActiveOrNull()?.metadata.id,
	);
	const isVideoUploadLocked = useMediaUploadStore((s) =>
		isEditLockedByUpload(s.tasks, activeProjectId),
	);
	const setDraftText = useGeminiChatStore((state) => state.setDraftText);
	const plugins = usePluginPicker(draftText, setDraftText);
	const formRef = useRef<HTMLFormElement>(null);

	const canSend =
		!isVideoUploadLocked &&
		isDraftSendable({
			isGenerating,
			draftText,
			draftAttachments,
			editTarget,
			isCapturingTarget,
		});
	const isUploading = draftAttachments.some(
		(attachment) =>
			attachment.status === "uploading" || attachment.status === "processing",
	);
	const hasFailedUpload = draftAttachments.some(
		(attachment) => attachment.status === "error",
	);
	const hint = isVideoUploadLocked
		? "Editing and AI tools unlock once video upload finishes."
		: isCapturingTarget
			? "Capturing the frame…"
			: editTarget
				? getEditHint({ elementType: editTarget.elementType })
				: hasFailedUpload
					? "Remove the failed upload to send."
					: isUploading
						? "Sending is available once the uploads finish."
						: GEMINI_LIMITS_LABEL;

	return (
		<form
			ref={formRef}
			className="w-full min-w-0"
			onSubmit={(event) => {
				event.preventDefault();
				if (canSend) void sendDraft();
			}}
		>
			<div
				className={cn(
					"border border-border bg-card shadow-sm transition-colors focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/20",
					isFullpage ? "rounded-[28px] p-2 sm:p-3" : "rounded-[22px] p-1.5",
				)}
			>
				<InputGroup
					className={cn(
						"border-0 bg-muted/80 ring-0! dark:bg-muted/40",
						isFullpage ? "rounded-[20px]! sm:rounded-[16px]!" : "rounded-[16px]!",
					)}
				>
					{editTarget ? (
						<InputGroupAddon align="block-start" className="min-w-0 max-w-full px-3.5 pt-3 pb-1">
							<GeminiEditTargetChip target={editTarget} />
						</InputGroupAddon>
					) : (
						draftAttachments.length > 0 && (
							<InputGroupAddon align="block-start" className="mx-2.5 w-auto max-h-40 min-w-0 flex-wrap gap-2 overflow-y-auto border-b border-border/70 px-1.5 pt-3 pb-2">
								{draftAttachments.map((attachment) => (
									<GeminiAttachmentChip
										key={attachment.id}
										attachment={attachment}
										onRemove={() => removeAttachment({ id: attachment.id })}
									/>
								))}
							</InputGroupAddon>
						)
					)}
					{plugins.picker}
					<InputGroupTextarea
						{...plugins.inputProps}
						id={PROMPT_INPUT_ID}
						value={draftText}
						placeholder={
							editTarget
								? "Describe the change, e.g. “make the sky a sunset”"
								: "Describe your edit or type @ to choose a plugin"
						}
						aria-label={editTarget ? "Describe the edit" : "Message Gemini"}
						maxLength={GEMINI_MAX_PROMPT_CHARS}
						className={cn(
							"w-full min-w-0 leading-relaxed placeholder:text-muted-foreground/60 focus:outline-none",
							isFullpage
								? "min-h-24 sm:min-h-28 max-h-72 px-5 pt-4 pb-2 text-[0.95rem]"
								: "min-h-24 sm:min-h-28 max-h-64 px-4 pt-3.5 pb-2 text-sm",
						)}
						onKeyDown={(event) => {
							if (plugins.keyDown(event)) return;
							if (
								event.key === "Enter" &&
								!event.shiftKey &&
								!event.nativeEvent.isComposing
							) {
								event.preventDefault();
								formRef.current?.requestSubmit();
							}
						}}
					/>
					<InputGroupAddon align="block-end" className={cn("flex w-full min-w-0 flex-wrap items-center gap-1.5", isFullpage ? "px-4 pt-1 pb-3" : "px-3 pt-1 pb-2.5")}>
						<AttachMenu onUploadFromComputer={onUploadFromComputer} />
						{isFullpage ? (
							<InputGroupButton
								type="button"
								size="sm"
								variant="outline"
								onClick={onUploadFromComputer}
								className="h-8 shrink-0 gap-1.5 rounded-lg border border-border/50 px-3 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
							>
								<HugeiconsIcon icon={Upload04Icon} className="size-3.5" />
								<span>Upload</span>
							</InputGroupButton>
						) : (
							<InputGroupButton
								type="button"
								size="sm"
								variant="outline"
								aria-disabled="true"
								aria-label="Cursor Agent Mode (A) - Under Construction"
								title="Cursor Agent Mode (A) is currently under construction"
								className="h-8 max-w-full shrink-0 gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted/70 hover:text-foreground"
								onClick={toggleCursorAgentMode}
							>
								<span className="text-[0.75rem] font-black tracking-tight leading-none font-mono">
									A
								</span>
								<span className="truncate text-[0.65rem] font-medium">
									Under construction
								</span>
							</InputGroupButton>
						)}
						{!editTarget && <ThinkingLevelMenu />}
						{!editTarget && <StudioTools />}
						{!editTarget && <PersonalStylePill />}
						{isGenerating ? (
							<InputGroupButton
								type="button"
								size="icon-sm"
								variant="default"
								className="size-8 ml-auto shrink-0 rounded-full bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-sm"
								aria-label="Stop"
								onClick={stopGenerating}
							>
								<HugeiconsIcon icon={StopIcon} className="size-4" />
							</InputGroupButton>
						) : (
							<InputGroupButton
								type="submit"
								size="icon-sm"
								variant="default"
								className="size-8 ml-auto shrink-0 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm disabled:opacity-30"
								aria-label="Send"
								disabled={!canSend}
							>
								<HugeiconsIcon icon={ArrowUp02Icon} className="size-4" />
							</InputGroupButton>
						)}
					</InputGroupAddon>
				</InputGroup>
			</div>
			{(!isFullpage || isVideoUploadLocked || isCapturingTarget || editTarget || hasFailedUpload || isUploading) && (
				<p
					className="text-muted-foreground mt-1.5 px-1 text-[0.65rem]/snug break-words"
					aria-live="polite"
				>
					{hint}
				</p>
			)}
		</form>
	);
}

function getEditHint({
	elementType,
}: {
	elementType: GeminiEditTarget["elementType"];
}): string {
	if (elementType === "image") {
		return `${GEMINI_IMAGE_EDIT_COST_HINT} Simple changes like moving or fading use no image model.`;
	}
	if (elementType === "video") {
		return `${GEMINI_VIDEO_EDIT_COST_HINT} Simple changes like moving or fading use no video model.`;
	}
	return GEMINI_PROPERTY_EDIT_HINT;
}

function AttachMenu({
	onUploadFromComputer,
}: {
	onUploadFromComputer: () => void;
}) {
	const assets = useEditor((editor) => editor.media.getAssets());
	const mediaAssets = useMemo(
		() =>
			assets.filter(
				(asset) =>
					!asset.ephemeral && (asset.type === "video" || asset.type === "audio" || asset.type === "image"),
			),
		[assets],
	);

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<InputGroupButton
						size="icon-sm"
						variant="outline"
						className="size-8 shrink-0 rounded-full border border-border/50 hover:bg-accent"
						aria-label="Attach video, audio or photo"
					/>
				}
			>
				<HugeiconsIcon icon={PlusSignIcon} />
			</DropdownMenuTrigger>
			<DropdownMenuContent side="top" align="start" className="w-64">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Project media</DropdownMenuLabel>
					{mediaAssets.length === 0 ? (
						<DropdownMenuItem disabled>No project media yet</DropdownMenuItem>
					) : (
						mediaAssets.map((asset) => (
							<DropdownMenuItem
								key={asset.id}
								onClick={() =>
									void attachMedia({ sources: [{ type: "asset", asset }] })
								}
							>
								<HugeiconsIcon
									icon={asset.type === "image" ? Image02Icon : asset.type === "video" ? Video01Icon : MusicNote03Icon}
								/>
								<span className="min-w-0 flex-1 truncate">{asset.name}</span>
								{asset.type !== "image" && asset.duration !== undefined && (
									<DropdownMenuShortcut className="tracking-normal tabular-nums">
										{formatClock({ seconds: asset.duration })}
									</DropdownMenuShortcut>
								)}
							</DropdownMenuItem>
						))
					)}
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuItem onClick={onUploadFromComputer}>
					<HugeiconsIcon icon={Upload04Icon} />
					Upload from computer…
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function ThinkingLevelMenu() {
	const thinkingLevel = useGeminiChatStore((state) => state.thinkingLevel);
	const setThinkingLevel = useGeminiChatStore(
		(state) => state.setThinkingLevel,
	);
	const current = THINKING_LEVEL_OPTIONS[thinkingLevel];

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<InputGroupButton
						size="sm"
						variant="outline"
						aria-label={`Thinking level: ${current.label}`}
						className="h-8 shrink-0 gap-1.5 rounded-full border border-border/50 px-2.5 text-xs font-medium hover:bg-accent"
					/>
				}
			>
				<HugeiconsIcon icon={BrainIcon} />
				{current.label}
				<HugeiconsIcon icon={ArrowDown01Icon} />
			</DropdownMenuTrigger>
			<DropdownMenuContent side="top" align="start" className="w-52">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Thinking level</DropdownMenuLabel>
					<DropdownMenuRadioGroup
						value={thinkingLevel}
						onValueChange={(value) => {
							const level = GEMINI_THINKING_LEVELS.find(
								(option) => option === value,
							);
							if (level) setThinkingLevel(level);
						}}
					>
						{GEMINI_THINKING_LEVELS.map((level) => (
							<DropdownMenuRadioItem key={level} value={level} closeOnClick>
								<span className="flex flex-col">
									<span>{THINKING_LEVEL_OPTIONS[level].label}</span>
									<span className="text-muted-foreground text-[0.65rem]">
										{THINKING_LEVEL_OPTIONS[level].description}
									</span>
								</span>
							</DropdownMenuRadioItem>
						))}
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
