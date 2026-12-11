"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import {
	AlertCircle,
	ArrowLeft,
	ArrowRight,
	CheckCircle2,
	Film,
	Layers,
	Loader2,
	Lock,
	RotateCcw,
	Settings,
	Sparkles,
	UploadCloud,
	Wand2,
	X,
} from "lucide-react";
import { api } from "@convex/_generated/api";
import { SimpleCutWordmark } from "@/components/simple-cut-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserAccountMenu } from "@/components/auth/user-account-menu";
import { Button } from "@/components/editor-ui/button";
import { Progress } from "@/components/editor-ui/progress";
import { Badge } from "@/components/ui/badge";
import { StyleProfileSummary } from "@/components/onboarding/style-profile-summary";
import {
	MAX_ONBOARDING_VIDEOS,
	MIN_ONBOARDING_VIDEOS,
	type OnboardingSourceVideo,
	type UserStyleSkillRecord,
	canStartStyleAnalysis,
	formatBytes,
	formatDurationCompact,
	hasSatisfiedOnboardingGate,
	startBackgroundStyleJob,
	toHumanOnboardingError,
	triggerRetryForStyleJob,
	uploadOnboardingVideo,
	validateCandidateVideoFiles,
} from "@/lib/style-onboarding";
import { cn } from "@/utils/ui";

interface UploadItem {
	id: string;
	file: File;
	previewUrl: string;
	status: "uploading" | "ready" | "error";
	progress: number;
	error?: string;
	uploaded?: OnboardingSourceVideo;
}

type OnboardingStage = "welcome" | "upload" | "journey";

const STEP_EASE = [0.22, 1, 0.36, 1] as const;

function TopStepper({
	current,
	onSelect,
}: {
	current: OnboardingStage;
	onSelect: (stage: OnboardingStage) => void;
}) {
	const steps: Array<{ id: OnboardingStage; num: number; label: string }> = [
		{ id: "welcome", num: 1, label: "Welcome" },
		{ id: "upload", num: 2, label: "Upload 3–10 Clips" },
		{ id: "journey", num: 3, label: "Start Journey" },
	];

	const activeIdx = steps.findIndex((s) => s.id === current);

	return (
		<nav aria-label="Onboarding steps" className="flex flex-wrap items-center gap-2">
			{steps.map((step, index) => {
				const isDone = index < activeIdx;
				const isCurrent = index === activeIdx;
				const clickable = index <= activeIdx && current !== "journey";
				return (
					<div key={step.id} className="flex items-center gap-2">
						<button
							type="button"
							disabled={!clickable}
							onClick={() => clickable && onSelect(step.id)}
							className={cn(
								"flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-colors",
								isCurrent &&
									"border-primary/60 bg-primary/10 text-foreground font-medium",
								isDone &&
									"border-emerald-500/40 bg-emerald-500/10 text-emerald-500 font-medium",
								!isCurrent &&
									!isDone &&
									"border-border/70 bg-card/40 text-muted-foreground",
								clickable && "cursor-pointer hover:bg-accent/50",
								!clickable && "cursor-default",
							)}
						>
							<span
								className={cn(
									"flex size-4 items-center justify-center rounded-full text-[10px] font-semibold",
									isCurrent && "bg-primary text-primary-foreground",
									isDone && "bg-emerald-500 text-white",
									!isCurrent && !isDone && "bg-muted text-muted-foreground",
								)}
							>
								{isDone ? "✓" : step.num}
							</span>
							<span>{step.label}</span>
						</button>
						{index < steps.length - 1 && (
							<span className="text-muted-foreground/40 hidden sm:inline">/</span>
						)}
					</div>
				);
			})}
		</nav>
	);
}

function SampleVideoCard({
	item,
	onRemove,
	onRetry,
	disabled,
}: {
	item: UploadItem;
	onRemove: (id: string) => void;
	onRetry: (id: string) => void;
	disabled: boolean;
}) {
	return (
		<div className="border-border/70 bg-background/75 group relative flex flex-col overflow-hidden rounded-xl border transition-colors hover:border-border">
			<div className="bg-muted/40 relative aspect-video w-full overflow-hidden">
				<video
					src={item.previewUrl}
					muted
					playsInline
					preload="metadata"
					className="size-full object-cover"
				/>
				<div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 via-black/30 to-transparent px-2.5 py-2 text-[11px] text-white">
					<span className="font-medium">
						{formatBytes(item.uploaded?.sizeBytes ?? item.file.size)}
					</span>
					{item.uploaded?.durationSeconds && (
						<span className="rounded bg-black/55 px-1.5 py-0.5 tabular-nums">
							{formatDurationCompact(item.uploaded.durationSeconds)}
						</span>
					)}
				</div>
				<button
					type="button"
					disabled={disabled}
					onClick={() => onRemove(item.id)}
					aria-label={`Remove ${item.file.name}`}
					className="bg-black/65 hover:bg-destructive absolute top-2 right-2 flex size-6 items-center justify-center rounded-full text-white transition-colors disabled:opacity-40"
				>
					<X className="size-3.5" />
				</button>
			</div>

			<div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
				<div className="flex items-start justify-between gap-2">
					<p className="line-clamp-1 text-xs font-medium">{item.file.name}</p>
					{item.status === "ready" && (
						<CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
					)}
				</div>

				{item.status === "uploading" && (
					<div className="space-y-1">
						<Progress value={item.progress} className="h-1.5" />
						<p className="text-muted-foreground text-[11px]">
							Uploading to storage ({item.progress}%)
						</p>
					</div>
				)}

				{item.status === "ready" && (
					<p className="text-[11px] text-emerald-500">Stored for background AI</p>
				)}

				{item.status === "error" && (
					<div className="flex items-center justify-between gap-2">
						<p className="text-destructive line-clamp-2 text-[11px]">
							{item.error || "Upload failed"}
						</p>
						<Button
							size="sm"
							variant="outline"
							disabled={disabled}
							onClick={() => onRetry(item.id)}
							className="h-6 px-2 text-[11px]"
						>
							Retry
						</Button>
					</div>
				)}
			</div>
		</div>
	);
}

export function StyleOnboardingStudio() {
	const router = useRouter();
	const { isAuthenticated } = useConvexAuth();

	const onboardingState = useQuery(
		api.userSkills.getOnboardingState,
		isAuthenticated ? {} : "skip",
	);
	const latestJob = useQuery(
		api.userSkills.getLatestStyleJob,
		isAuthenticated ? {} : "skip",
	);

	const startStyleLearningJobMutation = useMutation(
		api.userSkills.startStyleLearningJob,
	);
	const retryStyleLearningJobMutation = useMutation(
		api.userSkills.retryStyleLearningJob,
	);
	const updateStyleLearningJobMutation = useMutation(
		api.userSkills.updateStyleLearningJob,
	);
	const skipOnboardingMutation = useMutation(api.userSkills.skipOnboarding);

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const previewUrlsRef = useRef<Set<string>>(new Set());

	const [stage, setStage] = useState<OnboardingStage>("welcome");
	const [items, setItems] = useState<UploadItem[]>([]);
	const [rejectedNotices, setRejectedNotices] = useState<
		Array<{ name: string; reason: string }>
	>([]);
	const [isDragOver, setIsDragOver] = useState(false);
	const [isStartingJob, setIsStartingJob] = useState(false);
	const [isRetryingSavedJob, setIsRetryingSavedJob] = useState(false);
	const [startError, setStartError] = useState<string | null>(null);
	const [isSkipping, setIsSkipping] = useState(false);
	const [startedJobId, setStartedJobId] = useState<string | null>(null);

	useEffect(() => {
		const urls = previewUrlsRef.current;
		return () => {
			for (const url of urls) {
				URL.revokeObjectURL(url);
			}
			urls.clear();
		};
	}, []);

	const startUploadForItem = useCallback(async (uploadItem: UploadItem) => {
		setItems((prev) =>
			prev.map((it) =>
				it.id === uploadItem.id
					? { ...it, status: "uploading", progress: 2, error: undefined }
					: it,
			),
		);

		try {
			const uploaded = await uploadOnboardingVideo({
				file: uploadItem.file,
				onProgress: (pct) => {
					setItems((prev) =>
						prev.map((it) =>
							it.id === uploadItem.id ? { ...it, progress: pct } : it,
						),
					);
				},
			});

			setItems((prev) =>
				prev.map((it) =>
					it.id === uploadItem.id
						? { ...it, status: "ready", progress: 100, uploaded }
						: it,
				),
			);
		} catch (err) {
			const msg = toHumanOnboardingError(
				err,
				"Upload interrupted. Tap Retry to upload this clip again.",
			);
			setItems((prev) =>
				prev.map((it) =>
					it.id === uploadItem.id
						? { ...it, status: "error", error: msg }
						: it,
				),
			);
			toast.error(msg);
		}
	}, []);

	const handleFilesSelected = useCallback(
		(fileList: FileList | File[]) => {
			const files = Array.from(fileList);
			if (files.length === 0) return;

			const { accepted, rejected } = validateCandidateVideoFiles(
				files,
				items.length,
			);
			setRejectedNotices(rejected);

			if (rejected.length > 0 && accepted.length === 0) {
				toast.error(rejected[0]!.reason);
			}

			if (accepted.length === 0) return;

			const newItems: UploadItem[] = accepted.map((file) => {
				const previewUrl = URL.createObjectURL(file);
				previewUrlsRef.current.add(previewUrl);
				return {
					id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
					file,
					previewUrl,
					status: "uploading",
					progress: 0,
				};
			});

			setItems((prev) => [...prev, ...newItems]);
			for (const newItem of newItems) {
				void startUploadForItem(newItem);
			}
		},
		[items.length, startUploadForItem],
	);

	const handleRemoveItem = useCallback((id: string) => {
		setItems((prev) => {
			const target = prev.find((it) => it.id === id);
			if (target) {
				URL.revokeObjectURL(target.previewUrl);
				previewUrlsRef.current.delete(target.previewUrl);
			}
			return prev.filter((it) => it.id !== id);
		});
	}, []);

	const handleRetryItem = useCallback(
		(id: string) => {
			const target = items.find((it) => it.id === id);
			if (target) {
				void startUploadForItem(target);
			}
		},
		[items, startUploadForItem],
	);

	const readyVideos = useMemo(
		() =>
			items
				.filter((it) => it.status === "ready" && it.uploaded)
				.map((it) => it.uploaded!),
		[items],
	);

	const hasUploading = useMemo(
		() => items.some((it) => it.status === "uploading"),
		[items],
	);

	const failedItems = useMemo(
		() => items.filter((it) => it.status === "error"),
		[items],
	);

	const handleRetryFailedUploads = useCallback(() => {
		for (const item of failedItems) {
			void startUploadForItem(item);
		}
	}, [failedItems, startUploadForItem]);

	const readyToLearn =
		!hasUploading && canStartStyleAnalysis(readyVideos.length);

	const handleSkipForNow = async () => {
		setIsSkipping(true);
		try {
			await skipOnboardingMutation({});
			router.replace("/projects");
		} catch (err) {
			toast.error(
				toHumanOnboardingError(err, "Could not skip onboarding right now."),
			);
		} finally {
			setIsSkipping(false);
		}
	};

	const handleRetrySavedJob = async (jobId: string) => {
		if (isRetryingSavedJob) return;
		setIsRetryingSavedJob(true);
		setStartError(null);
		try {
			const { attemptCount } = await triggerRetryForStyleJob({
				jobId,
				retryJobMutation: retryStyleLearningJobMutation,
				markFailedMutation: updateStyleLearningJobMutation,
			});
			setStartedJobId(jobId);
			setStage("journey");
			toast.success(
				`Retrying background style learning (attempt #${attemptCount})...`,
			);
		} catch (err) {
			const msg = toHumanOnboardingError(
				err,
				"Could not restart background learning right now. Please try again.",
			);
			setStartError(msg);
			toast.error(msg);
		} finally {
			setIsRetryingSavedJob(false);
		}
	};

	const handleStartBackgroundLearning = async () => {
		if (!readyToLearn || isStartingJob) return;
		setIsStartingJob(true);
		setStartError(null);
		let createdJobId: string | null = null;

		try {
			const created = await startStyleLearningJobMutation({
				sourceVideos: readyVideos,
			});
			createdJobId = created.jobId;

			await startBackgroundStyleJob({
				jobId: created.jobId,
				videos: readyVideos,
			});

			setStartedJobId(created.jobId);
			setStage("journey");
			toast.success(
				"Background style learning started! You can begin editing right away.",
			);
		} catch (err) {
			const msg = toHumanOnboardingError(
				err,
				"Unable to start background style learning right now. Please retry.",
			);
			if (createdJobId) {
				await updateStyleLearningJobMutation({
					jobId: createdJobId,
					status: "failed",
					stage: "failed",
					message: msg,
					error: msg,
				}).catch(() => null);
			}
			setStartError(msg);
			toast.error(msg);
		} finally {
			setIsStartingJob(false);
		}
	};

	const canLeaveToProjects = hasSatisfiedOnboardingGate(onboardingState);
	const activeSkill = onboardingState?.activeSkill as
		| UserStyleSkillRecord
		| null
		| undefined;
	const activeJob =
		latestJob && (!startedJobId || latestJob.jobId === startedJobId)
			? latestJob
			: null;
	const isJobRunning =
		activeJob?.status === "queued" || activeJob?.status === "running";

	return (
		<div className="bg-background relative min-h-screen overflow-x-hidden">
			{/* Subtle top atmospheric studio gradient */}
			<div
				aria-hidden="true"
				className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-gradient-to-b from-primary/10 via-primary/[0.03] to-transparent"
			/>

			{/* Top Layer Header */}
			<header className="border-border/60 bg-background/85 relative sticky top-0 z-30 border-b backdrop-blur-md">
				<div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-8">
					<div className="flex items-center gap-3">
						{canLeaveToProjects && (
							<>
								<Link
									href="/projects"
									className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs font-medium transition-colors"
								>
									<ArrowLeft className="size-3.5" />
									<span className="hidden sm:inline">Workspace</span>
								</Link>
								<div className="bg-border/70 h-4 w-px" />
							</>
						)}
						<Link href="/" className="flex items-center gap-2">
							<SimpleCutWordmark />
						</Link>
					</div>

					<div className="hidden lg:block">
						<TopStepper current={stage} onSelect={setStage} />
					</div>

					<div className="flex items-center gap-2">
						{stage !== "journey" && (
							<Button
								variant="ghost"
								size="sm"
								onClick={handleSkipForNow}
								disabled={isSkipping || isStartingJob}
								className="text-muted-foreground text-xs"
							>
								{isSkipping ? "Skipping..." : "Skip"}
							</Button>
						)}
						<ThemeToggle />
						<Button
							variant="outline"
							size="icon"
							asChild
							aria-label="Settings and AI Personality"
							title="Settings · AI Personality"
							className="size-8 rounded-full"
						>
							<Link href="/settings?tab=personality">
								<Settings className="size-3.5" />
							</Link>
						</Button>
						<UserAccountMenu />
					</div>
				</div>

				{/* Compact mobile stepper */}
				<div className="border-border/50 flex justify-center border-t px-4 py-2 lg:hidden">
					<TopStepper current={stage} onSelect={setStage} />
				</div>
			</header>

			{/* Top-Layer Focused Stage */}
			<main className="relative mx-auto flex max-w-5xl flex-col px-4 py-8 sm:px-8 sm:py-12">
				<AnimatePresence mode="wait">
					{/* STEP 1: WELCOME */}
					{stage === "welcome" && (
						<motion.section
							key="stage-welcome"
							initial={{ opacity: 0, y: 12 }}
							animate={{ opacity: 1, y: 0 }}
							exit={{ opacity: 0, y: -8 }}
							transition={{ duration: 0.24, ease: STEP_EASE }}
							className="border-border/70 bg-card/75 grid grid-cols-1 gap-8 rounded-3xl border p-6 shadow-xl backdrop-blur-md sm:p-10 lg:grid-cols-12 lg:items-center"
						>
							<div className="space-y-6 lg:col-span-6">
								<div className="border-primary/30 bg-primary/10 text-primary inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium">
									<Sparkles className="size-3" />
									Step 1 of 3 · Welcome
								</div>

								<div className="space-y-3">
									<h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
										Welcome to{" "}
										<span className="text-primary">SimpleCut</span>, the AI
										Video Editor
									</h1>
									<p className="text-muted-foreground text-sm leading-relaxed sm:text-base">
										Edit timelines, captions, color, sound effects, and motion
										layers naturally with AI. Next, bring 3–10 sample clips so
										SimpleCut learns <em>your</em> signature editing style in
										the background.
									</p>
								</div>

								<div className="space-y-3 border-t border-border/60 pt-5 text-xs">
									<div className="flex items-start gap-3">
										<div className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-lg">
											<Wand2 className="size-3.5" />
										</div>
										<div>
											<p className="font-semibold">
												Teaches AI Your Cuts, Look & Pacing
											</p>
											<p className="text-muted-foreground mt-0.5">
												Gemini watches your 3–10 videos alongside our full skill
												catalog and creates a private skill strictly for your
												account.
											</p>
										</div>
									</div>
									<div className="flex items-start gap-3">
										<div className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-lg">
											<Layers className="size-3.5" />
										</div>
										<div>
											<p className="font-semibold">
												Learns Quietly in the Background
											</p>
											<p className="text-muted-foreground mt-0.5">
												No waiting on spinners — jump into editing immediately
												and check live progress in Settings → Personality or the
												top bar avatar.
											</p>
										</div>
									</div>
								</div>

								<div className="flex flex-wrap items-center gap-3 pt-2">
									<Button
										size="lg"
										onClick={() => setStage("upload")}
										className="gap-2 rounded-full px-6"
									>
										<span>Bring Your Style</span>
										<ArrowRight className="size-4" />
									</Button>
									<Button
										size="lg"
										variant="ghost"
										onClick={handleSkipForNow}
										disabled={isSkipping}
										className="text-muted-foreground rounded-full px-5"
									>
										{isSkipping ? "Skipping..." : "Skip for now"}
									</Button>
								</div>
							</div>

							{/* Curated Cinema Showcase Collage */}
							<div className="grid grid-cols-2 gap-3 lg:col-span-6">
								<motion.div
									whileHover={{ y: -2 }}
									transition={{ duration: 0.2, ease: STEP_EASE }}
									className="border-border/60 relative aspect-[4/5] overflow-hidden rounded-2xl border shadow-md"
								>
									<img
										src="/home/hero-cinema.jpg"
										alt="Cinematic color and pacing preview"
										className="size-full object-cover"
									/>
									<div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-3 text-white">
										<p className="text-[11px] font-semibold">Cinema Cuts</p>
										<p className="text-[10px] text-white/75">
											AI pacing & color DNA
										</p>
									</div>
								</motion.div>

								<div className="flex flex-col gap-3">
									<motion.div
										whileHover={{ y: -2 }}
										transition={{ duration: 0.2, ease: STEP_EASE }}
										className="border-border/60 relative aspect-[16/10] overflow-hidden rounded-2xl border shadow-md"
									>
										<img
											src="/home/feature-studio.jpg"
											alt="SimpleCut Studio timeline workspace"
											className="size-full object-cover"
										/>
										<div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent p-2.5 text-white">
											<p className="text-[11px] font-semibold">
												Studio + Agent Chat
											</p>
										</div>
									</motion.div>

									<div className="grid grid-cols-2 gap-3">
										<motion.div
											whileHover={{ y: -2 }}
											transition={{ duration: 0.2, ease: STEP_EASE }}
											className="border-border/60 relative aspect-square overflow-hidden rounded-2xl border shadow-md"
										>
											<img
												src="/home/feature-pick.jpg"
												alt="Visual element selection"
												className="size-full object-cover"
											/>
											<div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 text-white">
												<p className="text-[10px] font-medium">Visual Pick</p>
											</div>
										</motion.div>
										<motion.div
											whileHover={{ y: -2 }}
											transition={{ duration: 0.2, ease: STEP_EASE }}
											className="border-border/60 relative aspect-square overflow-hidden rounded-2xl border shadow-md"
										>
											<img
												src="/home/usecase-social.jpg"
												alt="Short-form creator style"
												className="size-full object-cover"
											/>
											<div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 text-white">
												<p className="text-[10px] font-medium">Creator Style</p>
											</div>
										</motion.div>
									</div>
								</div>
							</div>
						</motion.section>
					)}

					{/* STEP 2: UPLOAD 3–10 REFERENCE VIDEOS (< 100 MB EACH) */}
					{stage === "upload" && (
						<motion.section
							key="stage-upload"
							initial={{ opacity: 0, y: 12 }}
							animate={{ opacity: 1, y: 0 }}
							exit={{ opacity: 0, y: -8 }}
							transition={{ duration: 0.24, ease: STEP_EASE }}
							className="border-border/70 bg-card/75 space-y-6 rounded-3xl border p-6 shadow-xl backdrop-blur-md sm:p-8"
						>
							<div className="flex flex-col justify-between gap-4 border-b border-border/60 pb-5 sm:flex-row sm:items-center">
								<div className="space-y-1.5">
									<div className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
										<Film className="size-3.5" />
										<span>Step 2 of 3 · Bring Your Reference Clips</span>
									</div>
									<h2 className="text-2xl font-semibold tracking-tight">
										Upload 3–10 reference videos (under 100 MB each)
									</h2>
									<p className="text-muted-foreground text-xs leading-relaxed sm:text-sm">
										Gemini AI will inspect all uploaded clips from storage in a
										background job, match them with SimpleCut’s skills, and save
										a personal skill only for your chats.
									</p>
								</div>
								<Badge
									variant={
										readyVideos.length >= MIN_ONBOARDING_VIDEOS
											? "default"
											: "outline"
									}
									className="h-7 shrink-0 self-start px-3 text-xs tabular-nums sm:self-center"
								>
									{readyVideos.length} / {MAX_ONBOARDING_VIDEOS} ready (min{" "}
									{MIN_ONBOARDING_VIDEOS})
								</Badge>
							</div>

							{/* Dropzone */}
							<div
								onDragOver={(e) => {
									e.preventDefault();
									setIsDragOver(true);
								}}
								onDragLeave={() => setIsDragOver(false)}
								onDrop={(e) => {
									e.preventDefault();
									setIsDragOver(false);
									handleFilesSelected(e.dataTransfer.files);
								}}
								onClick={() => {
									if (items.length < MAX_ONBOARDING_VIDEOS) {
										fileInputRef.current?.click();
									}
								}}
								role="button"
								tabIndex={0}
								onKeyDown={(e) => {
									if (
										(e.key === "Enter" || e.key === " ") &&
										items.length < MAX_ONBOARDING_VIDEOS
									) {
										e.preventDefault();
										fileInputRef.current?.click();
									}
								}}
								className={cn(
									"border-border/80 bg-background/60 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-all",
									isDragOver && "border-primary bg-primary/5",
									items.length >= MAX_ONBOARDING_VIDEOS &&
										"cursor-not-allowed opacity-60",
								)}
							>
								<input
									ref={fileInputRef}
									type="file"
									multiple
									accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/avi,video/mpeg,video/*"
									className="hidden"
									onChange={(e) => {
										if (e.target.files) {
											handleFilesSelected(e.target.files);
											e.target.value = "";
										}
									}}
								/>
								<div className="bg-primary/10 text-primary mb-3 flex size-12 items-center justify-center rounded-2xl">
									<UploadCloud className="size-6" />
								</div>
								<p className="text-sm font-medium">
									{items.length >= MAX_ONBOARDING_VIDEOS
										? "Maximum 10 clips selected"
										: "Drop 3 to 10 reference videos here, or click to browse"}
								</p>
								<p className="text-muted-foreground mt-1 text-xs">
									MP4, MOV, WebM, MKV or AVI · Each file strictly under 100 MB
								</p>
							</div>

							{rejectedNotices.length > 0 && (
								<div className="border-destructive/30 bg-destructive/10 text-destructive rounded-xl border px-4 py-3 text-xs">
									<p className="mb-1 font-medium">Some files were skipped:</p>
									<ul className="list-disc space-y-0.5 pl-4">
										{rejectedNotices.map((notice, idx) => (
											<li key={`${notice.name}-${idx}`}>
												<span className="font-medium">{notice.name}:</span>{" "}
												{notice.reason}
											</li>
										))}
									</ul>
								</div>
							)}

							{latestJob?.status === "failed" &&
								(latestJob.sourceVideos?.length ?? 0) >= MIN_ONBOARDING_VIDEOS &&
								items.length === 0 && (
									<div className="border-destructive/35 bg-destructive/10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs">
										<div className="flex items-start gap-2.5">
											<AlertCircle className="text-destructive mt-0.5 size-4 shrink-0" />
											<div>
												<p className="font-semibold">
													Previous style learning run hit a snag
												</p>
												<p className="text-muted-foreground mt-0.5">
													{toHumanOnboardingError(
														latestJob.error || latestJob.message,
														"You can retry with your already-uploaded clips or add new ones below.",
													)}
												</p>
											</div>
										</div>
										<Button
											size="sm"
											disabled={isRetryingSavedJob}
											onClick={() => handleRetrySavedJob(latestJob.jobId)}
											className="gap-1.5 rounded-full"
										>
											{isRetryingSavedJob ? (
												<Loader2 className="size-3.5 animate-spin" />
											) : (
												<RotateCcw className="size-3.5" />
											)}
											<span>
												{isRetryingSavedJob ? "Retrying..." : "Retry Previous Clips"}
											</span>
										</Button>
									</div>
								)}

							{failedItems.length > 0 && !hasUploading && (
								<div className="border-destructive/35 bg-destructive/10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs">
									<div className="flex items-start gap-2">
										<AlertCircle className="text-destructive mt-0.5 size-4 shrink-0" />
										<p>
											{failedItems.length} clip
											{failedItems.length === 1 ? "" : "s"} paused during upload.
											Retry now without losing your other clips.
										</p>
									</div>
									<Button
										size="sm"
										variant="outline"
										onClick={handleRetryFailedUploads}
										className="gap-1.5 rounded-full"
									>
										<RotateCcw className="size-3.5" />
										<span>Retry Failed Clips ({failedItems.length})</span>
									</Button>
								</div>
							)}

							{startError && (
								<div className="border-destructive/35 bg-destructive/10 text-destructive flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs">
									<div className="flex items-center gap-2">
										<AlertCircle className="size-4 shrink-0" />
										<span>{startError}</span>
									</div>
									<Button
										size="sm"
										variant="outline"
										disabled={!readyToLearn || isStartingJob}
										onClick={handleStartBackgroundLearning}
										className="gap-1.5 rounded-full"
									>
										<RotateCcw className="size-3.5" />
										<span>Retry Start</span>
									</Button>
								</div>
							)}

							{items.length > 0 && (
								<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
									{items.map((item) => (
										<SampleVideoCard
											key={item.id}
											item={item}
											disabled={isStartingJob}
											onRemove={handleRemoveItem}
											onRetry={handleRetryItem}
										/>
									))}
								</div>
							)}

							<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5">
								<div className="flex items-center gap-2">
									<Button
										variant="outline"
										size="sm"
										onClick={() => setStage("welcome")}
										disabled={isStartingJob}
										className="gap-1.5 rounded-full px-4"
									>
										<ArrowLeft className="size-3.5" />
										Back
									</Button>
									<Button
										variant="ghost"
										size="sm"
										onClick={handleSkipForNow}
										disabled={isSkipping || isStartingJob}
										className="text-muted-foreground rounded-full px-4 text-xs"
									>
										{isSkipping ? "Skipping..." : "Skip for now"}
									</Button>
								</div>

								<div className="flex items-center gap-3">
									<span className="text-muted-foreground hidden text-xs sm:inline">
										{hasUploading
											? "Uploading clips to private cloud storage..."
											: readyVideos.length < MIN_ONBOARDING_VIDEOS
												? `Add ${MIN_ONBOARDING_VIDEOS - readyVideos.length} more clip${MIN_ONBOARDING_VIDEOS - readyVideos.length === 1 ? "" : "s"}`
												: "Runs in background — start immediately"}
									</span>
									<Button
										size="lg"
										disabled={!readyToLearn || isStartingJob}
										onClick={handleStartBackgroundLearning}
										className="gap-2 rounded-full px-6"
									>
										{isStartingJob ? (
											<Loader2 className="size-4 animate-spin" />
										) : (
											<Wand2 className="size-4" />
										)}
										<span>
											{isStartingJob
												? "Starting Job..."
												: "Learn Style & Continue"}
										</span>
										<ArrowRight className="size-4" />
									</Button>
								</div>
							</div>
						</motion.section>
					)}

					{/* STEP 3: START YOUR JOURNEY (BACKGROUND LEARNING ACTIVE) */}
					{stage === "journey" && (
						<motion.section
							key="stage-journey"
							initial={{ opacity: 0, y: 12 }}
							animate={{ opacity: 1, y: 0 }}
							exit={{ opacity: 0, y: -8 }}
							transition={{ duration: 0.24, ease: STEP_EASE }}
							className="space-y-6"
						>
							<div className="border-border/70 bg-card/75 grid grid-cols-1 gap-8 rounded-3xl border p-6 shadow-xl backdrop-blur-md sm:p-10 lg:grid-cols-12 lg:items-center">
								<div className="space-y-6 lg:col-span-7">
									<div className="border-primary/30 bg-primary/10 text-primary inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium">
										<Sparkles className="size-3" />
										Step 3 of 3 · Start Your Journey
									</div>

									<div className="space-y-2.5">
										<h2 className="text-3xl font-semibold tracking-tight">
											{activeJob?.status === "completed"
												? "Your AI style is ready — let’s create"
												: activeJob?.status === "failed"
													? "Style learning paused — let’s retry"
													: "Your journey starts now"}
										</h2>
										<p className="text-muted-foreground text-sm leading-relaxed">
											{isJobRunning
												? `SimpleCut is watching your ${activeJob?.videoCount ?? readyVideos.length} clips in a background job and crafting your private editing skill. Track it anytime from your profile icon or Settings → Personality.`
												: activeJob?.status === "completed"
													? `Gemini finished analyzing your ${activeJob.videoCount} clips and saved "${activeJob.resultSkillName ?? "your personal skill"}" strictly for your AI chats.`
													: activeJob?.status === "failed"
														? toHumanOnboardingError(
																activeJob.error || activeJob.message,
																"Our AI trainer ran into a temporary interruption. Retry below using your already-uploaded clips.",
															)
														: "Your workspace is unlocked. You can track or manage your AI personality anytime inside Settings → Personality."}
										</p>
									</div>

									{/* Live Background Job Progress Strip */}
									{activeJob && (
										<div className="border-border/70 bg-background/70 rounded-2xl border p-4">
											<div className="flex items-center justify-between gap-2 text-xs">
												<span className="flex items-center gap-2 font-semibold">
													{isJobRunning ? (
														<Loader2 className="text-primary size-4 animate-spin" />
													) : activeJob.status === "completed" ? (
														<CheckCircle2 className="size-4 text-emerald-500" />
													) : (
														<AlertCircle className="text-destructive size-4" />
													)}
													{activeJob.status === "completed"
														? `Learned: ${activeJob.resultSkillName || "Personal Style Skill"}`
														: activeJob.status === "failed"
															? "Background Style Learning Interrupted"
															: "Background Style Learning Job"}
												</span>
												<span className="font-mono text-xs tabular-nums">
													{(activeJob.attemptCount ?? 1) > 1
														? `Attempt #${activeJob.attemptCount} · `
														: ""}
													{activeJob.progress}%
												</span>
											</div>
											<Progress value={activeJob.progress} className="mt-2.5 h-2" />
											<p className="text-muted-foreground mt-2 text-xs">
												{toHumanOnboardingError(
													activeJob.error || activeJob.message,
													"Working on your personal editing skill.",
												)}
											</p>
										</div>
									)}

									<div className="flex flex-wrap items-center gap-3 pt-1">
										{activeJob?.status === "failed" &&
											(activeJob.sourceVideos?.length ?? 0) >= MIN_ONBOARDING_VIDEOS && (
												<Button
													size="lg"
													disabled={isRetryingSavedJob}
													onClick={() => handleRetrySavedJob(activeJob.jobId)}
													className="gap-2 rounded-full px-6"
												>
													{isRetryingSavedJob ? (
														<Loader2 className="size-4 animate-spin" />
													) : (
														<RotateCcw className="size-4" />
													)}
													<span>
														{isRetryingSavedJob ? "Retrying..." : "Retry Background Learning"}
													</span>
												</Button>
											)}
										{activeJob?.status === "failed" && (
											<Button
												size="lg"
												variant="outline"
												onClick={() => setStage("upload")}
												className="gap-2 rounded-full px-5"
											>
												<ArrowLeft className="size-4" />
												<span>Re-upload Clips</span>
											</Button>
										)}
										<Button
											size="lg"
											variant={activeJob?.status === "failed" ? "outline" : "default"}
											onClick={() => router.replace("/projects")}
											className="gap-2 rounded-full px-6"
										>
											<span>Start Your Journey</span>
											<ArrowRight className="size-4" />
										</Button>
										<Button
											size="lg"
											variant="outline"
											asChild
											className="gap-2 rounded-full px-5"
										>
											<Link href="/settings?tab=personality">
												<Settings className="size-4" />
												<span>Settings · Personality</span>
											</Link>
										</Button>
									</div>
								</div>

								{/* Crisp Destination Preview Images */}
								<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-5 lg:grid-cols-1">
									<div className="border-border/60 relative aspect-[16/9] overflow-hidden rounded-2xl border shadow-md">
										<img
											src="/home/bento-cinema.jpg"
											alt="SimpleCut Agent & Studio Editing"
											className="size-full object-cover"
										/>
										<div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-3.5 text-white">
											<p className="text-xs font-semibold">
												Agent Chat + Studio Timeline
											</p>
											<p className="text-[11px] text-white/75">
												Your personal skill auto-applies in every chat
											</p>
										</div>
									</div>
									<div className="border-border/60 relative aspect-[16/9] overflow-hidden rounded-2xl border shadow-md">
										<img
											src="/home/usecase-podcast.jpg"
											alt="Settings Personality tracking"
											className="size-full object-cover"
										/>
										<div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-3.5 text-white">
											<p className="text-xs font-semibold">
												Live Status in Profile & Settings
											</p>
											<p className="text-[11px] text-white/75">
												Inspect Style DNA or toggle anytime in Personality
											</p>
										</div>
									</div>
								</div>
							</div>

							{/* If job completed while user stayed on screen, show learned DNA cleanly */}
							{activeJob?.status === "completed" && activeSkill && (
								<div className="border-border/70 bg-card/70 rounded-3xl border p-6">
									<div className="mb-4 flex items-center justify-between gap-2">
										<div className="flex items-center gap-2">
											<Badge className="gap-1">
												<Lock className="size-3" />
												Active in Your AI Chats
											</Badge>
											<h3 className="text-sm font-semibold">
												{activeSkill.name}
											</h3>
										</div>
										<Button asChild size="sm" variant="outline">
											<Link href="/settings?tab=personality">
												Edit in Settings
											</Link>
										</Button>
									</div>
									<StyleProfileSummary styleProfile={activeSkill.styleProfile} />
								</div>
							)}
						</motion.section>
					)}
				</AnimatePresence>
			</main>
		</div>
	);
}
