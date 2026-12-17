"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { bavkFetch } from "@/lib/bavk-client";
import { cn } from "@/utils/ui";
import {
	filterPlugins,
	insertPlugin,
	learnStylePlugin,
	mentionAt,
	pluginSummaries,
	type ChatPlugin,
	type StyleMention,
} from "../plugin-mentions";

export function usePluginPicker(
	text: string,
	change: (value: string) => void,
	styles: readonly StyleMention[] = [],
) {
	const input = useRef<HTMLTextAreaElement>(null);
	const id = useId();
	const [selection, setSelection] = useState<{ text: string; cursor: number }>();
	const [plugins, setPlugins] = useState<ChatPlugin[]>();
	const [error, setError] = useState(false);
	const [highlighted, setHighlighted] = useState<string>();
	const [position, setPosition] = useState<React.CSSProperties>();
	const available = [learnStylePlugin, ...(plugins ?? [])];
	const match = selection?.text === text
		? mentionAt(text, selection.cursor, [...styles, ...available])
		: undefined;
	const open = !!match;
	const styleResults = match ? filterPlugins(styles, match.query) : [];
	const pluginResults = match ? filterPlugins(available, match.query) : [];
	const results = [...styleResults, ...pluginResults];
	const query = match?.query.toLowerCase();
	const exact = results.findIndex(p => p.name === query || p.displayName.toLowerCase() === query);
	const movedTo = results.findIndex(p => p.name === highlighted);
	const index = movedTo >= 0 ? movedTo : Math.max(0, exact);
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
				setPlugins(body.plugins
					.filter((p: ChatPlugin) => p.name !== learnStylePlugin.name)
					.map((p: ChatPlugin) => ({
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
			const width = Math.min(332, box.width, window.innerWidth - 24);
			setPosition({
				width, left: Math.max(12, Math.min(box.left, window.innerWidth - width - 12)),
				maxHeight: Math.min(288, Math.max(88, room)),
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
		if (active?.name) document.getElementById(id + index)?.scrollIntoView({ block: "nearest" });
	}, [index, active?.name, id]);

	function track(el: HTMLTextAreaElement) {
		// A keyup can emit a select event without moving the caret. Keep the
		// highlighted option when the user navigates the list with arrow keys.
		if (el.selectionStart === el.selectionEnd && selection?.text === el.value &&
			selection.cursor === el.selectionStart) return;
		setSelection(el.selectionStart === el.selectionEnd
			? { text: el.value, cursor: el.selectionStart } : undefined);
		setHighlighted(undefined);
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
			const next = (index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
			setHighlighted(results[next].name);
		} else if (!event.shiftKey && (event.key === "Enter" || event.key === "Tab") && active) {
			// A complete typed style or command can be submitted directly.
			if (event.key === "Enter" && movedTo < 0 && exact === index &&
				(active === learnStylePlugin || "skillId" in active)) return false;
			choose(active);
		} else if (event.key !== "Enter" || event.shiftKey || plugins || error) return false;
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
				<div id={id} role="listbox" aria-label="Styles and plugins"
					className="scrollbar-compact min-h-0 divide-y divide-border overflow-y-auto overscroll-contain pr-0.5">
					{[
						{ title: "My styles", options: styleResults, offset: 0 },
						{ title: "Plugins", options: pluginResults, offset: styleResults.length },
					].map(({ title, options, offset }) => options.length > 0 && (
						<div key={title} role="group" aria-label={title} className="py-0.5">
							<div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground">
								{title}
								{offset === 0 && <span aria-hidden="true" className="text-[10px]">↑ ↓ &nbsp; Enter</span>}
							</div>
							{options.map((plugin, i) => (
								<button type="button" role="option" tabIndex={-1} aria-selected={offset + i === index}
									key={plugin.name} id={id + (offset + i)} onClick={() => choose(plugin)} title={plugin.description}
									className={cn("block w-full cursor-pointer rounded-lg px-2 py-1.5 text-left hover:bg-muted",
										offset + i === index && "bg-accent text-accent-foreground")}>
									<span className="block truncate text-[12px]/4 font-medium"><span className="text-primary-strong">@</span>{plugin.displayName}</span>
									<span className="block truncate text-[11px]/4 text-muted-foreground">
										{"skillId" in plugin ? plugin.description : pluginSummaries[plugin.name] ?? plugin.description}
									</span>
								</button>
							))}
						</div>
					))}
				</div>
				{(!plugins || !results.length) && <div role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
					{error ? "Couldn’t load more plugins. Type @ again to retry." : plugins ? "No matching styles or plugins" : "Loading plugins…"}
				</div>}
			</div>, document.body,
		),
	};
}
