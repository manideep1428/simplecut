"use client";

import { toClientBackendUrl } from "@/lib/env-config";
import { useEffect, useRef, useState } from "react";
import {
	AudioLines,
	ChevronLeft,
	ChevronRight,
	ExternalLink,
	Pause,
	Play,
	Plus,
	RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/editor-ui/button";
import { Input } from "@/components/editor-ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/editor-ui/select";
import { Spinner } from "@/components/editor-ui/spinner";
import { useEditor } from "@/editor/use-editor";
import {
	SOUND_EFFECT_PRESETS,
	type OpenverseLengthFilter,
	type OpenverseLicenseTypeFilter,
	type OpenverseSoundEffect,
	type OpenverseSourceFilter,
} from "@/sound-effects/types";
import { useSoundEffectsStore } from "@/sound-effects/sound-effects-store";
import {
	insertOpenverseSoundEffect,
	toLibraryAttribution,
} from "@/sound-effects/timeline-insert";
import { cn } from "@/utils/ui";
import type { MediaTime } from "@/wasm";

let sharedAudioEl: HTMLAudioElement | null = null;
const emptyDragImageSrc =
	"data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=";

function formatSfxDuration(seconds: number, durationMs?: number): string {
	if (typeof durationMs === "number" && durationMs > 0 && durationMs < 1000) {
		return `${Math.round(durationMs)}ms`;
	}
	if (seconds < 60) {
		return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
	}
	const mins = Math.floor(seconds / 60);
	const secs = Math.round(seconds % 60);
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function SoundEffectsBrowser({
	targetStartTimeTicks,
	compact = false,
	onAdded,
}: {
	targetStartTimeTicks?: MediaTime;
	compact?: boolean;
	onAdded?: (effect: OpenverseSoundEffect) => void;
}) {
	const editor = useEditor();
	const {
		query,
		presetId,
		source,
		length,
		licenseType,
		page,
		pageCount,
		resultCount,
		results,
		waveforms,
		isLoading,
		error,
		hasLoadedInitial,
		playingId,
		setQuery,
		setPreset,
		setSource,
		setLength,
		setLicenseType,
		setPlayingId,
		search,
		loadWaveform,
	} = useSoundEffectsStore();

	const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [draftQuery, setDraftQuery] = useState(query);

	useEffect(() => {
		setDraftQuery(query);
	}, [query]);

	useEffect(() => {
		if (!hasLoadedInitial && !isLoading) {
			void search({ page: 1 });
		}
	}, [hasLoadedInitial, isLoading, search]);

	useEffect(() => {
		return () => {
			if (debounceRef.current) clearTimeout(debounceRef.current);
		};
	}, []);

	const handleInputChange = (nextValue: string) => {
		setDraftQuery(nextValue);
		setQuery(nextValue);
		if (debounceRef.current) clearTimeout(debounceRef.current);
		debounceRef.current = setTimeout(() => {
			void search({ page: 1 });
		}, 380);
	};

	const handleTogglePreview = (effect: OpenverseSoundEffect) => {
		if (playingId === effect.id && sharedAudioEl) {
			sharedAudioEl.pause();
			sharedAudioEl.currentTime = 0;
			setPlayingId(null);
			return;
		}

		if (sharedAudioEl) {
			sharedAudioEl.pause();
			sharedAudioEl.currentTime = 0;
		}

		const audio = new Audio(toClientBackendUrl(effect.streamUrl) || effect.url);
		sharedAudioEl = audio;
		setPlayingId(effect.id);
		void loadWaveform(effect);

		audio.onended = () => {
			if (sharedAudioEl === audio) {
				setPlayingId(null);
			}
		};
		audio.onerror = () => {
			if (sharedAudioEl === audio) {
				setPlayingId(null);
			}
			toast.error(`Couldn't play "${effect.title}"`);
		};
		void audio.play().catch(() => {
			setPlayingId(null);
		});
	};

	const handleAdd = (effect: OpenverseSoundEffect) => {
		const inserted = insertOpenverseSoundEffect({
			editor,
			effect,
			startTimeTicks: targetStartTimeTicks,
		});
		if (!inserted) {
			toast.error("Sound effect audio URL is missing.");
			return;
		}
		onAdded?.(effect);
		toast.success(`Added "${effect.title}" to timeline`, {
			action: {
				label: "Undo",
				onClick: () => editor.command.undo(),
			},
		});
	};

	return (
		<div className={cn("flex h-full min-h-0 flex-col", compact ? "gap-2" : "gap-2.5")}>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					if (debounceRef.current) clearTimeout(debounceRef.current);
					setQuery(draftQuery);
					void search({ page: 1 });
				}}
				className="flex items-center gap-1.5"
			>
				<Input
					size="sm"
					variant="default"
					placeholder="Search Openverse sound effects..."
					value={draftQuery}
					onChange={(e) => handleInputChange(e.target.value)}
					showClearIcon
					onClear={() => {
						setDraftQuery("");
						setQuery("");
						void search({ page: 1 });
					}}
					className="w-full text-xs"
					containerClassName="flex-1"
				/>
				<Button
					type="submit"
					size="sm"
					variant="secondary"
					className="h-8 shrink-0 px-2.5 text-xs"
					disabled={isLoading}
				>
					Search
				</Button>
			</form>

			<div className="flex flex-wrap gap-1">
				{SOUND_EFFECT_PRESETS.map((preset) => {
					const active = presetId === preset.id;
					return (
						<button
							key={preset.id}
							type="button"
							onClick={() => setPreset(preset.id)}
							className={cn(
								"rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
								active
									? "bg-primary text-black"
									: "bg-muted/70 text-foreground/80 hover:bg-muted hover:text-foreground",
							)}
						>
							{preset.label}
						</button>
					);
				})}
			</div>

			<div className="grid grid-cols-3 gap-1.5">
				<Select
					value={length}
					onValueChange={(value) => setLength(value as OpenverseLengthFilter)}
				>
					<SelectTrigger className="h-7 px-2 text-[11px]" aria-label="Duration filter">
						<SelectValue placeholder="Length" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="shortest">Shortest (&lt;30s)</SelectItem>
						<SelectItem value="short">Short (&lt;2m)</SelectItem>
						<SelectItem value="medium">Medium</SelectItem>
						<SelectItem value="all">Any length</SelectItem>
					</SelectContent>
				</Select>

				<Select
					value={licenseType}
					onValueChange={(value) => setLicenseType(value as OpenverseLicenseTypeFilter)}
				>
					<SelectTrigger className="h-7 px-2 text-[11px]" aria-label="License filter">
						<SelectValue placeholder="License" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="all">All CC</SelectItem>
						<SelectItem value="commercial">Commercial</SelectItem>
						<SelectItem value="modification">Modify OK</SelectItem>
					</SelectContent>
				</Select>

				<Select
					value={source}
					onValueChange={(value) => setSource(value as OpenverseSourceFilter)}
				>
					<SelectTrigger className="h-7 px-2 text-[11px]" aria-label="Source filter">
						<SelectValue placeholder="Source" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="freesound">Freesound</SelectItem>
						<SelectItem value="all">All Sources</SelectItem>
						<SelectItem value="wikimedia_audio">Wikimedia</SelectItem>
						<SelectItem value="jamendo">Jamendo</SelectItem>
					</SelectContent>
				</Select>
			</div>

			<div className="flex items-center justify-between text-[11px] text-muted-foreground">
				<span>
					{isLoading
						? "Searching Openverse..."
						: `${resultCount.toLocaleString()} Openverse audio match${resultCount === 1 ? "" : "es"}`}
				</span>
				<button
					type="button"
					onClick={() => void search({ page: 1 })}
					className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer"
					title="Refresh Openverse results"
				>
					<RefreshCw className={cn("size-3", isLoading && "animate-spin")} />
					Refresh
				</button>
			</div>

			<div className="min-h-0 flex-1 overflow-y-auto pr-0.5 space-y-1.5">
				{isLoading && results.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
						<Spinner className="size-4" />
						<span>Fetching sound effects from Openverse API...</span>
					</div>
				) : error ? (
					<div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive space-y-2">
						<p>{error}</p>
						<Button
							type="button"
							size="sm"
							variant="outline"
							className="h-7 text-xs"
							onClick={() => void search({ page })}
						>
							Retry
						</Button>
					</div>
				) : results.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center text-xs text-muted-foreground">
						<AudioLines className="size-6 opacity-50" />
						<p>No sound effects found.</p>
						<p className="text-[11px] opacity-75">
							Try keywords like &quot;whoosh&quot;, &quot;pop&quot;, or switch Source to All.
						</p>
					</div>
				) : (
					results.map((effect) => (
						<SoundEffectRow
							key={effect.id}
							effect={effect}
							isPlaying={playingId === effect.id}
							waveformPoints={waveforms[effect.id]}
							onTogglePlay={() => handleTogglePreview(effect)}
							onAdd={() => handleAdd(effect)}
							onHover={() => void loadWaveform(effect)}
							onDragStart={(event) => {
								const emptyImg = new window.Image();
								emptyImg.src = emptyDragImageSrc;
								event.dataTransfer.setDragImage(emptyImg, 0, 0);
								editor.timeline.dragSource.begin({
									dataTransfer: event.dataTransfer,
									dragData: {
										id: effect.id,
										name: effect.title,
										type: "library-audio",
										sourceUrl: toClientBackendUrl(effect.streamUrl) || effect.url,
										durationSeconds: effect.durationSeconds,
										attribution: toLibraryAttribution(effect),
									},
								});
							}}
							onDragEnd={() => {
								editor.timeline.dragSource.end();
							}}
						/>
					))
				)}
			</div>

			{pageCount > 1 && (
				<div className="flex items-center justify-between border-t pt-2 text-[11px] text-muted-foreground shrink-0">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						className="h-6 px-2 text-[11px]"
						disabled={page <= 1 || isLoading}
						onClick={() => void search({ page: Math.max(1, page - 1) })}
					>
						<ChevronLeft className="mr-0.5 size-3" />
						Prev
					</Button>
					<span>
						Page {page} of {pageCount}
					</span>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						className="h-6 px-2 text-[11px]"
						disabled={page >= pageCount || isLoading}
						onClick={() => void search({ page: Math.min(pageCount, page + 1) })}
					>
						Next
						<ChevronRight className="ml-0.5 size-3" />
					</Button>
				</div>
			)}
		</div>
	);
}

function SoundEffectRow({
	effect,
	isPlaying,
	waveformPoints,
	onTogglePlay,
	onAdd,
	onHover,
	onDragStart,
	onDragEnd,
}: {
	effect: OpenverseSoundEffect;
	isPlaying: boolean;
	waveformPoints?: number[];
	onTogglePlay: () => void;
	onAdd: () => void;
	onHover: () => void;
	onDragStart: (event: React.DragEvent<HTMLDivElement>) => void;
	onDragEnd: () => void;
}) {
	const bars =
		waveformPoints && waveformPoints.length > 0
			? waveformPoints.slice(0, 24)
			: buildFallbackWaveformBars(effect.id, 24);

	return (
		<div
			draggable
			onMouseEnter={onHover}
			onDragStart={onDragStart}
			onDragEnd={onDragEnd}
			className={cn(
				"group flex items-center gap-2 rounded-md border px-2 py-1.5 transition-colors cursor-grab active:cursor-grabbing",
				isPlaying
					? "border-primary/50 bg-primary/5"
					: "border-border/70 bg-muted/20 hover:bg-muted/45",
			)}
		>
			<button
				type="button"
				onClick={onTogglePlay}
				aria-label={isPlaying ? `Stop ${effect.title}` : `Preview ${effect.title}`}
				className={cn(
					"flex size-7 shrink-0 items-center justify-center rounded-full border transition-colors cursor-pointer",
					isPlaying
						? "border-primary bg-primary text-black"
						: "border-border bg-background text-foreground hover:border-primary/60",
				)}
			>
				{isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5 ml-0.5" />}
			</button>

			<div className="min-w-0 flex-1">
				<div className="flex items-center justify-between gap-1.5">
					<p className="truncate text-xs font-medium text-foreground" title={effect.title}>
						{effect.title}
					</p>
					<span className="shrink-0 font-mono text-[10px] text-muted-foreground">
						{formatSfxDuration(effect.durationSeconds, effect.durationMs)}
					</span>
				</div>

				<div className="mt-1 flex h-3 items-end gap-[2px] opacity-80">
					{bars.map((val, idx) => (
						<span
							key={idx}
							className={cn(
								"flex-1 rounded-xs transition-colors",
								isPlaying ? "bg-primary" : "bg-foreground/30 group-hover:bg-foreground/50",
							)}
							style={{ height: `${Math.max(18, Math.round(val * 100))}%` }}
						/>
					))}
				</div>

				<div className="mt-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
					{effect.license && (
						<span className="rounded bg-background/80 px-1 py-0.2 uppercase font-mono">
							{effect.license}
						</span>
					)}
					{effect.creator && (
						<span className="truncate max-w-[110px]" title={effect.attribution || effect.creator}>
							by {effect.creator}
						</span>
					)}
					{effect.foreignLandingUrl && (
						<a
							href={effect.foreignLandingUrl}
							target="_blank"
							rel="noreferrer"
							onClick={(e) => e.stopPropagation()}
							className="inline-flex items-center hover:text-foreground"
							title={effect.attribution || "Open source page on Openverse provider"}
						>
							<ExternalLink className="size-2.5" />
						</a>
					)}
				</div>
			</div>

			<Button
				type="button"
				size="icon"
				variant="secondary"
				onClick={onAdd}
				aria-label={`Add ${effect.title} to timeline`}
				title="Add to audio track (or drag onto timeline)"
				className="size-7 shrink-0 cursor-pointer"
			>
				<Plus className="size-3.5" />
			</Button>
		</div>
	);
}

function buildFallbackWaveformBars(seed: string, count: number): number[] {
	let hash = 2166136261;
	for (let i = 0; i < seed.length; i++) {
		hash ^= seed.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	const out: number[] = [];
	for (let i = 0; i < count; i++) {
		hash ^= i + 1;
		hash = Math.imul(hash, 16777619);
		const norm = ((hash >>> 0) % 100) / 100;
		const envelope = Math.sin(((i + 0.5) / count) * Math.PI);
		out.push(0.2 + norm * 0.8 * (0.4 + envelope * 0.6));
	}
	return out;
}
