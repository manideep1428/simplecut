"use client";

import { Streamdown } from "streamdown";
import { cn } from "@/utils/ui";

// Streamdown's heading sizes are made for full pages; scale them to the sidebar.
const SIDEBAR_MARKDOWN_CLASS =
	"min-w-0 space-y-2.5 text-sm/relaxed wrap-break-word [&_h1]:text-base [&_h2]:text-base [&_h3]:text-sm [&_h4]:text-sm [&_h5]:text-sm [&_h6]:text-sm [&_h1]:mt-4 [&_h2]:mt-4 [&_h3]:mt-3 [&_h4]:mt-3 [&_h1]:mb-1 [&_h2]:mb-1 [&_h3]:mb-1 [&_h4]:mb-1";

/**
 * Renders model output. Streamdown copes with half-finished Markdown while it
 * streams, sanitizes HTML and asks before opening links.
 */
export function GeminiMarkdown({
	text,
	isStreaming,
	className,
}: {
	text: string;
	isStreaming: boolean;
	className?: string;
}) {
	return (
		<Streamdown
			className={cn(SIDEBAR_MARKDOWN_CLASS, className)}
			isAnimating={isStreaming}
			controls={{ code: true, table: false, mermaid: false }}
		>
			{text}
		</Streamdown>
	);
}
