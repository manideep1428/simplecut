"use client";

import {
	AudioWaveform,
	Captions,
	Check,
	Cpu,
	Film,
	Layers,
	MousePointerClick,
	Music,
	Play,
	Scissors,
	SlidersHorizontal,
	Sparkles,
	UploadCloud,
	Wand2,
} from "lucide-react";
import { SimpleCutLogo } from "@/components/simple-cut-logo";
import { cn } from "@/utils/ui";

const WAVEFORM_BARS = [
	28, 45, 72, 38, 86, 64, 52, 92, 76, 40, 68, 88, 54, 34, 78, 95, 62, 48, 82,
	66, 38, 74, 56, 42, 84, 70, 44, 60, 80, 48, 32, 68,
];

export function HeroEditorShowcase() {
	return (
		<div className="relative mx-auto mt-10 w-full max-w-6xl">
			{/* Subtle lime ambient glow behind the editor shell */}
			<div
				aria-hidden="true"
				className="pointer-events-none absolute -inset-x-10 -top-6 h-48 rounded-full bg-[#9ae600]/12 blur-3xl"
			/>

			<div className="relative overflow-hidden rounded-2xl border border-white/12 bg-[#0c0c0f] text-zinc-100 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.85)]">
				{/* Editor Top Chrome */}
				<div className="flex h-11 items-center justify-between border-b border-white/10 bg-[#111116] px-3.5 sm:px-4">
					<div className="flex items-center gap-3">
						<SimpleCutLogo className="size-6" />
						<div className="flex items-center gap-2 text-xs">
							<span className="font-medium text-zinc-100">
								Neon_Launch_Cut_v3
							</span>
							<span className="hidden rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline-block">
								1920×1080 · 60fps
							</span>
						</div>
					</div>

					<div className="flex items-center gap-2">
						<span className="hidden items-center gap-1.5 rounded-full border border-[#9ae600]/30 bg-[#9ae600]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#b8f338] sm:inline-flex">
							<Sparkles className="size-3" />
							AI Video Studio
						</span>
						<span className="rounded-md bg-[#9ae600] px-2.5 py-1 text-[11px] font-semibold text-black">
							Export
						</span>
					</div>
				</div>

				{/* Middle Workspace: Assets + Canvas Preview + Gemini Agent Sidebar */}
				<div className="grid grid-cols-1 lg:grid-cols-12">
					{/* Left Mini Asset Bin */}
					<div className="hidden border-r border-white/10 bg-[#0e0e13] p-3 lg:col-span-2 lg:block">
						<div className="mb-2.5 flex items-center justify-between text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
							<span>OPFS Media</span>
							<span className="text-[#9ae600]">Local</span>
						</div>
						<div className="space-y-2">
							{[
								{ name: "hero_shot.mp4", tag: "00:18", color: "bg-sky-500/20 text-sky-300" },
								{ name: "broll_city.mp4", tag: "00:12", color: "bg-emerald-500/20 text-emerald-300" },
								{ name: "voice_mix.wav", tag: "WAV", color: "bg-purple-500/20 text-purple-300" },
								{ name: "title_card.svg", tag: "TXT", color: "bg-[#9ae600]/20 text-[#b8f338]" },
							].map((item) => (
								<div
									key={item.name}
									className="flex items-center justify-between rounded-lg border border-white/8 bg-white/[0.03] px-2.5 py-2"
								>
									<span className="truncate text-[11px] text-zinc-200">
										{item.name}
									</span>
									<span
										className={cn(
											"ml-1.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px]",
											item.color,
										)}
									>
										{item.tag}
									</span>
								</div>
							))}
						</div>
					</div>

					{/* Center Preview Canvas */}
					<div className="relative flex flex-col justify-between bg-[#08080b] p-3 sm:p-5 lg:col-span-7">
						<div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-zinc-950">
							<img
								src="/home/hero-cinema.jpg"
								alt="Simple Cut canvas preview"
								className="size-full object-cover opacity-85 brightness-95 contrast-105"
							/>
							<div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/30" />

							{/* Simulated click-to-pick target selection */}
							<div className="absolute inset-x-[18%] top-[24%] bottom-[26%] rounded-lg border-2 border-[#9ae600] bg-[#9ae600]/5 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]">
								<span className="absolute -top-2 -left-2 size-3 rounded-sm border border-black bg-[#9ae600]" />
								<span className="absolute -top-2 -right-2 size-3 rounded-sm border border-black bg-[#9ae600]" />
								<span className="absolute -bottom-2 -left-2 size-3 rounded-sm border border-black bg-[#9ae600]" />
								<span className="absolute -right-2 -bottom-2 size-3 rounded-sm border border-black bg-[#9ae600]" />

								<div className="absolute -top-7 left-0 inline-flex items-center gap-1.5 rounded-md bg-[#9ae600] px-2 py-0.5 text-[10px] font-semibold text-black shadow-md">
									<MousePointerClick className="size-3" />
									<span>Target: Hero Subject · 00:08–00:16</span>
								</div>

								<div className="flex size-full flex-col items-center justify-center p-4 text-center">
									<span className="rounded-full border border-white/20 bg-black/50 px-2.5 py-0.5 font-mono text-[10px] tracking-wider text-[#b8f338] uppercase backdrop-blur-sm">
										Agentic Edit Preview
									</span>
									<p className="font-heading mt-2 text-lg font-semibold tracking-tight text-white drop-shadow sm:text-2xl">
										Cut. Caption. Restyle.
									</p>
								</div>
							</div>

							{/* Bottom Preview HUD */}
							<div className="absolute inset-x-3 bottom-3 flex items-center justify-between rounded-lg border border-white/10 bg-black/65 px-3 py-1.5 backdrop-blur-md">
								<div className="flex items-center gap-2 text-xs">
									<span className="flex size-6 items-center justify-center rounded-full bg-white text-black">
										<Play className="size-3 fill-current ml-0.5" />
									</span>
									<span className="font-mono text-[11px] text-zinc-200">
										00:14:08 <span className="text-zinc-500">/ 00:42:00</span>
									</span>
								</div>
								<div className="hidden items-center gap-1.5 font-mono text-[10px] text-zinc-300 sm:flex">
									<span className="rounded bg-white/10 px-1.5 py-0.5">WebGPU</span>
									<span className="rounded bg-white/10 px-1.5 py-0.5">16:9</span>
								</div>
							</div>
						</div>
					</div>

					{/* Right Gemini Agent Sidebar */}
					<div className="flex flex-col justify-between border-t border-white/10 bg-[#101015] p-3.5 lg:col-span-3 lg:border-t-0 lg:border-l">
						<div className="space-y-3">
							<div className="flex items-center justify-between">
								<span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
									<Sparkles className="size-3.5 text-[#9ae600]" />
									Gemini Agent
								</span>
								<span className="font-mono text-[10px] text-zinc-400">
									1M context
								</span>
							</div>

							<div className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5 text-[11px] leading-relaxed text-zinc-200">
								&ldquo;Relight the picked frame with cinematic neon contrast,
								sync captions at <span className="font-mono text-[#b8f338]">00:14</span>,
								and add an ambient synth bed.&rdquo;
							</div>

							<div className="space-y-1.5">
								{[
									{ label: "AI Frame Edit · Applied", status: "Applied" },
									{ label: "Auto Caption · 14 segments", status: "Synced" },
									{ label: "AI Audio · Ambient Bed", status: "Track A1" },
								].map((step) => (
									<div
										key={step.label}
										className="flex items-center justify-between rounded-lg border border-white/8 bg-black/30 px-2.5 py-1.5 text-[10px]"
									>
										<span className="flex items-center gap-1.5 text-zinc-300">
											<Check className="size-3 text-[#9ae600]" />
											{step.label}
										</span>
										<span className="font-mono text-[#b8f338]">{step.status}</span>
									</div>
								))}
							</div>
						</div>

						<div className="mt-3 flex items-center justify-between rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 text-[10px] text-zinc-400">
							<span>Pick canvas or ask Gemini…</span>
							<span className="rounded bg-[#9ae600] px-2 py-0.5 font-semibold text-black">
								Run
							</span>
						</div>
					</div>
				</div>

				{/* Multi-track Timeline */}
				<div className="relative border-t border-white/10 bg-[#0b0b0f] px-3.5 pt-2.5 pb-4 sm:px-4">
					{/* Time Ruler */}
					<div className="mb-2 flex items-center justify-between border-b border-white/8 pb-1.5 pl-16 font-mono text-[10px] text-zinc-500">
						<span>00:00</span>
						<span>00:10</span>
						<span className="text-[#b8f338]">00:14</span>
						<span>00:20</span>
						<span>00:30</span>
						<span>00:40</span>
					</div>

					{/* Playhead */}
					<div
						aria-hidden="true"
						className="pointer-events-none absolute top-2 bottom-2 left-[42%] z-10 w-px bg-[#9ae600]"
					>
						<div className="-ml-1.5 h-2.5 w-3 rounded-b-sm bg-[#9ae600]" />
					</div>

					<div className="space-y-1.5 text-[10px]">
						{/* Effect / Graphic Track */}
						<div className="flex items-center gap-2">
							<span className="w-14 shrink-0 font-mono text-zinc-500">FX1</span>
							<div className="relative flex h-6 flex-1 items-center gap-1.5 rounded bg-white/[0.02] px-1">
								<div className="ml-[22%] flex h-4.5 w-[28%] items-center rounded bg-[#3b82f6]/25 border border-[#3b82f6]/50 px-2 text-[#93c5fd]">
									Glow + Grade
								</div>
								<div className="flex h-4.5 w-[18%] items-center rounded bg-[#e11d48]/25 border border-[#e11d48]/50 px-2 text-[#fda4af]">
									Overlay
								</div>
							</div>
						</div>

						{/* Text / Captions Track */}
						<div className="flex items-center gap-2">
							<span className="w-14 shrink-0 font-mono text-zinc-500">TXT</span>
							<div className="relative flex h-6 flex-1 items-center gap-1 rounded bg-white/[0.02] px-1">
								<div className="ml-[12%] flex h-4.5 w-[16%] items-center rounded bg-[#84cc16]/25 border border-[#84cc16]/50 px-2 text-[#bef264]">
									Hook Title
								</div>
								<div className="flex h-4.5 w-[20%] items-center rounded bg-[#84cc16]/25 border border-[#84cc16]/50 px-2 text-[#bef264]">
									Auto Captions
								</div>
								<div className="flex h-4.5 w-[16%] items-center rounded bg-[#84cc16]/25 border border-[#84cc16]/50 px-2 text-[#bef264]">
									CTA Card
								</div>
							</div>
						</div>

						{/* Main Video Track */}
						<div className="flex items-center gap-2">
							<span className="w-14 shrink-0 font-mono text-zinc-500">VID1</span>
							<div className="relative flex h-7 flex-1 items-center gap-1 rounded bg-white/[0.03] px-1">
								<div className="flex h-5.5 w-[26%] items-center justify-between rounded border border-white/15 bg-zinc-800/90 px-2 text-zinc-200">
									<span>intro_wide.mp4</span>
									<span className="font-mono text-[9px] text-zinc-400">08s</span>
								</div>
								<div className="flex h-5.5 w-[30%] items-center justify-between rounded border border-[#9ae600]/60 bg-[#9ae600]/15 px-2 text-[#d9f99d]">
									<span>hero_shot.mp4 (Picked)</span>
									<span className="font-mono text-[9px]">14s</span>
								</div>
								<div className="flex h-5.5 w-[32%] items-center justify-between rounded border border-white/15 bg-zinc-800/90 px-2 text-zinc-200">
									<span>broll_city.mp4</span>
									<span className="font-mono text-[9px] text-zinc-400">12s</span>
								</div>
							</div>
						</div>

						{/* Audio Track */}
						<div className="flex items-center gap-2">
							<span className="w-14 shrink-0 font-mono text-zinc-500">AUD1</span>
							<div className="relative flex h-6 flex-1 items-center gap-0.5 overflow-hidden rounded border border-purple-500/35 bg-purple-500/15 px-2">
								{WAVEFORM_BARS.map((h, i) => (
									<span
										key={i}
										className="w-1 flex-1 rounded-full bg-purple-300/75"
										style={{ height: `${Math.max(22, Math.round(h * 0.2))}%` }}
									/>
								))}
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

export function CanvasPickVisual() {
	return (
		<div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d12] p-4 shadow-xl">
			<div className="relative aspect-[16/10] overflow-hidden rounded-xl border border-white/10 bg-zinc-950">
				<img
					src="/home/feature-pick.jpg"
					alt="Canvas target selection"
					className="size-full object-cover opacity-85"
				/>
				<div className="absolute inset-0 bg-gradient-to-tr from-black/70 via-transparent to-black/30" />
				<div className="absolute left-[22%] top-[24%] h-[46%] w-[52%] rounded-lg border-2 border-dashed border-[#9ae600] bg-[#9ae600]/10 p-2.5">
					<span className="inline-flex items-center gap-1 rounded bg-[#9ae600] px-2 py-0.5 text-[10px] font-semibold text-black">
						<MousePointerClick className="size-3" />
						Element Picked · Clip #2
					</span>
				</div>
			</div>
			<div className="mt-3 flex items-center gap-2 rounded-xl border border-white/10 bg-black/50 p-2">
				<div className="h-7 w-[28%] rounded bg-zinc-800 px-2 flex items-center text-[10px] text-zinc-400">
					00:00–00:08
				</div>
				<div className="h-7 w-[44%] rounded border border-[#9ae600]/60 bg-[#9ae600]/15 px-2 flex items-center justify-between text-[10px] text-[#d9f99d]">
					<span>Selected Range</span>
					<span className="font-mono">00:08–00:16</span>
				</div>
				<div className="h-7 flex-1 rounded bg-zinc-800 px-2 flex items-center text-[10px] text-zinc-400">
					00:16–00:24
				</div>
			</div>
		</div>
	);
}

export function MultiShotTimelineVisual() {
	return (
		<div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d12] p-4 shadow-xl">
			<div className="grid grid-cols-3 gap-2">
				{[
					{ title: "Shot 01 · Host", time: "00:00", accent: "border-sky-400/50", img: "/home/feature-studio.jpg" },
					{ title: "Shot 02 · Action", time: "00:12", accent: "border-[#9ae600]/60", img: "/home/hero-cinema.jpg" },
					{ title: "Shot 03 · Outro", time: "00:28", accent: "border-purple-400/50", img: "/home/bento-cinema.jpg" },
				].map((shot) => (
					<div
						key={shot.title}
						className={cn(
							"relative aspect-[4/3] overflow-hidden rounded-lg border bg-zinc-900",
							shot.accent,
						)}
					>
						<img
							src={shot.img}
							alt={shot.title}
							className="size-full object-cover opacity-80"
						/>
						<div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent p-2 flex flex-col justify-end">
							<span className="font-mono text-[9px] text-[#b8f338]">
								{shot.time}
							</span>
							<span className="text-[11px] font-medium text-white">
								{shot.title}
							</span>
						</div>
					</div>
				))}
			</div>
			<div className="mt-3 space-y-1.5 rounded-xl border border-white/10 bg-black/50 p-2.5 text-[10px]">
				<div className="flex gap-1.5">
					<span className="h-5 w-[35%] rounded bg-sky-500/20 border border-sky-500/40 px-2 flex items-center text-sky-200">
						Scene Cut A
					</span>
					<span className="h-5 w-[35%] rounded bg-[#9ae600]/20 border border-[#9ae600]/40 px-2 flex items-center text-[#d9f99d]">
						AI Edit B
					</span>
					<span className="h-5 flex-1 rounded bg-purple-500/20 border border-purple-500/40 px-2 flex items-center text-purple-200">
						Outro C
					</span>
				</div>
				<div className="flex gap-1.5">
					<span className="h-4 w-[48%] rounded bg-emerald-500/20 border border-emerald-500/40 px-2 flex items-center text-emerald-200">
						Auto Captions · 18 cues
					</span>
					<span className="h-4 flex-1 rounded bg-amber-500/20 border border-amber-500/40 px-2 flex items-center text-amber-200">
						AI Music Score
					</span>
				</div>
			</div>
		</div>
	);
}

export function NaturalPromptVisual() {
	return (
		<div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d12] p-4 shadow-xl">
			<div className="rounded-xl border border-white/12 bg-[#14141a] p-3.5">
				<div className="mb-2 flex items-center justify-between text-[10px] text-zinc-400">
					<span className="flex items-center gap-1.5 font-medium text-zinc-200">
						<Sparkles className="size-3.5 text-[#9ae600]" />
						Natural Language Prompt
					</span>
					<span className="font-mono">Route: Auto</span>
				</div>
				<p className="text-xs leading-relaxed text-zinc-100">
					&ldquo;Split at <span className="font-mono text-[#b8f338]">00:12</span>,
					generate clean captions for the dialogue, and give the mid-roll clip a
					warm studio grade.&rdquo;
				</p>
				<div className="mt-3 flex flex-wrap gap-1.5">
					{[
						"Auto Agent",
						"AI Video",
						"AI Transform",
						"Auto Caption",
						"AI Music",
						"Mute Audio",
					].map((chip, idx) => (
						<span
							key={chip}
							className={cn(
								"rounded-full border px-2 py-0.5 text-[10px]",
								idx === 0
									? "border-[#9ae600]/50 bg-[#9ae600]/15 text-[#b8f338]"
									: "border-white/10 bg-white/5 text-zinc-400",
							)}
						>
							{chip}
						</span>
					))}
				</div>
			</div>
			<div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-[11px] text-zinc-300">
				<span className="flex items-center gap-2">
					<Scissors className="size-3.5 text-[#9ae600]" />
					Command pushed to timeline undo stack
				</span>
				<span className="font-mono text-[10px] text-zinc-500">Ctrl+Z ready</span>
			</div>
		</div>
	);
}

export function BentoMultimodalVisual() {
	return (
		<div className="relative mt-4 overflow-hidden rounded-xl border border-white/10 bg-zinc-950 p-3">
			<div className="relative aspect-[21/7] overflow-hidden rounded-lg">
				<img
					src="/home/bento-cinema.jpg"
					alt="Multimodal timeline understanding"
					className="size-full object-cover opacity-75"
				/>
				<div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/35 to-black/80" />
				<div className="relative z-10 flex size-full flex-wrap items-center justify-between gap-2 p-3 sm:p-5">
					{[
						{ ts: "00:12", note: "Trim silence & hook" },
						{ ts: "01:48", note: "Highlight keyframe" },
						{ ts: "04:20", note: "Insert B-roll cut" },
						{ ts: "12:05", note: "Sync captions" },
					].map((marker) => (
						<div
							key={marker.ts}
							className="rounded-lg border border-white/15 bg-black/70 px-3 py-1.5 backdrop-blur-md"
						>
							<span className="font-mono text-[10px] font-semibold text-[#b8f338]">
								{marker.ts}
							</span>
							<div className="text-[11px] text-zinc-200">{marker.note}</div>
						</div>
					))}
				</div>
			</div>
		</div>
	);
}

export function BentoAssetsVisual() {
	const tiles = [
		{ label: "Video Clips", icon: Film, tone: "text-sky-300 bg-sky-500/15" },
		{ label: "Images", icon: Layers, tone: "text-amber-300 bg-amber-500/15" },
		{ label: "Captions", icon: Captions, tone: "text-[#b8f338] bg-[#9ae600]/15" },
		{ label: "Effects", icon: Wand2, tone: "text-indigo-300 bg-indigo-500/15" },
		{ label: "Audio", icon: Music, tone: "text-purple-300 bg-purple-500/15" },
		{ label: "Keyframes", icon: SlidersHorizontal, tone: "text-rose-300 bg-rose-500/15" },
	];

	return (
		<div className="mt-4 grid grid-cols-3 gap-2">
			{tiles.map((tile) => (
				<div
					key={tile.label}
					className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-black/40 p-3 text-center"
				>
					<span className={cn("rounded-lg p-2", tile.tone)}>
						<tile.icon className="size-4" />
					</span>
					<span className="text-[11px] font-medium text-zinc-300">
						{tile.label}
					</span>
				</div>
			))}
		</div>
	);
}

export function BentoCompositorVisual() {
	return (
		<div className="mt-4 space-y-2 rounded-xl border border-white/10 bg-black/45 p-3.5 font-mono text-[11px]">
			<div className="flex items-center justify-between text-zinc-300">
				<span className="flex items-center gap-2">
					<Cpu className="size-3.5 text-[#9ae600]" />
					WebGPU + WASM Compositor
				</span>
				<span className="text-[#b8f338]">60 FPS</span>
			</div>
			<div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
				<div className="h-full w-4/5 rounded-full bg-[#9ae600]" />
			</div>
			<div className="flex items-center justify-between pt-1 text-[10px] text-zinc-400">
				<span>Storage: OPFS + IndexedDB</span>
				<span>Media uploads: 0 bytes</span>
			</div>
		</div>
	);
}

export function BentoWaveformVisual() {
	return (
		<div className="mt-4 rounded-xl border border-white/10 bg-black/45 p-3.5">
			<div className="flex h-14 items-center gap-1 rounded-lg border border-purple-400/30 bg-purple-500/10 px-2.5">
				{WAVEFORM_BARS.map((h, idx) => (
					<span
						key={idx}
						className="flex-1 rounded-full bg-purple-300/80"
						style={{ height: `${Math.max(18, Math.round(h * 0.72))}%` }}
					/>
				))}
			</div>
			<div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
				<span className="rounded-md bg-white/8 px-2 py-1 text-zinc-300">
					Separate Audio
				</span>
				<span className="rounded-md bg-white/8 px-2 py-1 text-zinc-300">
					Auto Caption
				</span>
				<span className="rounded-md bg-purple-500/20 px-2 py-1 text-purple-200">
					AI Music
				</span>
			</div>
		</div>
	);
}

export function BentoModelPillsVisual() {
	const pills = [
		{
			name: "Timeline Assistant",
			tag: "1M Context · Video Q&A",
			dot: "bg-sky-400",
			border: "border-sky-400/30 bg-sky-500/10 text-sky-100",
		},
		{
			name: "Image Restyler",
			tag: "Canvas Image Edit",
			dot: "bg-amber-400",
			border: "border-amber-400/30 bg-amber-500/10 text-amber-100",
		},
		{
			name: "Video Editor",
			tag: "Video Edit ≤10s",
			dot: "bg-[#9ae600]",
			border: "border-[#9ae600]/35 bg-[#9ae600]/10 text-lime-100",
		},
		{
			name: "Auto Caption & Music",
			tag: "Transcripts & Audio",
			dot: "bg-purple-400",
			border: "border-purple-400/30 bg-purple-500/10 text-purple-100",
		},
	];

	return (
		<div className="mt-4 space-y-2">
			{pills.map((pill) => (
				<div
					key={pill.name}
					className={cn(
						"flex items-center justify-between rounded-full border px-3.5 py-2 text-xs",
						pill.border,
					)}
				>
					<span className="flex items-center gap-2 font-medium">
						<span className={cn("size-2 rounded-full", pill.dot)} />
						{pill.name}
					</span>
					<span className="font-mono text-[10px] opacity-80">{pill.tag}</span>
				</div>
			))}
		</div>
	);
}

export function UseCaseCardsGrid() {
	const cases = [
		{
			title: "Social & Shorts",
			desc: "9:16 vertical exports, snappy timeline cuts, and editable AI captions.",
			badge: "9:16 · Auto Caption",
			img: "/home/usecase-social.jpg",
			gradient: "from-black/85 via-black/20 to-transparent",
		},
		{
			title: "Product & Ad Edits",
			desc: "Click any canvas item to restyle props, backgrounds, or text overlays.",
			badge: "Canvas Restyle",
			img: "/home/usecase-product.jpg",
			gradient: "from-black/85 via-black/20 to-transparent",
		},
		{
			title: "Long-Form & Podcasts",
			desc: "Analyze up to 3 hours of footage and jump straight to MM:SS timestamps.",
			badge: "1M Token Window",
			img: "/home/usecase-podcast.jpg",
			gradient: "from-black/85 via-black/20 to-transparent",
		},
		{
			title: "AI Scene Prototyping",
			desc: "Combine generated clips, video edits, and AI audio on one timeline.",
			badge: "Video Edit + Gen",
			img: "/home/usecase-scifi.jpg",
			gradient: "from-black/85 via-black/20 to-transparent",
		},
	];

	return (
		<div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
			{cases.map((item) => (
				<div key={item.title} className="group flex flex-col">
					<div className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d12]">
						<img
							src={item.img}
							alt={item.title}
							className="size-full object-cover opacity-90 transition-transform duration-500 group-hover:scale-105"
						/>
						<div
							className={cn(
								"absolute inset-0 bg-gradient-to-t",
								item.gradient,
							)}
						/>
						<div className="absolute inset-x-4 bottom-4 flex flex-col gap-2">
							<span className="w-fit rounded-full border border-white/15 bg-black/65 px-2.5 py-0.5 font-mono text-[10px] text-zinc-200 backdrop-blur-sm">
								{item.badge}
							</span>
						</div>
					</div>
					<h3 className="font-heading mt-3.5 text-base font-semibold">
						{item.title}
					</h3>
					<p className="text-muted-foreground mt-1 text-sm leading-relaxed">
						{item.desc}
					</p>
				</div>
			))}
		</div>
	);
}

export function AgentCardsGrid() {
	const agents = [
		{
			name: "Timeline Assistant",
			model: "Video Q&A",
			desc: "Scans video & audio to suggest cut points, b-roll, and titles.",
			icon: Sparkles,
			accent: "text-sky-300 bg-sky-500/15 border-sky-400/30",
			preview: "00:14 · Tighter hook cut",
		},
		{
			name: "Canvas Restyler",
			model: "Frame & Image Edit",
			desc: "Point-and-click edits for images, text layers, and keyframe looks.",
			icon: Wand2,
			accent: "text-amber-300 bg-amber-500/15 border-amber-400/30",
			preview: "Picked: Foreground layer",
		},
		{
			name: "Motion & Video",
			model: "Clip Generation",
			desc: "Direct video edits on up to 10s segments or AI clip synthesis.",
			icon: Film,
			accent: "text-[#b8f338] bg-[#9ae600]/15 border-[#9ae600]/35",
			preview: "10s segment rendered",
		},
		{
			name: "Audio & Captions",
			model: "Captions & Music",
			desc: "Generates editable caption tracks, cleans audio, or scores music.",
			icon: AudioWaveform,
			accent: "text-purple-300 bg-purple-500/15 border-purple-400/30",
			preview: "24 caption cues synced",
		},
	];

	return (
		<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
			{agents.map((agent) => (
				<div
					key={agent.name}
					className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0d0d12] p-5 text-zinc-100"
				>
					<div>
						<div className="flex items-center justify-between">
							<span
								className={cn(
									"inline-flex size-9 items-center justify-center rounded-xl border",
									agent.accent,
								)}
							>
								<agent.icon className="size-4" />
							</span>
							<span className="font-mono text-[10px] text-zinc-400">
								{agent.model}
							</span>
						</div>
						<h3 className="font-heading mt-4 text-base font-semibold">
							{agent.name}
						</h3>
						<p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
							{agent.desc}
						</p>
					</div>

					<div className="mt-5 flex items-center justify-between rounded-lg border border-white/10 bg-black/50 px-3 py-2 font-mono text-[10px] text-zinc-300">
						<span>{agent.preview}</span>
						<UploadCloud className="size-3.5 text-zinc-500" />
					</div>
				</div>
			))}
		</div>
	);
}
