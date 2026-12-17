"use client";

import { useId, useState } from "react";
import { ArrowDown01Icon, Loading03Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { GeminiModelMessage } from "@/gemini/chat-store";
import type { analysisSubject } from "@/gemini/chat-turn";

/** Only show observable progress and confirmed tools, including for saved replies. */
export function GeminiTurnStatus({
	message,
	subject,
	onStop,
}: {
	message: GeminiModelMessage;
	subject: ReturnType<typeof analysisSubject>;
	onStop: () => void;
}) {
	const [expanded, setExpanded] = useState(false);
	const historyId = useId();
	const active = message.status === "pending" || message.status === "streaming";
	if (message.edit) return null;
	if (!active) {
		const tools = message.toolLabels ?? [];
		if (tools.length > 1) {
			return (
				<details className="text-xs text-muted-foreground">
					<summary className="w-fit cursor-pointer hover:text-foreground">
						{tools.length} completed steps
					</summary>
					<ol className="mt-2 space-y-1 border-l border-border pl-3">
						{tools.map((label, index) => <li key={index}>{label}</li>)}
					</ol>
				</details>
			);
		}
		if (message.transform || message.status !== "done" || message.text.trim()) return null;
		if (!tools.length) return <p className="text-sm text-muted-foreground">No reply was returned.</p>;
		return (
			<div className="flex items-center gap-1.5 text-sm">
				<HugeiconsIcon icon={Tick02Icon} className="size-4 text-primary" />
				{tools[0]}
			</div>
		);
	}

	const progress = message.liveProgress;
	if (!progress && message.text.trim()) return null;
	const step = progress?.step || (subject === "request" ? "Working on your request" : "Checking your " + subject);
	const { current, total, detail } = progress ?? {};
	const percent = typeof current === "number" && Number.isFinite(current) &&
		typeof total === "number" && Number.isFinite(total) && total > 0
		? Math.min(100, Math.max(0, Math.round(current / total * 100)))
		: undefined;
	const history = progress?.updates?.slice(0, -1) ?? [];
	return (
		<div className="min-w-0 rounded-xl border border-border bg-card px-3 py-2.5">
			<div className="flex items-center gap-2">
				<HugeiconsIcon icon={Loading03Icon} aria-hidden="true"
					className="size-4 shrink-0 text-primary motion-safe:animate-spin" />
				<div role="status" className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm leading-snug [overflow-wrap:anywhere]">
					<span className="font-medium">{step}</span>
					{detail && detail !== step && (
						<span className="text-xs text-muted-foreground">{detail}</span>
					)}
				</div>
				{history.length > 0 && (
					<button type="button" aria-label="Previous steps" aria-expanded={expanded}
						aria-controls={historyId} title="Previous steps"
						onClick={() => setExpanded(value => !value)}
						className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
						<HugeiconsIcon icon={ArrowDown01Icon} className={expanded ? "size-4 rotate-180" : "size-4"} />
					</button>
				)}
				{percent !== undefined && (
					<span className="text-xs text-muted-foreground tabular-nums">{percent}%</span>
				)}
				<button type="button" onClick={onStop}
					className="h-7 shrink-0 rounded-lg border border-border px-2.5 text-xs font-medium hover:bg-muted">
					Stop
				</button>
			</div>
			{percent !== undefined && (
				<div role="progressbar" aria-label={step} aria-valuenow={percent}
					className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
					<div className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-150"
						style={{ width: percent + "%" }} />
				</div>
			)}
			{history.length > 0 && (
				<ol id={historyId} hidden={!expanded}
					className="mt-3 space-y-1 border-l border-border pl-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">
					{history.map((entry, i) => <li key={i}>{entry}</li>)}
				</ol>
			)}
		</div>
	);
}
