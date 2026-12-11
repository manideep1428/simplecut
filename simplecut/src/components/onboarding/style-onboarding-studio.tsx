"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import {
	ArrowLeft,
	ArrowRight,
	AudioLines,
	CheckCircle2,
	ChevronDown,
	ChevronUp,
	Film,
	Layers,
	Lock,
	Palette,
	RefreshCw,
	ShieldCheck,
	Sparkles,
	Subtitles,
	Trash2,
	UploadCloud,
	Wand2,
	X,
	Zap,
} from "lucide-react";
import { api } from "@convex/_generated/api";
import { SimpleCutWordmark } from "@/components/simple-cut-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserAccountMenu } from "@/components/auth/user-account-menu";
import { Button } from "@/components/editor-ui/button";
import { Input } from "@/components/editor-ui/input";
import { Textarea } from "@/components/editor-ui/textarea";
import { Progress } from "@/components/editor-ui/progress";
import { Switch } from "@/components/editor-ui/switch";
import { Badge } from "@/components/ui/badge";
import {
	MAX_ONBOARDING_VIDEOS,
	MIN_ONBOARDING_VIDEOS,
	type GeneratedUserSkillDraft,
	type OnboardingSourceVideo,
	type UserStyleSkillRecord,
	analyzeOnboardingStyle,
	canStartStyleAnalysis,
	formatBytes,
	formatDurationCompact,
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

type WizardStep = "upload" | "analyzing" | "review";

const BUILTIN_SKILL_LABELS = [
	"cinematic-veo-prompt",
	"doodle-video-editing",
	"video-captions-and-sfx",
	"video-effects",
	"vertical-short-video",
	"studio-motion-layers",
];

function StageStepper({ current }: { current: WizardStep }) {
	const steps: Array<{ id: WizardStep; num: number; label: string }> = [
		{ id: "upload", num: 1, label: "Bring 3–5 Style Videos" },
		{ id: "analyzing", num: 2, label: "AI Editor Analysis" },
		{ id: "review", num: 3, label: "Your Private Skill" },
	];

	const activeIdx = steps.findIndex((s) => s.id === current);

	return (
		<div className="flex flex-wrap items-center gap-2 text-xs">
			{steps.map((step, index) => {
				const isDone = index < activeIdx;
				const isCurrent = index === activeIdx;
				return (
					<div key={step.id} className="flex items-center gap-2">
						<div
							className={cn(
								"flex items-center gap-2 rounded-full border px-3 py-1 transition-colors",
								isCurrent &&
									"border-primary/60 bg-primary/10 text-foreground font-medium",
								isDone &&
									"border-emerald-500/40 bg-emerald-500/10 text-emerald-500 font-medium",
								!isCurrent &&
									!isDone &&
									"border-border/70 bg-card/40 text-muted-foreground",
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
						</div>
						{index < steps.length - 1 && (
							<span className="text-muted-foreground/40 hidden sm:inline">
								/
							</span>
						)}
					</div>
				);
			})}
		</div>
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
		<div className="border-border/70 bg-background/70 group relative flex flex-col overflow-hidden rounded-xl border transition-colors hover:border-border">
			<div className="bg-muted/40 relative aspect-video w-full overflow-hidden">
				<video
					src={item.previewUrl}
					muted
					playsInline
					preload="metadata"
					className="size-full object-cover"
				/>
				<div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2.5 py-2 text-[11px] text-white">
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

			<div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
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
					<p className="text-[11px] text-emerald-500">
						Stored cleanly in your private bucket
					</p>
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

function StyleAxisCard({
	icon: Icon,
	title,
	value,
}: {
	icon: React.ComponentType<{ className?: string }>;
	title: string;
	value: string;
}) {
	return (
		<div className="border-border/70 bg-background/60 rounded-xl border p-3.5">
			<div className="mb-1.5 flex items-center gap-2">
				<Icon className="text-primary size-4 shrink-0" />
				<span className="text-xs font-semibold tracking-tight">{title}</span>
			</div>
			<p className="text-muted-foreground text-xs leading-relaxed">{value}</p>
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

	const saveGeneratedSkill = useMutation(api.userSkills.saveGeneratedSkill);
	const skipOnboardingMutation = useMutation(api.userSkills.skipOnboarding);
	const setActiveSkillMutation = useMutation(api.userSkills.setActiveSkill);
	const deleteMySkillMutation = useMutation(api.userSkills.deleteMySkill);

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const previewUrlsRef = useRef<Set<string>>(new Set());

	const [items, setItems] = useState<UploadItem[]>([]);
	const [rejectedNotices, setRejectedNotices] = useState<
		Array<{ name: string; reason: string }>
	>([]);
	const [isDragOver, setIsDragOver] = useState(false);
	const [userNotes, setUserNotes] = useState("");
	const [step, setStep] = useState<WizardStep>("upload");

	const [analysisStageMessage, setAnalysisStageMessage] = useState(
		"Preparing Gemini AI video editor...",
	);
	const [analysisProgress, setAnalysisProgress] = useState(10);
	const [thoughtStream, setThoughtStream] = useState<string[]>([]);
	const [showThoughts, setShowThoughts] = useState(false);
	const [analysisError, setAnalysisError] = useState<string | null>(null);

	const [draft, setDraft] = useState<GeneratedUserSkillDraft | null>(null);
	const [editingSkillId, setEditingSkillId] = useState<string | undefined>();
	const [triggersInput, setTriggersInput] = useState("");
	const [isSaving, setIsSaving] = useState(false);
	const [isSkipping, setIsSkipping] = useState(false);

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
			const msg = err instanceof Error ? err.message : "Upload failed.";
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

	const readyToAnalyze =
		!hasUploading && canStartStyleAnalysis(readyVideos.length);

	const handleRunAnalysis = async () => {
		if (!readyToAnalyze) return;
		setAnalysisError(null);
		setThoughtStream([]);
		setAnalysisProgress(10);
		setAnalysisStageMessage("Sending your 3–5 videos to Gemini Style AI...");
		setStep("analyzing");

		try {
			const generated = await analyzeOnboardingStyle({
				videos: readyVideos,
				userNotes: userNotes.trim() || undefined,
				onEvent: (event) => {
					if (event.type === "status") {
						setAnalysisStageMessage(event.message);
						if (typeof event.progress === "number") {
							setAnalysisProgress(event.progress);
						}
					} else if (event.type === "thought") {
						setThoughtStream((prev) => [...prev, event.text]);
					}
				},
			});

			setDraft(generated);
			setEditingSkillId(undefined);
			setTriggersInput(generated.triggers.join(", "));
			setStep("review");
			toast.success("Your personalized editing skill is ready!");
		} catch (err) {
			const message =
				err instanceof Error ? err.message : "Failed to analyze your videos.";
			setAnalysisError(message);
			setStep("upload");
			toast.error(message);
		}
	};

	const handleSaveSkill = async () => {
		if (!draft) return;
		setIsSaving(true);
		try {
			const cleanedTriggers = triggersInput
				.split(",")
				.map((t) => t.trim())
				.filter(Boolean);

			await saveGeneratedSkill({
				...(editingSkillId ? { skillId: editingSkillId } : {}),
				name: draft.name,
				description: draft.description,
				instructions: draft.instructions,
				triggers:
					cleanedTriggers.length > 0 ? cleanedTriggers : draft.triggers,
				styleProfile: draft.styleProfile,
				sourceVideos: draft.sourceVideos,
				userNotes: draft.userNotes,
				activate: true,
			});

			toast.success(
				`Saved "${draft.name}" privately to your account & enabled it in your AI chats.`,
			);
			router.push("/projects");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Failed to save skill.";
			toast.error(msg);
		} finally {
			setIsSaving(false);
		}
	};

	const handleSkipForNow = async () => {
		setIsSkipping(true);
		try {
			await skipOnboardingMutation({});
			router.push("/projects");
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : "Could not skip onboarding.";
			toast.error(msg);
		} finally {
			setIsSkipping(false);
		}
	};

	const handleLoadSavedSkillIntoReview = (skill: UserStyleSkillRecord) => {
		setDraft({
			name: skill.name,
			description: skill.description,
			instructions: skill.instructions,
			triggers: skill.triggers,
			styleProfile: skill.styleProfile,
			sourceVideos: skill.sourceVideos,
			userNotes: skill.userNotes,
		});
		setEditingSkillId(skill.skillId);
		setTriggersInput(skill.triggers.join(", "));
		setStep("review");
	};

	const savedSkills = (onboardingState?.skills ?? []) as UserStyleSkillRecord[];

	return (
		<div className="bg-background min-h-screen">
			<header className="border-border/60 bg-background/85 sticky top-0 z-20 border-b backdrop-blur-md">
				<div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-8">
					<div className="flex items-center gap-4">
						<Link
							href="/projects"
							className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs font-medium transition-colors"
						>
							<ArrowLeft className="size-3.5" />
							<span className="hidden sm:inline">Projects</span>
						</Link>
						<div className="bg-border/70 h-4 w-px" />
						<Link href="/" className="flex items-center gap-2">
							<SimpleCutWordmark />
						</Link>
					</div>

					<div className="flex items-center gap-2.5">
						<Badge
							variant="outline"
							className="border-primary/30 bg-primary/5 text-primary hidden gap-1.5 px-2.5 py-1 text-[11px] sm:inline-flex"
						>
							<Lock className="size-3" />
							Private to your account
						</Badge>
						<Button
							variant="ghost"
							size="sm"
							onClick={handleSkipForNow}
							disabled={isSkipping || step === "analyzing"}
							className="text-muted-foreground text-xs"
						>
							{isSkipping ? "Skipping..." : "Skip for now"}
						</Button>
						<ThemeToggle />
						<UserAccountMenu />
					</div>
				</div>
			</header>

			<main className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
				{/* Hero & Stepper */}
				<div className="mb-8 flex flex-col justify-between gap-4 border-b border-border/60 pb-6 lg:flex-row lg:items-end">
					<div className="max-w-2xl space-y-2">
						<div className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-medium text-primary">
							<Sparkles className="size-3" />
							Bring Your Style in Video Editing
						</div>
						<h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
							Teach SimpleCut AI how <span className="text-primary">you</span>{" "}
							edit
						</h1>
						<p className="text-muted-foreground text-sm leading-relaxed">
							Upload 3 to 5 videos you’ve edited or love (under 100 MB each). A
							dedicated Gemini Editor reads every clip from storage, maps your
							style across all SimpleCut editing skills, and saves a private
							skill active only in your AI chats.
						</p>
					</div>
					<StageStepper current={step} />
				</div>

				{/* STEP 1: Upload 3–5 Videos */}
				{step === "upload" && (
					<div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
						<section className="space-y-5 lg:col-span-8">
							<div className="border-border/70 bg-card/60 rounded-2xl border p-5 sm:p-6">
								<div className="mb-4 flex flex-wrap items-center justify-between gap-2">
									<div>
										<h2 className="text-base font-semibold">
											Upload 3–5 Reference Videos
										</h2>
										<p className="text-muted-foreground text-xs">
											Each clip must be under 100 MB · Stored privately in your
											user folder
										</p>
									</div>
									<Badge
										variant={
											readyVideos.length >= MIN_ONBOARDING_VIDEOS
												? "default"
												: "outline"
										}
										className="h-6 px-2.5 text-xs tabular-nums"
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
										"border-border/80 bg-background/60 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-9 text-center transition-all",
										isDragOver && "border-primary bg-primary/5 scale-[0.995]",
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
											? "Maximum 5 clips selected"
											: "Drop 3–5 reference videos here, or click to browse"}
									</p>
									<p className="text-muted-foreground mt-1 text-xs">
										MP4, MOV, WebM, MKV or AVI · Up to 100 MB per video
									</p>
								</div>

								{rejectedNotices.length > 0 && (
									<div className="border-destructive/30 bg-destructive/10 text-destructive mt-4 rounded-xl border px-3.5 py-2.5 text-xs">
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

								{analysisError && (
									<div className="border-destructive/30 bg-destructive/10 text-destructive mt-4 rounded-xl border px-3.5 py-2.5 text-xs">
										{analysisError}
									</div>
								)}

								{items.length > 0 && (
									<div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
										{items.map((item) => (
											<SampleVideoCard
												key={item.id}
												item={item}
												disabled={false}
												onRemove={handleRemoveItem}
												onRetry={handleRetryItem}
											/>
										))}
									</div>
								)}

								<div className="mt-5 space-y-2">
									<label
										htmlFor="style-notes"
										className="text-xs font-medium"
									>
										Tell Gemini what you care about most (optional)
									</label>
									<Textarea
										id="style-notes"
										rows={3}
										value={userNotes}
										onChange={(e) => setUserNotes(e.target.value)}
										placeholder="Example: Fast 1.5s cuts on vocal pauses, clean film grain look, punchy uppercase yellow captions on key words, whooshes before every B-roll switch..."
										className="text-xs"
									/>
								</div>

								<div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
									<p className="text-muted-foreground text-xs">
										{hasUploading
											? "Uploading your clips to private cloud storage..."
											: readyVideos.length < MIN_ONBOARDING_VIDEOS
												? `Upload ${MIN_ONBOARDING_VIDEOS - readyVideos.length} more clip${MIN_ONBOARDING_VIDEOS - readyVideos.length === 1 ? "" : "s"} to unlock Gemini AI style analysis.`
												: `All ${readyVideos.length} videos stored and ready for editor review.`}
									</p>
									<Button
										size="lg"
										disabled={!readyToAnalyze}
										onClick={handleRunAnalysis}
										className="gap-2"
									>
										<Wand2 className="size-4" />
										Analyze My Style with Gemini AI
										<ArrowRight className="size-4" />
									</Button>
								</div>
							</div>
						</section>

						{/* Right Sidebar */}
						<aside className="space-y-4 lg:col-span-4">
							<div className="border-border/70 bg-card/60 rounded-2xl border p-5">
								<div className="mb-3 flex items-center gap-2">
									<ShieldCheck className="text-primary size-4" />
									<h3 className="text-sm font-semibold">
										How your personal skill works
									</h3>
								</div>
								<ul className="space-y-3 text-xs">
									<li className="flex gap-2.5">
										<Film className="text-primary mt-0.5 size-4 shrink-0" />
										<div>
											<p className="font-medium">Dedicated Storage Video AI</p>
											<p className="text-muted-foreground leading-relaxed">
												A separate Gemini pipeline fetches your 3–5 videos from
												storage and watches pacing, cuts, captions, color & SFX
												like a human editor.
											</p>
										</div>
									</li>
									<li className="flex gap-2.5">
										<Layers className="text-primary mt-0.5 size-4 shrink-0" />
										<div>
											<p className="font-medium">Built on all existing skills</p>
											<p className="text-muted-foreground leading-relaxed">
												We feed all SimpleCut skills (captions/SFX, doodle,
												effects, studio motion, vertical shorts, Veo prompts)
												into Gemini so your new skill knows which tools to
												trigger.
											</p>
										</div>
									</li>
									<li className="flex gap-2.5">
										<Lock className="text-primary mt-0.5 size-4 shrink-0" />
										<div>
											<p className="font-medium">
												Sent only to your chats
											</p>
											<p className="text-muted-foreground leading-relaxed">
												Saved in Convex under your authenticated user ID and
												injected only when <strong>you</strong> chat in Agent
												or Studio mode.
											</p>
										</div>
									</li>
								</ul>

								<div className="border-border/60 mt-4 border-t pt-3">
									<p className="text-muted-foreground mb-2 text-[11px] font-medium">
										Existing SimpleCut skills paired with your style:
									</p>
									<div className="flex flex-wrap gap-1.5">
										{BUILTIN_SKILL_LABELS.map((skillName) => (
											<Badge
												key={skillName}
												variant="outline"
												className="text-[10px]"
											>
												{skillName}
											</Badge>
										))}
									</div>
								</div>
							</div>

							{savedSkills.length > 0 && (
								<div className="border-border/70 bg-card/60 rounded-2xl border p-5">
									<h3 className="mb-3 text-sm font-semibold">
										Your Saved Personal Skills ({savedSkills.length})
									</h3>
									<div className="space-y-2.5">
										{savedSkills.map((skill) => (
											<div
												key={skill.skillId}
												className={cn(
													"border-border/70 bg-background/60 rounded-xl border p-3 transition-colors",
													skill.isActive && "border-primary/50 bg-primary/5",
												)}
											>
												<div className="flex items-start justify-between gap-2">
													<div className="min-w-0">
														<div className="flex items-center gap-1.5">
															<p className="truncate text-xs font-semibold">
																{skill.name}
															</p>
															{skill.isActive && (
																<Badge className="h-4 px-1.5 text-[9px]">
																	Active
																</Badge>
															)}
														</div>
														<p className="text-muted-foreground mt-0.5 line-clamp-2 text-[11px]">
															{skill.description}
														</p>
													</div>
													<Switch
														checked={skill.isActive}
														aria-label={`Toggle ${skill.name}`}
														onCheckedChange={async (checked) => {
															await setActiveSkillMutation({
																skillId: checked ? skill.skillId : null,
															});
															toast.success(
																checked
																	? `"${skill.name}" enabled for your AI chats.`
																	: "Personal style paused in AI chats.",
															);
														}}
													/>
												</div>
												<div className="mt-2.5 flex items-center justify-between gap-2">
													<Button
														size="sm"
														variant="outline"
														className="h-7 px-2.5 text-[11px]"
														onClick={() =>
															handleLoadSavedSkillIntoReview(skill)
														}
													>
														Inspect & Edit
													</Button>
													<Button
														size="sm"
														variant="ghost"
														aria-label={`Delete ${skill.name}`}
														className="text-muted-foreground hover:text-destructive h-7 px-2 text-[11px]"
														onClick={async () => {
															await deleteMySkillMutation({
																skillId: skill.skillId,
															});
															toast.success(`Deleted "${skill.name}".`);
														}}
													>
														<Trash2 className="size-3.5" />
													</Button>
												</div>
											</div>
										))}
									</div>
								</div>
							)}
						</aside>
					</div>
				)}

				{/* STEP 2: Live Gemini Analysis */}
				{step === "analyzing" && (
					<div className="border-border/70 bg-card/60 mx-auto max-w-2xl rounded-2xl border p-6 sm:p-8">
						<div className="flex flex-col items-center text-center">
							<div className="bg-primary/15 text-primary mb-4 flex size-14 items-center justify-center rounded-2xl">
								<Sparkles className="size-7 animate-pulse" />
							</div>
							<h2 className="text-lg font-semibold">
								Watching your {readyVideos.length} reference videos as an
								editor...
							</h2>
							<p className="text-muted-foreground mt-1 text-sm">
								{analysisStageMessage}
							</p>

							<div className="mt-6 w-full space-y-2">
								<Progress value={analysisProgress} className="h-2.5" />
								<div className="text-muted-foreground flex justify-between text-xs tabular-nums">
									<span>Storage → Gemini Multimodal Editor</span>
									<span>{analysisProgress}%</span>
								</div>
							</div>

							{thoughtStream.length > 0 && (
								<div className="mt-6 w-full text-left">
									<button
										type="button"
										onClick={() => setShowThoughts((v) => !v)}
										className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-xs font-medium"
									>
										{showThoughts ? (
											<ChevronUp className="size-3.5" />
										) : (
											<ChevronDown className="size-3.5" />
										)}
										Editor Reasoning Notes ({thoughtStream.length})
									</button>
									{showThoughts && (
										<div className="border-border/60 bg-background/70 text-muted-foreground mt-2 max-h-48 overflow-y-auto rounded-xl border p-3 text-xs whitespace-pre-wrap">
											{thoughtStream.join("\n\n")}
										</div>
									)}
								</div>
							)}
						</div>
					</div>
				)}

				{/* STEP 3: Review & Save Private User Skill */}
				{step === "review" && draft && (
					<div className="space-y-6">
						<div className="border-border/70 bg-card/60 flex flex-col justify-between gap-4 rounded-2xl border p-5 sm:flex-row sm:items-center sm:p-6">
							<div className="space-y-1">
								<div className="flex flex-wrap items-center gap-2">
									<Badge className="gap-1">
										<Lock className="size-3" />
										Private User Skill
									</Badge>
									{draft.modelUsed && (
										<Badge variant="outline" className="text-[11px]">
											Analyzed with {draft.modelUsed}
										</Badge>
									)}
								</div>
								<h2 className="text-xl font-semibold">{draft.name}</h2>
								<p className="text-muted-foreground text-sm">
									{draft.description}
								</p>
							</div>
							<div className="flex flex-wrap items-center gap-2.5">
								<Button
									variant="outline"
									onClick={() => setStep("upload")}
									disabled={isSaving}
									className="gap-1.5"
								>
									<RefreshCw className="size-3.5" />
									Try Different Clips
								</Button>
								<Button
									size="lg"
									onClick={handleSaveSkill}
									disabled={isSaving}
									className="gap-2"
								>
									<CheckCircle2 className="size-4" />
									{isSaving
										? "Saving Skill..."
										: "Save Skill & Enable in My AI Chat"}
								</Button>
							</div>
						</div>

						{/* Editable Metadata + 6-Axis Style DNA */}
						<div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
							<div className="space-y-5 lg:col-span-7">
								<div className="border-border/70 bg-card/60 rounded-2xl border p-5">
									<h3 className="mb-3 text-sm font-semibold">
										Extracted Editing Style DNA
									</h3>
									<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
										<StyleAxisCard
											icon={Zap}
											title="Pacing & Cuts"
											value={draft.styleProfile.pacing}
										/>
										<StyleAxisCard
											icon={Palette}
											title="Color & Visual Look"
											value={draft.styleProfile.colorAndLook}
										/>
										<StyleAxisCard
											icon={Subtitles}
											title="Caption Style"
											value={draft.styleProfile.captionStyle}
										/>
										<StyleAxisCard
											icon={AudioLines}
											title="Audio, Music & SFX"
											value={draft.styleProfile.audioAndSfx}
										/>
										<StyleAxisCard
											icon={Layers}
											title="Motion & Transitions"
											value={draft.styleProfile.motionAndTransitions}
										/>
										<StyleAxisCard
											icon={Film}
											title="Story & Hook Arc"
											value={draft.styleProfile.storyStructure}
										/>
									</div>

									{draft.styleProfile.recommendedBuiltInSkills.length > 0 && (
										<div className="mt-4 border-t border-border/60 pt-4">
											<p className="mb-2 text-xs font-semibold">
												Existing SimpleCut Skills Paired with Your Style
											</p>
											<div className="flex flex-wrap gap-1.5">
												{draft.styleProfile.recommendedBuiltInSkills.map(
													(skillName) => (
														<Badge key={skillName} variant="secondary">
															{skillName}
														</Badge>
													),
												)}
											</div>
										</div>
									)}

									<div className="mt-4 grid grid-cols-1 gap-4 border-t border-border/60 pt-4 sm:grid-cols-2">
										<div>
											<p className="mb-1.5 text-xs font-semibold text-emerald-500">
												Signature DO Rules
											</p>
											<ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
												{draft.styleProfile.signatureRules.map((rule, idx) => (
													<li key={idx}>{rule}</li>
												))}
											</ul>
										</div>
										<div>
											<p className="mb-1.5 text-xs font-semibold text-amber-500">
												Avoid (Style Breakers)
											</p>
											<ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
												{draft.styleProfile.avoidRules.map((rule, idx) => (
													<li key={idx}>{rule}</li>
												))}
											</ul>
										</div>
									</div>
								</div>

								{/* Per-Video Editor Breakdown */}
								<div className="border-border/70 bg-card/60 rounded-2xl border p-5">
									<h3 className="mb-3 text-sm font-semibold">
										Clip-by-Clip Editor Observations (
										{draft.sourceVideos.length})
									</h3>
									<div className="space-y-2.5">
										{draft.sourceVideos.map((vid, idx) => {
											const breakdown = draft.videoBreakdowns?.find(
												(b) =>
													b.fileName.toLowerCase() ===
													vid.fileName.toLowerCase(),
											);
											const summary =
												breakdown?.summary ?? vid.videoSummary;
											return (
												<div
													key={`${vid.storageKey}-${idx}`}
													className="border-border/60 bg-background/60 rounded-xl border p-3 text-xs"
												>
													<div className="flex flex-wrap items-center justify-between gap-2">
														<span className="font-medium">
															{idx + 1}. {vid.fileName}
														</span>
														<div className="flex items-center gap-2 text-[11px] text-muted-foreground">
															{breakdown?.estimatedCutPace && (
																<Badge variant="outline" className="text-[10px]">
																	{breakdown.estimatedCutPace}
																</Badge>
															)}
															<span>{formatBytes(vid.sizeBytes)}</span>
															{vid.durationSeconds && (
																<span>
																	{formatDurationCompact(vid.durationSeconds)}
																</span>
															)}
														</div>
													</div>
													{summary && (
														<p className="text-muted-foreground mt-1.5 leading-relaxed">
															{summary}
														</p>
													)}
												</div>
											);
										})}
									</div>
								</div>
							</div>

							{/* Right Column: Editable SKILL.md Prompt */}
							<div className="space-y-4 lg:col-span-5">
								<div className="border-border/70 bg-card/60 rounded-2xl border p-5 space-y-4">
									<div className="flex items-center justify-between">
										<h3 className="text-sm font-semibold">
											Customize Your Private AI Skill
										</h3>
										<Badge variant="outline" className="text-[10px]">
											User-Only Chat Injection
										</Badge>
									</div>

									<div className="space-y-1.5">
										<label className="text-xs font-medium">Skill Name</label>
										<Input
											value={draft.name}
											maxLength={80}
											onChange={(e) =>
												setDraft((prev) =>
													prev ? { ...prev, name: e.target.value } : prev,
												)
											}
										/>
									</div>

									<div className="space-y-1.5">
										<label className="text-xs font-medium">Description</label>
										<Textarea
											rows={2}
											value={draft.description}
											maxLength={500}
											onChange={(e) =>
												setDraft((prev) =>
													prev
														? { ...prev, description: e.target.value }
														: prev,
												)
											}
											className="text-xs"
										/>
									</div>

									<div className="space-y-1.5">
										<label className="text-xs font-medium">
											Style Keywords / Triggers (comma separated)
										</label>
										<Input
											value={triggersInput}
											onChange={(e) => setTriggersInput(e.target.value)}
											placeholder="fast cuts, creator shorts, crisp captions"
										/>
									</div>

									<div className="space-y-1.5">
										<label className="text-xs font-medium">
											SKILL.md Instructions (Sent Automatically to Your AI
											Chat)
										</label>
										<Textarea
											rows={15}
											value={draft.instructions}
											maxLength={12000}
											onChange={(e) =>
												setDraft((prev) =>
													prev
														? { ...prev, instructions: e.target.value }
														: prev,
												)
											}
											className="font-mono text-xs leading-relaxed"
										/>
										<p className="text-muted-foreground text-[11px]">
											Saved privately to your Convex account. Never shared with
											other creators or global skill prompts.
										</p>
									</div>
								</div>
							</div>
						</div>
					</div>
				)}
			</main>
		</div>
	);
}
