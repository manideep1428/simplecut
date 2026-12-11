"use client";

import { Streamdown } from "streamdown";
import { cn } from "@/utils/ui";

// Streamdown's heading sizes are made for full pages; scale them to the sidebar.
const SIDEBAR_MARKDOWN_CLASS =
	"min-w-0 space-y-2.5 text-sm/relaxed text-foreground/95 wrap-break-word [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_h1]:text-base [&_h2]:text-[0.95rem] [&_h3]:text-sm [&_h4]:text-sm [&_h5]:text-sm [&_h6]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-medium [&_h4]:font-medium [&_h1]:tracking-tight [&_h2]:tracking-tight [&_h1]:mt-4 [&_h2]:mt-3.5 [&_h3]:mt-3 [&_h4]:mt-2.5 [&_h1]:mb-1 [&_h2]:mb-1 [&_h3]:mb-1 [&_h4]:mb-1 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_blockquote]:my-2.5 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.82em] [&_pre]:my-2.5 [&_pre]:rounded-xl [&_pre]:border [&_pre]:border-border/80 [&_pre]:bg-muted/40 [&_pre]:p-3 [&_hr]:my-3 [&_hr]:border-border/60";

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
