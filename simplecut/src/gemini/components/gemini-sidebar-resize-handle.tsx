"use client";

import {
	useCallback,
	useEffect,
	useState,
	type KeyboardEvent,
	type PointerEvent,
} from "react";
import { useGeminiChatStore } from "@/gemini/chat-store";
import {
	clampSidebarWidth,
	MAX_GEMINI_SIDEBAR_WIDTH_RATIO,
	MIN_GEMINI_SIDEBAR_WIDTH,
} from "@/gemini/constants";
import { cn } from "@/utils/ui";

/**
 * Drag handle on the left edge of the Gemini Chat Sidebar (side="right").
 * Allows smooth, responsive resizing up to a maximum of 40% of the viewport width.
 * Double-click resets to default width (40% of viewport width).
 */
export function GeminiSidebarResizeHandle({ className }: { className?: string }) {
	const sidebarWidth = useGeminiChatStore((state) => state.sidebarWidth);
	const isSidebarResizing = useGeminiChatStore((state) => state.isSidebarResizing);
	const setSidebarWidth = useGeminiChatStore((state) => state.setSidebarWidth);
	const setSidebarResizing = useGeminiChatStore((state) => state.setSidebarResizing);
	const resetSidebarWidth = useGeminiChatStore((state) => state.resetSidebarWidth);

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

	const maxWidth = Math.max(
		MIN_GEMINI_SIDEBAR_WIDTH,
		Math.floor(windowWidth * MAX_GEMINI_SIDEBAR_WIDTH_RATIO),
	);
	const minWidth = Math.min(MIN_GEMINI_SIDEBAR_WIDTH, maxWidth);
	const currentWidth = clampSidebarWidth(sidebarWidth, windowWidth);
	const currentPercent = Math.round((currentWidth / windowWidth) * 100);

	const handlePointerDown = useCallback(
		(e: PointerEvent<HTMLDivElement>) => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();

			setSidebarResizing(true);

			const onGlobalPointerMove = (moveEvent: globalThis.PointerEvent) => {
				moveEvent.preventDefault();
				const w = window.innerWidth;
				const proposed = w - moveEvent.clientX;
				const clamped = clampSidebarWidth(proposed, w);
				setSidebarWidth(clamped);
			};

			const onGlobalPointerUp = (upEvent: globalThis.PointerEvent) => {
				upEvent.preventDefault();
				window.removeEventListener("pointermove", onGlobalPointerMove);
				window.removeEventListener("pointerup", onGlobalPointerUp);
				window.removeEventListener("pointercancel", onGlobalPointerUp);
				document.body.style.removeProperty("cursor");
				document.body.style.removeProperty("user-select");
				setSidebarResizing(false);
			};

			document.body.style.cursor = "col-resize";
			document.body.style.userSelect = "none";

			window.addEventListener("pointermove", onGlobalPointerMove, { passive: false });
			window.addEventListener("pointerup", onGlobalPointerUp, { passive: false });
			window.addEventListener("pointercancel", onGlobalPointerUp, { passive: false });
		},
		[setSidebarResizing, setSidebarWidth],
	);

	const handleKeyDown = useCallback(
		(e: KeyboardEvent<HTMLDivElement>) => {
			const step = e.shiftKey ? 40 : 16;
			const w = typeof window !== "undefined" ? window.innerWidth : 1440;
			if (e.key === "ArrowLeft") {
				// Moving left expands the right-anchored sidebar (up to max 40%)
				e.preventDefault();
				setSidebarWidth(clampSidebarWidth(currentWidth + step, w));
			} else if (e.key === "ArrowRight") {
				// Moving right shrinks the right-anchored sidebar
				e.preventDefault();
				setSidebarWidth(clampSidebarWidth(currentWidth - step, w));
			} else if (e.key === "Home") {
				e.preventDefault();
				setSidebarWidth(minWidth);
			} else if (e.key === "End") {
				e.preventDefault();
				setSidebarWidth(maxWidth);
			} else if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				resetSidebarWidth();
			}
		},
		[currentWidth, maxWidth, minWidth, resetSidebarWidth, setSidebarWidth],
	);

	return (
		<div
			role="separator"
			tabIndex={0}
			aria-orientation="vertical"
			aria-label="Resize AI chat sidebar"
			aria-valuenow={currentWidth}
			aria-valuemin={minWidth}
			aria-valuemax={maxWidth}
			title={`Resize sidebar: ${currentWidth}px (${currentPercent}% of screen, max 40%). Drag to resize, double-click to reset.`}
			onPointerDown={handlePointerDown}
			onDoubleClick={resetSidebarWidth}
			onKeyDown={handleKeyDown}
			className={cn(
				"group/resize absolute inset-y-0 -left-2 z-50 hidden w-4 cursor-col-resize select-none touch-none items-center justify-center outline-none md:flex",
				isSidebarResizing && "cursor-col-resize",
				className,
			)}
		>
			{/* Center dividing line */}
			<div
				className={cn(
					"h-full w-[2px] transition-colors duration-150",
					isSidebarResizing
						? "bg-primary"
						: "bg-transparent group-hover/resize:bg-primary/50 group-focus-visible/resize:bg-primary/60",
				)}
			/>
			{/* Resizable handle grip indicator (matches SimpleCut ResizableHandle style) */}
			<div
				className={cn(
					"pointer-events-none absolute top-1/2 -translate-y-1/2 flex h-8 w-1 items-center justify-center rounded-full transition-all duration-150",
					isSidebarResizing
						? "bg-primary opacity-100 scale-y-125 shadow-md ring-2 ring-primary/30"
						: "bg-muted-foreground/40 opacity-70 group-hover/resize:opacity-100 group-hover/resize:bg-primary/70",
				)}
			/>
		</div>
	);
}
