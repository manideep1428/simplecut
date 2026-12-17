"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
	AudioLines, Brain, ChevronDown, CircleAlert, Clapperboard, Eye,
	FileText, PencilLine, Search, Square, Wrench,
} from "lucide-react";
import type { GeminiModelMessage } from "@/gemini/chat-store";
import type { analysisSubject } from "@/gemini/chat-turn";
import { formatWorkTime, recordStep, startActivity, type TurnActivity } from "@/gemini/turn-activity";

type Subject = ReturnType<typeof analysisSubject>;
type Row = {
	kind: "thought" | "action" | "tool" | "failed";
	text: string;
	description: string;
	at?: number;
};

const iconColor = "text-black dark:text-zinc-300";
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function ActivityIcon({ kind, text }: Pick<Row, "kind" | "text">) {
	const props = { "aria-hidden": true, strokeWidth: 1.6, className: "size-4 shrink-0 " + iconColor };
	if (kind === "failed") return <CircleAlert {...props} />;
	if (kind === "thought") return <Brain {...props} />;
	if (/audio|music|voice|speech|narration|sound/i.test(text)) return <AudioLines {...props} />;
	if (/caption|transcri|instructions/i.test(text)) return <FileText {...props} />;
	if (/animation|video|render|storyboard/i.test(text)) return <Clapperboard {...props} />;
	if (/check|review|search|verif/i.test(text)) return <Search {...props} />;
	if (/read|preview/i.test(text)) return <Eye {...props} />;
	if (/clip|edit|timeline|effect|camera/i.test(text)) return <PencilLine {...props} />;
	return <Wrench {...props} />;
}

// Public progress summaries are based on the observed workflow. No model notes,
// file paths, tool arguments, signed URLs or debug payloads are used as details.
function describeStep({ step, detail, at }: TurnActivity["steps"][number], subject: Subject): Row {
	const action = (text: string, description: string): Row => ({ kind: "action", text, description, at });
	const thought = (text: string, description: string): Row => ({ kind: "thought", text, description, at });
	if (step === "Checking project media") {
		const source = subject === "request" ? "project media" : subject;
		return action("Checking " + source, "I’m checking which files are available for this request.");
	}
	if (step === "Reading your request") {
		return thought("Reading your request", "I’m matching your instructions to the available media and editing tools. " +
			(subject === "request" ? "I’ll check what’s available in this project before choosing a tool."
				: "I’ll use the " + subject + " attached to this message as the starting point."));
	}
	if (step.startsWith("Using ")) {
		return action(step, "The selected plugin supplies the editing instructions and tools for this request.");
	}
	if ((step === "Edit planned" || /^\d+ steps planned$/.test(step)) && detail) {
		if (detail === "2D Animations") {
			return thought("Planning the animation", "I’ll use the voiceover to set the timing for each illustrated scene. " +
				"The storyboard will be reviewed before rendering.\n\nI’ll keep the original narration and check the video and audio together before returning the short.");
		}
		return thought(step, "I’ll use " + detail.split(" → ").join(", then ") + ".");
	}
	if (step === "Reading editing instructions") {
		return action(step, "I’m loading the editing rules for the selected skill before running its tools.");
	}
	if (step === "Checking the narration") {
		return action(step, "I’m checking the voice recording before transcribing it.");
	}
	if (/^Transcribing \d+ timed sections of speech$/.test(step)) {
		return action(step, "I’m transcribing the recording in sections so each line can be matched to its timing.");
	}
	const timing = /^Matching illustrations to (\d+(?:\.\d+)?) seconds of speech$/.exec(step);
	if (timing) {
		const duration = formatWorkTime(Math.round(Number(timing[1])) * 1000);
		return thought("Matching scenes to " + duration + " of narration",
			"I’m timing the illustrations to the spoken lines so scene changes follow your voiceover.");
	}
	if (step === "Reviewing the illustrated storyboard" || step === "Checking revised scenes") {
		return action(step === "Checking revised scenes" ? step : "Reviewing the storyboard",
			"I’m checking how the scenes fit the narration and whether the illustrations stay consistent.");
	}
	if (step === "Rendering the approved storyboard with the original voice") {
		return action("Rendering the animation", "The renderer is combining the approved scenes with your original voiceover.");
	}
	if (step === "Verifying the video, audio and timing") {
		return action("Verifying the video", "I’m checking the video, audio and duration before returning the result.");
	}
	if (step.startsWith("Preparing ")) return action(step, "I’m checking the settings for " + step.slice(10) + "." + (detail ? "\n" + detail : ""));
	if (step.startsWith("Switching models for ")) return action(step, "I’m using the fallback model for this step so the same job can continue.");
	return action(step, detail && detail !== step ? detail : "This step was reported by the editing workflow.");
}

function activityRows(message: GeminiModelMessage, subject: Subject) {
	let activity = message.activity;
	// Older conversations saved only the latest progress or completed labels.
	if (!activity) {
		activity = startActivity(0);
		for (const step of message.liveProgress?.updates ?? []) activity = recordStep(activity, step);
		if (!activity.steps.length && message.liveProgress) {
			activity = recordStep(activity, message.liveProgress.step, message.liveProgress.detail);
		}
		activity.tools = (message.toolLabels ?? []).map(label => ({ label, failed: false }));
	}
	const rows: Row[] = [];
	for (let i = 0; i <= activity.tools.length; i++) {
		const tool = activity.tools[i];
		const steps = activity.steps.filter(s => s.after === i);
		// Collapse duplicate announcements within one call, never across calls.
		const labels = new Set<string>();
		if (tool) labels.add(tool.label.toLowerCase());
		for (const { step, detail } of steps) {
			if (step.startsWith("Using ")) labels.add(step.slice(6).toLowerCase());
			if (detail && step.endsWith(" planned")) {
				for (const name of detail.split(" → ")) labels.add(name.toLowerCase());
			}
		}
		for (const item of steps) {
			if (labels.has(item.step.replace(/^Preparing /, "").toLowerCase())) continue;
			const row = describeStep(item, subject);
			if (rows.at(-1)?.text !== row.text) rows.push(row);
		}
		if (tool) {
			const duration = tool.elapsedMs === undefined ? "" : tool.elapsedMs < 1000
				? " in under a second" : " in " + formatWorkTime(tool.elapsedMs);
			rows.push({
				kind: tool.failed ? "failed" : "tool",
				text: tool.failed ? tool.label + " failed" : "Ran " + tool.label,
				description: "Tool " + (i + 1) + (tool.failed ? " failed" : " finished") + duration +
					"." + (tool.output && !tool.failed ? "\n" + tool.output : ""),
				at: tool.at,
			});
		}
	}
	return rows;
}

function ActivityItem({ row, onInspect }: { row: Row; onInspect: () => void }) {
	const [open, setOpen] = useState(false);
	const item = useRef<HTMLLIElement>(null);
	useLayoutEffect(() => {
		const el = item.current;
		const list = el?.parentElement;
		if (!open || !el || !list) return;
		// Move only the inner history. Keep the header visible for long details.
		const bounds = el.getBoundingClientRect();
		const viewport = list.getBoundingClientRect();
		const overflow = bounds.bottom - viewport.bottom;
		if (overflow > 0) list.scrollTop += Math.min(overflow, bounds.top - viewport.top);
	}, [open]);
	const id = useId();
	const time = row.at ? new Date(row.at) : undefined;
	const thought = row.kind === "thought";
	return (
		<li ref={item} className="min-w-0">
			<button type="button" aria-expanded={open} aria-controls={id}
				onClick={() => { if (!open) onInspect(); setOpen(!open); }}
				className="group/step flex min-h-7 w-full items-center gap-2 rounded-sm py-1 text-left text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring">
				<ActivityIcon kind={row.kind} text={row.text} />
				<span className={"min-w-0 flex-1 " + (open ? "text-foreground [overflow-wrap:anywhere]" : "truncate")}>
					{thought && open ? "Thought" : row.text}
				</span>
				{time && (
					<time dateTime={time.toISOString()} className={"shrink-0 text-xs tabular-nums " +
						(open ? "" : "hidden group-hover/step:block group-focus-visible/step:block")}>
						{clock.format(time)}
					</time>
				)}
				<ChevronDown aria-hidden strokeWidth={1.6} className={"size-3.5 shrink-0 transition-transform motion-reduce:transition-none " + iconColor + (open ? "" : " -rotate-90")} />
			</button>
			<div id={id} hidden={!open} className="pt-1 pr-3 pb-3 pl-6 leading-relaxed whitespace-pre-line text-foreground [overflow-wrap:anywhere]">
				{open && row.description}
			</div>
		</li>
	);
}

function ActivityList({ id, rows, expanded, active }: { id: string; rows: Row[]; expanded: boolean; active: boolean }) {
	const list = useRef<HTMLOListElement>(null);
	const following = useRef(true);
	const latest = rows.at(-1);
	useEffect(() => {
		const el = list.current;
		if (active && expanded && el && following.current) el.scrollTop = el.scrollHeight;
	}, [active, expanded, rows.length, latest?.text, latest?.at]);

	return (
		<ol id={id} ref={list} hidden={!expanded}
			onScroll={event => {
				const el = event.currentTarget;
				following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
			}}
			className="scrollbar-compact mt-2 max-h-[min(42vh,22rem)] overflow-y-auto overscroll-contain border-t border-border pt-2 pr-1 text-sm">
			{rows.map((row, index) => (
				<ActivityItem key={[row.at, row.kind, row.text, index].join("/")} row={row}
					onInspect={() => { following.current = false; }} />
			))}
		</ol>
	);
}

function Elapsed({ startedAt }: { startedAt: number }) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, []);
	return now - startedAt >= 1000
		? <span aria-hidden className="ml-1 tabular-nums">for {formatWorkTime(now - startedAt)}</span>
		: null;
}

export function GeminiTurnStatus({
	message, subject, onStop,
}: {
	message: GeminiModelMessage;
	subject: Subject;
	onStop: () => void;
}) {
	const historyId = useId();
	const [open, setOpen] = useState<boolean>();
	if (message.edit) return null;
	const active = message.status === "pending" || message.status === "streaming";
	const { startedAt, endedAt } = message.activity ?? {};
	const rows = activityRows(message, subject);
	const hasHistory = rows.length > 0;
	const hasOutput = Boolean(message.transform || message.text.trim() || message.notice);
	const elapsed = startedAt !== undefined && endedAt !== undefined ? endedAt - startedAt : 0;
	const onlyActivity = !active && message.status === "done" && !hasOutput;
	const expanded = open ?? (active || onlyActivity);
	const thinking = !message.processingSteps && !message.activity?.tools.length &&
		(!message.liveProgress || message.liveProgress.step === "Reading your request" || !hasHistory);
	const { current, total } = message.liveProgress ?? {};
	const percent = !thinking && typeof current === "number" && Number.isFinite(current) &&
		typeof total === "number" && total > 0 && current > 0
		? Math.min(100, Math.round(current * 100 / total)) : undefined;
	if (!active && !hasHistory && onlyActivity) {
		return <p className="text-sm text-muted-foreground">No reply was returned.</p>;
	}
	if (!hasHistory && ((!active && elapsed < 1000) || (active && hasOutput))) return null;

	const label = active
		? thinking ? "Thinking" : "Working"
		: elapsed >= 1000 ? "Worked for " + formatWorkTime(elapsed) : "Activity";
	const heading = (
		<>
			<span className={active ? "motion-safe:animate-pulse" : undefined}>{label}</span>
			{active && startedAt !== undefined && <Elapsed startedAt={startedAt} />}
		</>
	);

	return (
		<div className="min-w-0 leading-relaxed">
			<div className="flex min-h-6 items-center justify-between gap-3 text-muted-foreground">
				{hasHistory ? (
					<button type="button" aria-controls={historyId} aria-expanded={expanded}
						className="flex min-w-0 items-center rounded-sm text-left transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
						onClick={() => setOpen(!expanded)}>
						{heading}
						<ChevronDown aria-hidden strokeWidth={1.6} className={"ml-1 size-4 transition-transform motion-reduce:transition-none " + iconColor + (expanded ? "" : " -rotate-90")} />
					</button>
				) : <span role="status">{heading}</span>}
				{active && (
					<div className="flex shrink-0 items-center gap-2 text-xs">
						{percent !== undefined && <span className="tabular-nums">{percent}%</span>}
						<button type="button" className="flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-muted hover:text-foreground"
							onClick={onStop}>
							<Square aria-hidden strokeWidth={1.6} className={"size-3 " + iconColor} /> Stop
						</button>
					</div>
				)}
			</div>
			{hasHistory && <ActivityList id={historyId} rows={rows} expanded={expanded} active={active} />}
			{active && hasHistory && <span role="status" className="sr-only">{rows.at(-1)?.text}</span>}
		</div>
	);
}
