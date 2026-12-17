"use client";

import {
	useEffect,
	useMemo,
	useState,
	type CSSProperties,
	type ReactNode,
} from "react";
import {
	Cancel01Icon,
	GoogleGeminiIcon,
	MessageAdd01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Sidebar,
	SidebarContent,
	SidebarHeader,
	SidebarProvider,
	useSidebar,
} from "@/components/ui/sidebar";
import { startNewChat } from "@/gemini/chat-actions";
import { useGeminiChatStore } from "@/gemini/chat-store";
import {
	clampSidebarWidth,
	getDefaultSidebarWidth,
} from "@/gemini/constants";
import { cn } from "@/utils/ui";
import { GeminiChatSurface } from "./gemini-chat-surface";
import { GeminiContextMeter } from "./gemini-context-meter";
import { GeminiIconAction } from "./gemini-icon-action";
import { GeminiSidebarResizeHandle } from "./gemini-sidebar-resize-handle";

/**
 * Wraps the editor so the Gemini sidebar can sit on its right. The open state
 * is saved, and Ctrl/⌘+B toggles it (shadcn sidebar shortcut).
 */
export function GeminiChatProvider({ children }: { children: ReactNode }) {
	const isOpen = useGeminiChatStore((state) => state.isOpen);
	const setOpen = useGeminiChatStore((state) => state.setOpen);
	const sidebarWidth = useGeminiChatStore((state) => state.sidebarWidth);
	const setSidebarWidth = useGeminiChatStore((state) => state.setSidebarWidth);
	const isSidebarResizing = useGeminiChatStore(
		(state) => state.isSidebarResizing,
	);
	const [windowWidth, setWindowWidth] = useState(() =>
		typeof window !== "undefined" ? window.innerWidth : 1440,
	);

	useEffect(() => {
		const handleResize = () => {
			setWindowWidth(window.innerWidth);
		};
		handleResize();
		window.addEventListener("resize", handleResize);
		return () => window.removeEventListener("resize", handleResize);
	}, []);

	useEffect(() => {
		if (typeof window !== "undefined") {
			const current = useGeminiChatStore.getState().sidebarWidth;
			if (!current || current === 384) {
				setSidebarWidth(getDefaultSidebarWidth(window.innerWidth));
			}
		}
	}, [setSidebarWidth]);

	const appliedWidth = clampSidebarWidth(sidebarWidth, windowWidth);
	const sidebarStyle = useMemo(
		() => ({ "--sidebar-width": `${appliedWidth}px` } as CSSProperties),
		[appliedWidth],
	);

	return (
		<SidebarProvider
			open={isOpen}
			onOpenChange={setOpen}
			style={sidebarStyle}
			className={cn(
				"h-screen min-h-0 overflow-hidden",
				isSidebarResizing &&
				"select-none cursor-col-resize [&_[data-slot=sidebar-gap]]:transition-none [&_[data-slot=sidebar-container]]:transition-none",
			)}
		>
			{children}
		</SidebarProvider>
	);
}

/** Chat with Gemini 4 Neon about the project's video and audio. */
export function GeminiChatSidebar({ projectId }: { projectId: string }) {
	return (
		<Sidebar side="right">
			<GeminiSidebarResizeHandle />
			<GeminiChatHeader projectId={projectId} />
			<SidebarContent className="min-w-0 overflow-hidden">
				<GeminiChatSurface projectId={projectId} variant="sidebar" />
			</SidebarContent>
		</Sidebar>
	);
}

function GeminiChatHeader({ projectId }: { projectId: string }) {
	const hasConversation = useGeminiChatStore(
		(state) => state.messages.length > 0 || state.draftAttachments.length > 0 ||
			Boolean(state.draftText || state.draftStyle),
	);
	const { isMobile, setOpen, setOpenMobile } = useSidebar();

	return (
		<SidebarHeader className="h-[3.4rem] min-w-0 shrink-0 flex-row items-center gap-1 overflow-hidden border-b px-3 py-0">
			<HugeiconsIcon icon={GoogleGeminiIcon} className="text-primary-strong size-4.5 shrink-0" />
			<div className="ml-1 flex min-w-0 flex-1 flex-col leading-tight">
				<span className="truncate text-sm font-medium">AI Assistant</span>
				<span className="text-muted-foreground truncate text-[0.65rem]">
					Video &amp; timeline assistant
				</span>
			</div>
			<GeminiContextMeter />
			<GeminiIconAction
				label="New chat"
				disabled={!hasConversation}
				onClick={() => startNewChat({ projectId })}
			>
				<HugeiconsIcon icon={MessageAdd01Icon} />
			</GeminiIconAction>
			<GeminiIconAction
				label="Close"
				onClick={() => (isMobile ? setOpenMobile(false) : setOpen(false))}
			>
				<HugeiconsIcon icon={Cancel01Icon} />
			</GeminiIconAction>
		</SidebarHeader>
	);
}
