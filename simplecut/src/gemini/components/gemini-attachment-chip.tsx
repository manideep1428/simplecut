"use client";

import { useEffect, useRef, useState } from "react";
import {
	Cancel01Icon, Image02Icon, PauseIcon, PlayIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { GeminiAttachment } from "@/gemini/chat-store";
import {
	attachedFileObjects, attachmentLabel, attachmentPreviewPath, attachmentWaveform,
} from "@/gemini/attachment-preview";
import { formatBytes, formatClock } from "@/gemini/media";
import { bavkFetch } from "@/lib/bavk-client";
import { cn } from "@/utils/ui";

function usePreview(attachment: GeminiAttachment, active: boolean) {
	const file = attachedFileObjects.get(attachment.id);
	const path = attachmentPreviewPath(attachment);
	const [media, setMedia] = useState<{ src: string; blob: Blob }>();
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		if (!active) return;
		const controller = new AbortController();
		let src: string | undefined;
		async function load() {
			let blob: Blob | undefined = file;
			if (!blob && path) {
				const response = await bavkFetch(path, { signal: controller.signal, cache: "no-store" });
				if (!response.ok) throw new Error();
				blob = await response.blob();
			}
			if (controller.signal.aborted) return;
			if (!blob?.size) throw new Error();
			src = URL.createObjectURL(blob);
			setMedia({ src, blob });
		}
		setFailed(false);
		void load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
		return () => {
			controller.abort();
			if (src) URL.revokeObjectURL(src);
			setMedia(undefined);
		};
	}, [active, file, file ? undefined : path]);
	return { media, failed, fail: () => setFailed(true) };
}

type PreviewProps = { attachment: GeminiAttachment };
let playing: HTMLMediaElement | null = null;

function playExclusively(element: HTMLMediaElement) {
	if (playing !== element) playing?.pause();
	playing = element;
}

function AudioPreview({ attachment }: PreviewProps) {
	const player = useRef<HTMLAudioElement>(null);
	const [requested, setRequested] = useState(false);
	const [pending, setPending] = useState(false);
	const [isPlaying, setPlaying] = useState(false);
	const [time, setTime] = useState(0);
	const [duration, setDuration] = useState(attachment.durationSeconds ?? 0);
	const [peaks, setPeaks] = useState<number[]>();
	const { media, failed, fail } = usePreview(attachment, requested || attachedFileObjects.has(attachment.id));
	const ratio = duration ? Math.min(1, time / duration) : 0;

	useEffect(() => {
		if (!media) return;
		let cancelled = false;
		attachmentWaveform(media.blob, duration)?.then(values => {
			if (!cancelled) setPeaks(values);
		}).catch(() => { /* The native player may still support this codec. */ });
		return () => { cancelled = true; };
	}, [media, duration]);

	useEffect(() => {
		const audio = player.current;
		return () => {
			audio?.pause();
			if (playing === audio) playing = null;
		};
	}, []);

	useEffect(() => {
		if (!pending || !media || !player.current) return;
		const audio = player.current;
		let active = true;
		void audio.play().catch(() => {
			if (active) setPending(false);
		});
		return () => { active = false; };
	}, [pending, media]);

	if (failed) return <span className="truncate px-3 text-xs">Audio preview unavailable</span>;
	return (
		<div className="flex min-w-0 flex-1 items-center gap-2 pl-1.5 pr-2">
			<audio
				ref={player}
				src={media?.src}
				preload="metadata"
				onLoadedMetadata={e => {
					if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration);
				}}
				onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
				onPlay={e => { playExclusively(e.currentTarget); setPlaying(true); setPending(false); }}
				onPause={() => setPlaying(false)}
				onEnded={() => setPlaying(false)}
				onError={fail}
			/>
			<button type="button" aria-label={`${isPlaying ? "Pause" : "Play"} ${attachment.name}`}
				disabled={pending}
				className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-foreground/10"
				onClick={() => {
					if (isPlaying) player.current?.pause();
					else if (media) void player.current?.play().catch(() => setPending(false));
					else { setRequested(true); setPending(true); }
				}}>
				{pending ? <Spinner className="size-3" /> : <HugeiconsIcon icon={isPlaying ? PauseIcon : PlayIcon} className="size-3.5" />}
			</button>
			<div className="relative flex h-7 min-w-6 flex-1 items-center">
				{peaks ? (
					<svg aria-hidden="true" className="h-5 w-full" viewBox="0 0 114 22" preserveAspectRatio="none">
						{peaks.map((h, i) => (
							<rect key={i} x={3 * i} y={11 - h / 2} width="1.5" height={h} rx="0.75"
								className={i / peaks.length < ratio ? "fill-primary" : "fill-foreground/60"} />
						))}
					</svg>
				) : (
					<div className="h-1 w-full rounded bg-foreground/20">
						<div className="h-full rounded bg-primary" style={{ width: ratio * 100 + "%" }} />
					</div>
				)}
				<input type="range" min="0" max={duration || 1} step="0.01" value={time}
					disabled={!duration || !media} aria-label={`Seek ${attachment.name}`}
					className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
					onChange={e => {
						if (player.current) player.current.currentTime = e.currentTarget.valueAsNumber;
						setTime(e.currentTarget.valueAsNumber);
					}} />
			</div>
			<span className="shrink-0 whitespace-nowrap text-xs font-medium tabular-nums">
				{formatClock({ seconds: Math.floor(time) })} / {duration ? formatClock({ seconds: duration }) : "–:––"}
			</span>
		</div>
	);
}

function VisualPreview({ attachment }: PreviewProps) {
	const [open, setOpen] = useState(false);
	const image = attachment.kind === "image";
	const { media, failed, fail } = usePreview(attachment, image || open);
	const { title, extension } = attachmentLabel(attachment.name, image ? "IMG" : "VIDEO");
	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger type="button" aria-label={`Preview ${attachment.name}`}
				className="flex h-full min-w-0 cursor-pointer items-center gap-2 overflow-hidden rounded-[inherit] hover:bg-foreground/5">
				{image && media && !failed ? (
					<img src={media.src} alt={attachment.name} className="size-full object-cover" onError={fail} />
				) : image ? (
					<span className="grid size-10 place-items-center"><HugeiconsIcon icon={Image02Icon} className="size-4" /></span>
				) : (
					<>
						<span className="ml-2.5 rounded bg-slate-500 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">{extension}</span>
						<span className="truncate pr-3 text-xs font-semibold">{title}</span>
					</>
				)}
			</DialogTrigger>
			<DialogContent className="max-h-[90dvh] min-w-0 overflow-hidden sm:max-w-3xl">
				<DialogTitle className="min-w-0 truncate pr-8 text-sm">{attachment.name}</DialogTitle>
				{failed ? <p role="status">Preview unavailable. This file may have expired or use an unsupported format.</p>
					: !media ? <Spinner className="mx-auto my-12" />
					: image ? <img src={media.src} alt={attachment.name} className="max-h-[72dvh] w-full object-contain" />
					: <video src={media.src} controls playsInline preload="metadata" onError={fail}
							onPlay={e => playExclusively(e.currentTarget)}
							onPause={e => { if (playing === e.currentTarget) playing = null; }}
							className="max-h-[72dvh] w-full rounded-lg bg-black" />}
			</DialogContent>
		</Dialog>
	);
}

export function GeminiAttachmentChip({
	attachment, onRemove, className,
}: PreviewProps & { onRemove?: () => void; className?: string }) {
	const audio = attachment.kind === "audio";
	const image = attachment.kind === "image";
	const busy = attachment.status === "uploading" || attachment.status === "processing";
	const error = attachment.status === "error";
	const progress = Math.round(attachment.progress * 100);
	const status = attachment.status === "processing" ? "Processing" : `Uploading ${progress}%`;
	return (
		<div title={`${attachment.name} · ${busy ? status : formatBytes({ bytes: attachment.sizeBytes })}`}
			className={cn("relative flex h-10 min-w-0 max-w-full cursor-default items-center rounded-lg border border-foreground/15 bg-foreground/[0.035] text-foreground",
				audio ? "w-[288px]" : image ? "w-10" : "max-w-[min(100%,14rem)]",
				error && "h-auto min-h-10 w-auto max-w-full border-destructive/50", className)}>
			{error ? (
				<div role="alert" className="min-w-0 px-2.5 py-1 text-xs">
					<div className="truncate font-medium">{attachment.name}</div>
					<div className="break-words text-destructive">{attachment.error || "Upload failed"}</div>
				</div>
			) : audio ? <AudioPreview attachment={attachment} /> : <VisualPreview attachment={attachment} />}
			{busy && (
				<div role="status" className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 overflow-hidden rounded-full bg-foreground/10">
					<span className="sr-only">{status}</span>
					<div className={cn("h-full bg-primary", attachment.status === "processing" && "motion-safe:animate-pulse")}
						style={{ width: progress + "%" }} />
				</div>
			)}
			{onRemove && (
				<button type="button" onClick={onRemove} aria-label={`Remove ${attachment.name}`}
					className={cn("grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-foreground/75 hover:bg-muted hover:text-foreground",
						audio && !error ? "mr-2" : "absolute -top-1.5 -right-1.5 border border-foreground/15 bg-popover shadow-sm")}>
					<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
				</button>
			)}
		</div>
	);
}
