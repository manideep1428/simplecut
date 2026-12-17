"use client";

import { useMediaSource } from "@/lib/use-media-source";
import { savedVideoSource } from "@/gemini/chat-turn";
import { resolveMediaSource } from "@/lib/bavk-client";
import { bavkApiUrl, toClientBackendUrl } from "@/lib/env-config";
import { useState } from "react";
import { toast } from "sonner";
import {
	Download04Icon,
	SparklesIcon,
	Video01Icon,
	ArrowDown01Icon,
	ArrowUp01Icon,
	MusicNote03Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EditorCore } from "@/core";
import { captionActions } from "@/captions/commands";
import { insertLyriaMusicTrack } from "@/gemini/music-insert";
import { insertOpenverseSoundEffect } from "@/sound-effects/timeline-insert";
import type { OpenverseSoundEffect } from "@/sound-effects/types";
import type { GeminiTransformResult } from "@/gemini/chat-store";
import { insertRenderedVideoLayer } from "@/studio-layers/timeline";

function formatSrtTime(seconds: number): string {
	const hrs = Math.floor(seconds / 3600);
	const mins = Math.floor((seconds % 3600) / 60);
	const secs = Math.floor(seconds % 60);
	const ms = Math.floor((seconds % 1) * 1000);
	return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function formatShortTime(seconds: number): string {
	const mins = Math.floor(seconds / 60);
	const secs = (seconds % 60).toFixed(1);
	return `${mins}:${secs.padStart(4, "0")}`;
}

export function GeminiTransformCard({
	transform,
}: {
	transform: GeminiTransformResult;
}) {
	const { src: audioSrc } = useMediaSource(transform.audioUrl);
	const [attempt, setAttempt] = useState(0);
	const backup = transform.videoUrl && savedVideoSource(transform.videoUrl);
	const videoUrl = attempt && backup ? backup : transform.videoUrl;
	const { src: videoSrc, failed: loadFailed } = useMediaSource(videoUrl, attempt);
	const downloadUrl = attempt && backup && !loadFailed ? backup : transform.downloadUrl;

	async function download(event: React.MouseEvent<HTMLAnchorElement>) {
		const url = downloadUrl;
		if (!url || !bavkApiUrl(url)) return;
		event.preventDefault();
		const link = document.createElement("a");
		link.download = event.currentTarget.download || url.split("?")[0]?.split("/").pop() || "media";
		try {
			const source = await resolveMediaSource(url);
			link.href = source.src;
			link.click();
			setTimeout(source.release, 1000);
		} catch {
			toast.error("Could not download the media file.");
		}
	}

	const [showLogs, setShowLogs] = useState(false);
	const isCaption = transform.mode === "caption" || transform.decision === "caption";
	const isMusic = transform.mode === "create_music" || transform.decision === "create_music";
	const isSoundEffects = transform.mode === "sound_effects" || transform.decision === "sound_effects";
	const isRemoveAudio = transform.mode === "remove_audio" || transform.decision === "remove_audio";
	const isFaceswap = transform.mode === "colab_faceswap" || transform.decision === "colab_faceswap";
	const isVeo = transform.mode === "veo_generate" || transform.decision === "veo" || transform.veoStarted;
	const isVideoEffects = transform.mode === "video_effects";
	const isAnimation = transform.mode === "narrated_animation";
	const isShort = isAnimation && transform.pipeline === "render_2d_short";

	const [cues, setCues] = useState(transform.captions || []);
	const [applied, setApplied] = useState(Boolean(transform.details?.trackId));
	const [musicApplied, setMusicApplied] = useState(false);
	const [playbackError, setPlaybackError] = useState<string | null>(null);
	const [addingVideoLayer, setAddingVideoLayer] = useState(false);

	const addVideoLayer = async (url: string) => {
		setAddingVideoLayer(true);
		try {
			await insertRenderedVideoLayer(EditorCore.getInstance(), url);
			toast.success("Added rendered video as a layer.");
		} catch (error) {
			toast.error(error instanceof Error ? error.message : "Could not add the video layer.");
		} finally {
			setAddingVideoLayer(false);
		}
	};

	const handleTextChange = (index: number, newText: string) => {
		const next = [...cues];
		next[index] = { ...next[index], text: newText };
		setCues(next);
		setApplied(false);
	};

	const handleApplyToTimeline = () => {
		try {
			const editor = EditorCore.getInstance();
			if (!editor) {
				toast.error("Editor is not ready yet.");
				return;
			}
			const trackId = captionActions.replaceFromCues({ editor, cues });
			if (trackId) {
				setApplied(true);
				toast.success(`Updated ${cues.length} captions on timeline!`);
			}
		} catch (err: any) {
			toast.error("Failed to apply captions: " + (err?.message || String(err)));
		}
	};

	const handleApplyMusicToTimeline = () => {
		try {
			const editor = EditorCore.getInstance();
			if (!editor) {
				toast.error("Editor is not ready yet.");
				return;
			}
			if (!transform.audioUrl) {
				toast.error("No audio track available.");
				return;
			}
			const trackId = insertLyriaMusicTrack({
				editor,
				audioUrl: transform.audioUrl,
				title: `${transform.genre || "AI"} Music (${transform.mood || "BGM"})`,
				durationSeconds: transform.durationSeconds || 15,
			});
			if (trackId) {
				setMusicApplied(true);
				toast.success("Added AI music track to timeline!");
			}
		} catch (err: any) {
			toast.error("Failed to add music track: " + (err?.message || String(err)));
		}
	};

	const handleCopyTranscript = () => {
		const full = cues.map((c) => c.text).join(" ");
		void navigator.clipboard.writeText(full);
		toast.success("Transcript copied to clipboard!");
	};

	const handleDownloadSrt = () => {
		let srt = "";
		cues.forEach((c, idx) => {
			const start = formatSrtTime(c.startTime);
			const end = formatSrtTime(c.startTime + c.duration);
			srt += `${idx + 1}\n${start} --> ${end}\n${c.text}\n\n`;
		});
		const blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = "captions.srt";
		a.click();
		URL.revokeObjectURL(url);
		toast.success("Downloaded captions.srt");
	};

	const title = isCaption
		? "AI Captions & Subtitles Layer"
		: isMusic
			? "AI Music Generation"
			: isRemoveAudio
				? "Audio Stripped (Silent Video)"
				: isVeo
					? "AI Video Generation"
					: isFaceswap
						? "Human-Depth Mask & Face Swap Pipeline"
						: isVideoEffects
							? "Face-Tracking Effects"
							: isShort ? "2D Animations" : isAnimation ? "Narrated 2D animation" : "Edited Video Output";

	const icon = isCaption
		? MusicNote03Icon
		: isMusic
			? MusicNote03Icon
			: isRemoveAudio
				? Video01Icon
				: isVeo
					? SparklesIcon
					: isFaceswap
						? SparklesIcon
						: Video01Icon;

	const iconColor = "size-4 text-foreground/80";

	const badgeLabel = isCaption
		? "Captions"
		: isMusic
			? "Audio · 192kbps"
			: isRemoveAudio
				? "Muted"
				: isVeo
					? "AI Video"
					: isFaceswap
						? "Face Swap"
						: isVideoEffects
							? "Effects"
							: isShort ? "1080 × 1920 MP4" : isAnimation ? "720p MP4" : "Rendered";

	const details = transform.details as Record<string, any> | undefined;

	return (
		<div className="w-full min-w-0 overflow-hidden rounded-xl border border-border bg-card p-3.5">
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
				<div className="flex min-w-0 items-center gap-2">
					<HugeiconsIcon icon={icon} className={`${iconColor} shrink-0`} />
					<span className="truncate text-xs font-semibold tracking-tight text-foreground">{title}</span>
				</div>
				<div className="shrink-0">
					<Badge
						variant="outline"
						className="border-border bg-muted/60 font-mono text-[10px] font-medium tracking-wide text-muted-foreground"
					>
						{badgeLabel}
					</Badge>
				</div>
			</div>

			<div className="mt-2.5 text-xs text-muted-foreground">
				{transform.status === "error" ? (
					<div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-foreground">
						{transform.message}
					</div>
				) : (
					<p className="text-foreground/90 leading-relaxed">{transform.message}</p>
				)}
				{isVeo &&
					transform.status !== "error" &&
					(transform.durationSeconds || transform.segmentsProcessed) && (
						<div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
							{transform.durationSeconds && (
								<span className="rounded-md border border-border/70 bg-muted/50 px-2 py-0.5">
									{Math.round(transform.durationSeconds)}s
								</span>
							)}
							{transform.segmentsProcessed && transform.segmentsProcessed > 1 && (
								<span className="rounded-md border border-border/70 bg-muted/50 px-2 py-0.5">
									{transform.segmentsProcessed} segments
								</span>
							)}
						</div>
					)}
				{transform.reasoning && (
					<p className="mt-2 border-l-2 border-border pl-2.5 text-[11px] text-muted-foreground">
						{transform.reasoning}
					</p>
				)}
				{transform.jobId && (
					<div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[0.65rem] text-muted-foreground/80">
						<span>Job ID: {transform.jobId}</span>
						<span>•</span>
						<span className="capitalize">{transform.status || "completed"}</span>
						{details?.compositeMode && (
							<>
								<span>•</span>
								<span>Mode: {String(details.compositeMode)}</span>
							</>
						)}
						{details?.colormap && (
							<>
								<span>•</span>
								<span>Colormap: {String(details.colormap)}</span>
							</>
						)}
					</div>
				)}
			</div>

			{/* Interactive Editable Captions Layer */}
			{isCaption && cues.length > 0 && (
				<div className="mt-3 space-y-2">
					<div className="flex items-center justify-between text-[0.7rem] font-medium text-foreground/90">
						<span>Editable Caption Cues ({cues.length}):</span>
						<span className="text-[0.65rem] text-muted-foreground">
							Click to correct misspellings
						</span>
					</div>

					<div className="max-h-56 overflow-y-auto space-y-1.5 rounded-lg border border-border/80 bg-background/50 p-2">
						{cues.map((cue, idx) => (
							<div
								key={cue.id || idx}
								className="flex items-center gap-2 rounded border border-border/60 bg-muted/20 px-2 py-1.5 transition-colors focus-within:border-primary/60"
							>
								<span className="shrink-0 font-mono text-[0.65rem] text-muted-foreground/80">
									[{formatShortTime(cue.startTime)} → {formatShortTime(cue.startTime + cue.duration)}]
								</span>
								<input
									type="text"
									value={cue.text}
									onChange={(e) => handleTextChange(idx, e.target.value)}
									className="flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/50"
									placeholder="Caption text..."
								/>
							</div>
						))}
					</div>

					<div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
						<div className="flex items-center gap-1.5">
							<Button
								type="button"
								variant="default"
								size="sm"
								onClick={handleApplyToTimeline}
								className="h-7 text-xs"
							>
								<HugeiconsIcon icon={SparklesIcon} className="mr-1 size-3.5" />
								{applied ? "Re-apply to Timeline" : "Add to Timeline"}
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={handleCopyTranscript}
								className="h-7 text-xs"
							>
								Copy
							</Button>
						</div>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleDownloadSrt}
							className="h-7 text-xs text-muted-foreground hover:text-foreground"
						>
							<HugeiconsIcon icon={Download04Icon} className="mr-1 size-3" />
							.SRT
						</Button>
					</div>
				</div>
			)}

			{/* Interactive Openverse Sound Effects Card */}
			{isSoundEffects && (transform.soundEffects?.length ?? 0) > 0 && (
				<div className="mt-3 space-y-2 rounded-lg border border-border/80 bg-muted/25 p-3">
					<div className="flex items-center justify-between text-[0.7rem] font-medium text-foreground">
						<span>
							Openverse Sound Effects{transform.query ? ` · "${transform.query}"` : ""}
						</span>
						<span className="text-[0.65rem] text-muted-foreground">
							{transform.soundEffects!.length} match(es)
						</span>
					</div>
					<div className="max-h-60 space-y-1.5 overflow-y-auto">
						{transform.soundEffects!.map((sfx: OpenverseSoundEffect) => (
							<div
								key={sfx.id}
								className="rounded border border-border/70 bg-background/60 p-2 space-y-1.5"
							>
								<div className="flex items-center justify-between gap-2">
									<div className="min-w-0">
										<p className="truncate text-xs font-medium text-foreground">
											{sfx.title}
										</p>
										<p className="text-[0.65rem] text-muted-foreground truncate">
											{sfx.durationSeconds}s · {sfx.license?.toUpperCase() || "CC"}
											{sfx.creator ? ` · by ${sfx.creator}` : ""}
										</p>
									</div>
									<Button
										type="button"
										size="sm"
										variant="secondary"
										className="h-6 px-2 text-[11px] shrink-0"
										onClick={() => {
											try {
												const editor = EditorCore.getInstance();
												insertOpenverseSoundEffect({
													editor,
													effect: sfx,
													startTimeSeconds: transform.startSeconds,
													gainDb: transform.gainDb,
												});
												toast.success(`Added "${sfx.title}" to timeline`, {
													action: { label: "Undo", onClick: () => editor.command.undo() },
												});
											} catch (err: any) {
												toast.error(err?.message || "Failed to add sound effect.");
											}
										}}
									>
										+ Timeline
									</Button>
								</div>
								<audio
									controls
									preload="none"
									src={toClientBackendUrl(sfx.streamUrl) || sfx.url}
									className="h-7 w-full"
								/>
							</div>
						))}
					</div>
				</div>
			)}

			{/* Interactive Music Player Card */}
			{isMusic && (
				<div className="mt-3 space-y-2 rounded-lg border border-border/80 bg-muted/25 p-3">
					<div className="flex flex-wrap items-center gap-1.5">
						{transform.genre && (
							<span className="rounded-md border border-border/70 bg-muted/60 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground/85 capitalize">
								{transform.genre}
							</span>
						)}
						{transform.mood && (
							<span className="rounded-md border border-border/70 bg-muted/60 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground/85 capitalize">
								{transform.mood}
							</span>
						)}
						{transform.tempo && (
							<span className="rounded-md border border-border/70 bg-muted/60 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground/85">
								{transform.tempo} BPM
							</span>
						)}
						{transform.durationSeconds && (
							<span className="rounded-md border border-border/70 bg-muted/60 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground/85">
								{transform.durationSeconds}s
							</span>
						)}
					</div>

					{transform.audioUrl && (
						<div className="mt-1">
							<audio controls src={audioSrc} className="h-8 w-full" />
						</div>
					)}

					<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
						<Button
							type="button"
							variant="default"
							size="sm"
							onClick={handleApplyMusicToTimeline}
							className="h-7 text-xs"
						>
							<HugeiconsIcon icon={SparklesIcon} className="mr-1 size-3.5" />
							{musicApplied ? "Re-add to Timeline" : "Add to Timeline"}
						</Button>

						{transform.downloadUrl && (
							<Button
								variant="outline"
								size="sm"
								nativeButton={false}
								className="h-7 text-xs"
								render={
									<a
										href={transform.downloadUrl}
										onClick={download}
										target="_blank"
										rel="noreferrer"
										download="ai_music.mp3"
									/>
								}
							>
								<HugeiconsIcon icon={Download04Icon} className="mr-1 size-3" />
								Download .MP3
							</Button>
						)}
					</div>
				</div>
			)}

			{transform.videoUrl && transform.status !== "error" && (
				<div className="mt-2.5 overflow-hidden rounded-lg border border-border bg-zinc-950">
					{isFaceswap && (
						<div className="flex items-center justify-between border-b border-border/70 bg-muted/40 px-3 py-1.5 text-[11px] font-medium text-foreground/85">
							<span>Human-Depth Masked Video</span>
							<span className="font-mono text-[10px] text-muted-foreground">Depth Masking</span>
						</div>
					)}
					{isRemoveAudio && (
						<div className="flex items-center justify-between border-b border-border/70 bg-muted/40 px-3 py-1.5 text-[11px] font-medium text-foreground/85">
							<span>Silent Video (Audio Stripped)</span>
							<span className="font-mono text-[10px] text-muted-foreground">Stream Copy</span>
						</div>
					)}
					{playbackError || loadFailed ? (
						<div className="flex items-center gap-3 bg-card p-3 text-xs text-muted-foreground">
							<span role="status">{playbackError ?? "Could not load the saved video."}</span>
							<Button type="button" size="sm" variant="outline" onClick={() => {
								setPlaybackError(null);
								setAttempt(n => n + 1);
							}}>Retry preview</Button>
						</div>
					) : !videoSrc ? (
						<div role="status" className="p-3 text-xs text-zinc-300">Loading saved video…</div>
					) : (
						<video
							key={attempt}
							controls
							playsInline
							preload="metadata"
							src={videoSrc}
							onError={() => {
								if (!attempt && backup) setAttempt(1);
								else setPlaybackError("This preview could not play. Your video is still saved.");
							}}
							className="max-h-56 w-full object-contain"
						/>
					)}
					<div className="flex justify-end border-t border-border bg-card p-2">
						<Button type="button" size="sm" variant="secondary" disabled={addingVideoLayer}
							onClick={() => { if (videoUrl) void addVideoLayer(videoUrl); }}>
							{addingVideoLayer ? "Importing video" : isAnimation ? "Add animation to timeline" : "Add as video layer"}
						</Button>
					</div>
				</div>
			)}

			{!isMusic && !isSoundEffects && transform.audioUrl && (
				<div className="mt-2">
					<label className="text-[0.65rem] font-medium text-muted-foreground">
						Extracted Audio Track
					</label>
					<audio controls src={audioSrc} className="mt-1 h-8 w-full" />
				</div>
			)}

			{/* Pipeline Execution Logs */}
			{transform.logs && transform.logs.length > 0 && (
				<div className="mt-2.5">
					<button
						type="button"
						onClick={() => setShowLogs(!showLogs)}
						className="flex items-center gap-1 text-[0.68rem] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
					>
						<span>{showLogs ? "Hide" : "View"} Execution Logs ({transform.logs.length})</span>
						<HugeiconsIcon icon={showLogs ? ArrowUp01Icon : ArrowDown01Icon} className="size-3" />
					</button>
					{showLogs && (
						<div className="mt-1.5 max-h-36 overflow-y-auto rounded-lg border border-border/70 bg-muted/35 p-2.5 font-mono text-[11px] text-foreground/80 space-y-0.5">
							{transform.logs.map((log, idx) => (
								<div key={idx} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{log}</div>
							))}
						</div>
					)}
				</div>
			)}

			{transform.downloadUrl && (
				<div className="mt-3 flex justify-end">
					<Button
						variant="outline"
						size="sm"
						nativeButton={false}
						className="h-7 text-xs"
						render={
							<a
								href={downloadUrl}
								onClick={download}
								target="_blank"
								rel="noreferrer"
								download
							/>
						}
					>
						<HugeiconsIcon icon={Download04Icon} className="mr-1 size-3" />
						Download {isFaceswap ? "Masked Video" : "Media"}
					</Button>
				</div>
			)}
		</div>
	);
}
