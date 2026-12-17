"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { bavkFetch } from "@/lib/bavk-client";
import { cn } from "@/utils/ui";
import { filterPlugins, insertPlugin, mentionAt, type ChatPlugin } from "../plugin-mentions";

// Keep built-in descriptions short enough for a single row. The full
// description from the server is also available on hover.
const summaries: Record<string, string> = {
	"2d-animations": "Turn a voiceover into a vertical cartoon",
	"audio-mix": "Fade audio or lower music under speech",
	"clip-motion": "Add zooms and emphasis to clips",
	"html-motion": "Create animated layers in Studio",
	"social-video": "Format vertical videos for social media",
	"story-animation": "Illustrate a voiceover in landscape",
	"video-effects": "Apply face-tracking effects",
};

export function usePluginPicker(text: string, change: (value: string) => void) {
	const input = useRef<HTMLTextAreaElement>(null);
	const id = useId();
	const [selection, setSelection] = useState<{ text: string; cursor: number }>();
	const [plugins, setPlugins] = useState<ChatPlugin[]>();
	const [error, setError] = useState(false);
	const [index, setIndex] = useState(0);
	const [position, setPosition] = useState<React.CSSProperties>();
	const match = selection?.text === text ? mentionAt(text, selection.cursor, plugins) : undefined;
	const open = !!match;
	const results = match && plugins ? filterPlugins(plugins, match.query) : [];
	const active = results[index];

	useEffect(() => {
		if (!open || plugins) return;
		const controller = new AbortController();
		setError(false);
		void bavkFetch("/api/workflow/plugins", { signal: controller.signal })
			.then(async response => {
				if (!response.ok) throw new Error();
				const body = await response.json();
				if (!Array.isArray(body.plugins)) throw new Error();
				setPlugins(body.plugins.map((p: ChatPlugin) => ({
					name: p.name, description: p.description, displayName: p.displayName ?? p.name,
				})));
			})
			.catch(() => { if (!controller.signal.aborted) setError(true); });
		return () => controller.abort();
	}, [open, plugins]);

	useEffect(() => {
		const form = input.current?.form;
		if (!open || !form) return;
		function place() {
			const box = input.current?.getBoundingClientRect();
			const frame = input.current?.form?.getBoundingClientRect();
			if (!box || !frame) return;
			const above = frame.top > window.innerHeight - frame.bottom;
			const room = (above ? frame.top : window.innerHeight - frame.bottom) - 16;
			const width = Math.min(312, box.width, window.innerWidth - 24);
			setPosition({
				width, left: Math.max(12, Math.min(box.left, window.innerWidth - width - 12)),
				maxHeight: Math.min(210, Math.max(88, room)),
				...(above ? { bottom: window.innerHeight - frame.top + 6 } : { top: frame.bottom + 6 }),
			});
		}
		place();
		const observer = new ResizeObserver(place);
		observer.observe(form);
		window.addEventListener("resize", place);
		window.addEventListener("scroll", place, true);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", place);
			window.removeEventListener("scroll", place, true);
		};
	}, [open]);

	useEffect(() => {
		if (active) document.getElementById(id + index)?.scrollIntoView({ block: "nearest" });
	}, [index, active, id]);

	function track(el: HTMLTextAreaElement) {
		// A keyup can emit a select event without moving the caret. Keep the
		// highlighted option when the user navigates the list with arrow keys.
		if (el.selectionStart === el.selectionEnd && selection?.text === el.value &&
			selection.cursor === el.selectionStart) return;
		setSelection(el.selectionStart === el.selectionEnd
			? { text: el.value, cursor: el.selectionStart } : undefined);
		setIndex(0);
	}

	function choose(plugin: ChatPlugin) {
		if (!match) return;
		const next = insertPlugin(text, match, plugin);
		setSelection(undefined);
		change(next.text);
		requestAnimationFrame(() => {
			input.current?.focus();
			input.current?.setSelectionRange(next.cursor, next.cursor);
		});
	}

	function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
		if (!open || event.nativeEvent.isComposing) return false;
		if (event.key === "Escape") setSelection(undefined);
		else if (results.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
			setIndex((index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
		} else if (!event.shiftKey && (event.key === "Enter" || event.key === "Tab") && active) choose(active);
		else if (event.key !== "Enter" || event.shiftKey || plugins || error) return false;
		event.preventDefault();
		event.stopPropagation();
		return true;
	}

	return {
		keyDown,
		inputProps: {
			ref: input,
			"aria-autocomplete": "list" as const,
			"aria-controls": open ? id : undefined,
			"aria-activedescendant": active ? id + index : undefined,
			onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => { change(e.target.value); track(e.target); },
			onSelect: (e: React.SyntheticEvent<HTMLTextAreaElement>) => track(e.currentTarget),
			onBlur: () => setSelection(undefined),
		},
		picker: open && position && createPortal(
			<div style={position}
				onMouseDown={e => e.preventDefault()}
				className="fixed z-[90] flex flex-col overflow-hidden rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
				<div className="flex shrink-0 items-center justify-between px-2 py-1 text-[10px] font-medium text-muted-foreground">
					Plugins <span>↑ ↓ &nbsp; Enter</span>
				</div>
				<div id={id} role="listbox" aria-label="Plugins"
					className="scrollbar-compact min-h-0 overflow-y-auto overscroll-contain pr-0.5">
					{!results.length && <div role="status" className="px-2 pb-1.5 text-xs text-muted-foreground">
						{error ? "Couldn’t load plugins. Type @ again to retry." : plugins ? "No matching plugins" : "Loading plugins…"}
					</div>}
					{results.map((plugin, i) => (
						<button type="button" role="option" tabIndex={-1} aria-selected={i === index}
							key={plugin.name} id={id + i} onClick={() => choose(plugin)} title={plugin.description}
							className={cn("block w-full cursor-pointer rounded-lg px-2 py-1.5 text-left hover:bg-muted",
								i === index && "bg-accent text-accent-foreground")}>
							<span className="block truncate text-[12px]/4 font-medium"><span className="text-muted-foreground">@</span>{plugin.displayName}</span>
							<span className="block truncate text-[11px]/4 text-muted-foreground">{summaries[plugin.name] ?? plugin.description}</span>
						</button>
					))}
				</div>
			</div>, document.body,
		),
	};
}
