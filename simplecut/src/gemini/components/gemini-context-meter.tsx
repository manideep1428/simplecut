"use client";

import { Button } from "@/components/ui/button";
import {
	HoverCard,
	HoverCardContent,
	HoverCardTrigger,
} from "@/components/ui/hover-card";
import { Progress } from "@/components/ui/progress";
import { useGeminiChatStore } from "@/gemini/chat-store";
import { GEMINI_CONTEXT_WINDOW_TOKENS } from "@/gemini/constants";

function formatTokens({ tokens }: { tokens: number }): string {
	if (tokens < 1_000) return String(tokens);
	if (tokens < 1_000_000) {
		return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
	}
	return `${(tokens / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
}

/**
 * How much of the 1M-token window the conversation uses, from the last
 * turn's usage. That turn's input includes the whole history and its media.
 */
export function GeminiContextMeter() {
	const usage = useGeminiChatStore((state) => state.usage);
	const used = usage?.totalTokens ?? 0;
	const percent = (used / GEMINI_CONTEXT_WINDOW_TOKENS) * 100;
	const percentLabel =
		percent > 0 && percent < 10 ? percent.toFixed(1) : Math.round(percent);

	const rows = usage
		? [
				{ label: "Input, including media", value: usage.inputTokens },
				{ label: "Cached input", value: usage.cachedTokens },
				{ label: "Thinking", value: usage.thoughtTokens },
				{ label: "Output", value: usage.outputTokens },
				{ label: "Video processing", value: usage.toolUseTokens },
			].filter((row) => row.value > 0)
		: [];

	return (
		<HoverCard>
			<HoverCardTrigger
				delay={10}
				closeDelay={100}
				render={
					<Button
						variant="ghost"
						size="sm"
						className="text-muted-foreground tabular-nums"
						aria-label={`${percentLabel}% of the context window used`}
					/>
				}
			>
				{percentLabel}%
			</HoverCardTrigger>
			<HoverCardContent align="end" className="flex w-64 flex-col gap-3">
				<div className="flex items-center justify-between gap-3">
					<span className="font-medium">Context</span>
					<span className="text-muted-foreground tabular-nums">
						{formatTokens({ tokens: used })} /{" "}
						{formatTokens({ tokens: GEMINI_CONTEXT_WINDOW_TOKENS })}
					</span>
				</div>
				<Progress value={Math.min(100, percent)} aria-label="Context used" />
				{rows.length > 0 && (
					<div className="flex flex-col gap-1">
						{rows.map((row) => (
							<div key={row.label} className="flex justify-between gap-3">
								<span className="text-muted-foreground">{row.label}</span>
								<span className="tabular-nums">
									{formatTokens({ tokens: row.value })}
								</span>
							</div>
						))}
					</div>
				)}
				<p className="text-muted-foreground">
					The assistant shares one window between input, thinking and output. A
					minute of video uses about 6k tokens, a minute of audio about 2k.
				</p>
			</HoverCardContent>
		</HoverCard>
	);
}
