"use client";

import {
	ArrowTurnBackwardIcon,
	Cancel01Icon,
	LayoutTopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/editor-ui/button";
import { useEditor } from "@/editor/use-editor";
import { useWorkspaceStore } from "@/editor/workspace-store";
import { PreviewPanel } from "@/preview/components";
import { GeminiChatSurface } from "./gemini-chat-surface";

const NOOP_OVERLAY_CHANGE = () => {};

/**
 * Full-screen AI Agent Chat application workspace. Gives the conversation and centered
 * hero the entire viewport, with an optional slide-over video preview pane when toggled.
 */
export function AgentChatWorkspace({ projectId }: { projectId: string }) {
	const editor = useEditor();
	const isChatPreviewOpen = useWorkspaceStore(
		(state) => state.isChatPreviewOpen,
	);
	const setChatPreviewOpen = useWorkspaceStore(
		(state) => state.setChatPreviewOpen,
	);
	const openStudio = useWorkspaceStore((state) => state.openStudio);

	return (
		<div
			data-testid="agent-chat-workspace"
			className="relative flex min-h-0 w-full flex-1 overflow-hidden bg-background"
		>
			{/* Full-Screen Centered AI Chat Experience */}
			<main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
				<GeminiChatSurface projectId={projectId} variant="fullpage" />
			</main>

			{/* Optional Slide-Over Video Preview Pane */}
			{isChatPreviewOpen && (
				<aside
					data-testid="chat-video-preview-pane"
					className="flex w-[42%] min-w-[340px] max-w-[600px] shrink-0 flex-col border-l border-border/70 bg-card/40 backdrop-blur-md p-3"
				>
					<div className="mb-2.5 flex shrink-0 items-center justify-between gap-2 px-1">
						<span className="text-xs font-semibold text-foreground">
							Live Video Preview
						</span>
						<div className="flex items-center gap-1.5">
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => editor.command.undo()}
								className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
							>
								<HugeiconsIcon icon={ArrowTurnBackwardIcon} className="size-3.5" />
								<span>Undo</span>
							</Button>
							<Button
								type="button"
								size="sm"
								onClick={openStudio}
								data-testid="preview-open-studio-btn"
								className="h-7 gap-1 bg-primary px-2.5 text-xs font-medium text-black hover:bg-primary/90"
							>
								<HugeiconsIcon icon={LayoutTopIcon} className="size-3.5" />
								<span>Open in Studio</span>
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								aria-label="Close video preview"
								onClick={() => setChatPreviewOpen(false)}
								className="size-7"
							>
								<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
							</Button>
						</div>
					</div>

					<div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-border/50 bg-black/40">
						<PreviewPanel
							overlayControls={[]}
							overlayInstances={[]}
							onOverlayVisibilityChange={NOOP_OVERLAY_CHANGE}
						/>
					</div>
				</aside>
			)}
		</div>
	);
}
