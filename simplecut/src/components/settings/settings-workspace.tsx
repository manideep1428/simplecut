"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import {
	AlertCircle,
	ArrowLeft,
	ArrowRight,
	CheckCircle2,
	Clock,
	Film,
	LayoutPanelTop,
	Loader2,
	Lock,
	PencilLine,
	RotateCcw,
	Settings,
	Sparkles,
	Trash2,
	User as UserIcon,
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
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@/components/editor-ui/tabs";
import { Badge } from "@/components/ui/badge";
import { StyleProfileSummary } from "@/components/onboarding/style-profile-summary";
import {
	formatBytes,
	formatDurationCompact,
	toHumanOnboardingError,
	triggerRetryForStyleJob,
	type UserStyleSkillRecord,
} from "@/lib/style-onboarding";
import { useWorkspaceStore } from "@/editor/workspace-store";
import { cn } from "@/utils/ui";

function formatRelativeTime(timestamp: number): string {
	const diffSeconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
	if (diffSeconds < 60) return `${diffSeconds}s ago`;
	const mins = Math.round(diffSeconds / 60);
	if (mins < 60) return `${mins}m ago`;
	const hrs = Math.round(mins / 60);
	return `${hrs}h ago`;
}

export function SettingsWorkspace() {
	const searchParams = useSearchParams();
	const requestedTab =
		searchParams.get("tab") === "account" ? "account" : "personality";

	const { user } = useAuth();
	const { isAuthenticated } = useConvexAuth();
	const workspaceMode = useWorkspaceStore((s) => s.workspaceMode);
	const setWorkspaceMode = useWorkspaceStore((s) => s.setWorkspaceMode);

	const onboardingState = useQuery(
		api.userSkills.getOnboardingState,
		isAuthenticated ? {} : "skip",
	);
	const latestJob = useQuery(
		api.userSkills.getLatestStyleJob,
		isAuthenticated ? {} : "skip",
	);
	const jobHistory = useQuery(
		api.userSkills.listMyStyleJobs,
		isAuthenticated ? {} : "skip",
	);

	const setActiveSkill = useMutation(api.userSkills.setActiveSkill);
	const updateMySkill = useMutation(api.userSkills.updateMySkill);
	const deleteMySkill = useMutation(api.userSkills.deleteMySkill);
	const retryStyleLearningJob = useMutation(api.userSkills.retryStyleLearningJob);
	const updateStyleLearningJob = useMutation(
		api.userSkills.updateStyleLearningJob,
	);

	const [activeTab, setActiveTab] = useState<"personality" | "account">(
		requestedTab,
	);
	const requestedTabParam = searchParams.get("tab");

	useEffect(() => {
		if (requestedTabParam === "account") {
			setActiveTab("account");
		} else if (requestedTabParam === "personality") {
			setActiveTab("personality");
		}
	}, [requestedTabParam]);
	const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
	const [editName, setEditName] = useState("");
	const [editDescription, setEditDescription] = useState("");
	const [editInstructions, setEditInstructions] = useState("");
	const [isSavingEdit, setIsSavingEdit] = useState(false);
	const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

	const skills = (onboardingState?.skills ?? []) as UserStyleSkillRecord[];
	const isJobRunning =
		latestJob?.status === "queued" || latestJob?.status === "running";

	const openEditorForSkill = (skill: UserStyleSkillRecord) => {
		setEditingSkillId(skill.skillId);
		setEditName(skill.name);
		setEditDescription(skill.description);
		setEditInstructions(skill.instructions);
	};

	const handleSaveSkillEdit = async () => {
		if (!editingSkillId) return;
		setIsSavingEdit(true);
		try {
			await updateMySkill({
				skillId: editingSkillId,
				name: editName,
				description: editDescription,
				instructions: editInstructions,
			});
			toast.success("Updated your personal editing skill.");
			setEditingSkillId(null);
		} catch (err) {
			toast.error(
				toHumanOnboardingError(err, "Failed to update your personal skill."),
			);
		} finally {
			setIsSavingEdit(false);
		}
	};

	const handleRetryStyleJob = async (jobId: string) => {
		if (retryingJobId) return;
		setRetryingJobId(jobId);
		try {
			const { attemptCount } = await triggerRetryForStyleJob({
				jobId,
				retryJobMutation: retryStyleLearningJob,
				markFailedMutation: updateStyleLearningJob,
			});
			toast.success(
				`Retrying background style learning (attempt #${attemptCount})...`,
			);
		} catch (err) {
			toast.error(
				toHumanOnboardingError(
					err,
					"Could not retry background learning right now. Please try again.",
				),
			);
		} finally {
			setRetryingJobId(null);
		}
	};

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
							<span>Projects</span>
						</Link>
						<div className="bg-border/70 h-4 w-px" />
						<Link href="/" className="flex items-center gap-2">
							<SimpleCutWordmark />
						</Link>
					</div>

					<div className="flex items-center gap-2.5">
						<ThemeToggle />
						<UserAccountMenu />
					</div>
				</div>
			</header>

			<main className="mx-auto max-w-5xl px-4 py-8 sm:px-8">
				<div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
					<div>
						<div className="text-muted-foreground mb-1 flex items-center gap-1.5 text-xs font-medium">
							<Settings className="size-3.5 text-primary" />
							<span>Settings</span>
						</div>
						<h1 className="text-2xl font-semibold tracking-tight">
							Personalize Your AI & Workspace
						</h1>
					</div>

					<Button asChild size="sm" className="gap-1.5 self-start sm:self-auto">
						<Link href="/onboarding">
							<Sparkles className="size-3.5" />
							<span>Teach New Style (3–10 Clips)</span>
						</Link>
					</Button>
				</div>

				<Tabs
					value={activeTab}
					onValueChange={(value) =>
						setActiveTab(value === "account" ? "account" : "personality")
					}
					variant="underline"
				>
					<TabsList className="mb-6">
						<TabsTrigger value="personality" className="gap-2 px-4 py-2.5">
							<Sparkles className="size-3.5 text-primary" />
							<span>Personality</span>
							{isJobRunning && latestJob && (
								<Badge className="ml-1 h-4 px-1.5 text-[10px] tabular-nums">
									{latestJob.progress}%
								</Badge>
							)}
						</TabsTrigger>
						<TabsTrigger value="account" className="gap-2 px-4 py-2.5">
							<UserIcon className="size-3.5" />
							<span>Account & Workspace</span>
						</TabsTrigger>
					</TabsList>

					<TabsContent value="personality" className="space-y-6">
						{/* Background Job Live Monitor */}
						{latestJob && (
							<section
								data-testid="settings-background-style-job"
								className={cn(
									"rounded-2xl border p-5 sm:p-6 transition-colors",
									isJobRunning && "border-primary/40 bg-primary/5",
									latestJob.status === "failed" &&
										"border-destructive/40 bg-destructive/5",
									latestJob.status === "completed" &&
										"border-border/70 bg-card/60",
								)}
							>
								<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
									<div className="flex items-start gap-3">
										<div
											className={cn(
												"flex size-10 shrink-0 items-center justify-center rounded-xl",
												isJobRunning && "bg-primary/15 text-primary",
												latestJob.status === "completed" &&
													"bg-emerald-500/15 text-emerald-500",
												latestJob.status === "failed" &&
													"bg-destructive/15 text-destructive",
											)}
										>
											{isJobRunning ? (
												<Loader2 className="size-5 animate-spin" />
											) : latestJob.status === "completed" ? (
												<CheckCircle2 className="size-5" />
											) : (
												<AlertCircle className="size-5" />
											)}
										</div>
										<div>
											<div className="flex flex-wrap items-center gap-2">
												<h2 className="text-sm font-semibold">
													{isJobRunning
														? "Background Style Learning Job Running"
														: latestJob.status === "completed"
															? `Completed: ${latestJob.resultSkillName || "Personal Skill Ready"}`
															: "Background Style Learning Failed"}
												</h2>
												<Badge variant="outline" className="text-[10px] capitalize">
													{latestJob.stage}
												</Badge>
												{(latestJob.attemptCount ?? 1) > 1 && (
													<Badge variant="outline" className="text-[10px]">
														Attempt #{latestJob.attemptCount}
													</Badge>
												)}
												<span className="text-muted-foreground text-[11px]">
													{formatRelativeTime(latestJob.updatedAt)}
												</span>
											</div>
											<p className="text-muted-foreground mt-1 text-xs">
												{toHumanOnboardingError(
													latestJob.error || latestJob.message,
													"Working on your personal style skill.",
												)}
											</p>
										</div>
									</div>

									<div className="text-right">
										<span className="text-sm font-semibold tabular-nums">
											{latestJob.progress}%
										</span>
										<p className="text-muted-foreground text-[11px]">
											{latestJob.videoCount} reference clips
										</p>
									</div>
								</div>

								<Progress value={latestJob.progress} className="mt-4 h-2" />

								{latestJob.videoNames.length > 0 && (
									<div className="mt-3 flex flex-wrap gap-1.5">
										{latestJob.videoNames.map((name, idx) => (
											<Badge
												key={`${name}-${idx}`}
												variant="outline"
												className="gap-1 text-[10px]"
											>
												<Film className="size-2.5" />
												{name}
											</Badge>
										))}
									</div>
								)}

								{latestJob.status === "failed" && (
									<div className="mt-4 flex flex-wrap items-center justify-end gap-2">
										{(latestJob.sourceVideos?.length ?? 0) >= 3 ? (
											<>
												<Button
													size="sm"
													variant="outline"
													asChild
													className="gap-1.5"
												>
													<Link href="/onboarding">
														<span>Upload New Clips</span>
														<ArrowRight className="size-3.5" />
													</Link>
												</Button>
												<Button
													size="sm"
													disabled={retryingJobId === latestJob.jobId}
													onClick={() => handleRetryStyleJob(latestJob.jobId)}
													className="gap-1.5"
												>
													{retryingJobId === latestJob.jobId ? (
														<Loader2 className="size-3.5 animate-spin" />
													) : (
														<RotateCcw className="size-3.5" />
													)}
													<span>
														{retryingJobId === latestJob.jobId
															? "Retrying..."
															: "Retry Style Learning"}
													</span>
												</Button>
											</>
										) : (
											<Button asChild size="sm" variant="outline" className="gap-1.5">
												<Link href="/onboarding">
													<span>Upload Clips & Retry</span>
													<ArrowRight className="size-3.5" />
												</Link>
											</Button>
										)}
									</div>
								)}
							</section>
						)}

						{/* Saved User-Only Skills */}
						<section className="space-y-4">
							<div className="flex items-center justify-between">
								<div>
									<h2 className="text-base font-semibold">
										Your AI Personality Skills ({skills.length})
									</h2>
									<p className="text-muted-foreground text-xs">
										Learned privately from your clips. Active skill is injected
										automatically into your chats only.
									</p>
								</div>
							</div>

							{skills.length === 0 ? (
								<div className="border-border/70 bg-card/50 rounded-2xl border p-8 text-center">
									<Sparkles className="text-primary mx-auto mb-3 size-7" />
									<h3 className="text-sm font-semibold">
										{isJobRunning
											? "Your AI personality is being trained in the background"
											: "No personal editing skill yet"}
									</h3>
									<p className="text-muted-foreground mx-auto mt-1 max-w-md text-xs leading-relaxed">
										{isJobRunning
											? "Feel free to edit projects while Gemini watches your uploaded videos and builds your custom skill above."
											: "Upload 3 to 10 clips under 100 MB each so SimpleCut learns your cuts, captions, color, and SFX style."}
									</p>
									{!isJobRunning && (
										<Button asChild size="sm" className="mt-4 gap-1.5">
											<Link href="/onboarding">
												<Sparkles className="size-3.5" />
												<span>Start Style Onboarding</span>
											</Link>
										</Button>
									)}
								</div>
							) : (
								<div className="space-y-4">
									{skills.map((skill) => {
										const isEditing = editingSkillId === skill.skillId;
										return (
											<div
												key={skill.skillId}
												className={cn(
													"border-border/70 bg-card/60 rounded-2xl border p-5 sm:p-6 transition-colors",
													skill.isActive && "border-primary/50",
												)}
											>
												<div className="flex flex-col justify-between gap-4 border-b border-border/60 pb-4 sm:flex-row sm:items-start">
													<div className="space-y-1">
														<div className="flex flex-wrap items-center gap-2">
															<h3 className="text-base font-semibold">
																{skill.name}
															</h3>
															<Badge variant="outline" className="gap-1 text-[10px]">
																<Lock className="size-2.5" />
																Only Your Chats
															</Badge>
															{skill.isActive && (
																<Badge className="text-[10px]">
																	Active in AI Chat
																</Badge>
															)}
														</div>
														<p className="text-muted-foreground text-xs leading-relaxed">
															{skill.description}
														</p>
													</div>

													<div className="flex items-center gap-3 shrink-0">
														<div className="flex items-center gap-2">
															<span className="text-muted-foreground text-xs">
																{skill.isActive ? "Active" : "Paused"}
															</span>
															<Switch
																checked={skill.isActive}
																aria-label={`Toggle ${skill.name}`}
																onCheckedChange={async (checked) => {
																	await setActiveSkill({
																		skillId: checked ? skill.skillId : null,
																	});
																	toast.success(
																		checked
																			? `"${skill.name}" is now active in your AI chats.`
																			: "Personal AI style paused.",
																	);
																}}
															/>
														</div>
														<Button
															size="sm"
															variant="outline"
															onClick={() =>
																isEditing
																	? setEditingSkillId(null)
																	: openEditorForSkill(skill)
															}
															className="h-8 gap-1.5 text-xs"
														>
															<PencilLine className="size-3.5" />
															<span>{isEditing ? "Cancel" : "Edit"}</span>
														</Button>
														<Button
															size="sm"
															variant="ghost"
															aria-label={`Delete ${skill.name}`}
															onClick={async () => {
																await deleteMySkill({ skillId: skill.skillId });
																toast.success(`Deleted "${skill.name}".`);
															}}
															className="text-muted-foreground hover:text-destructive h-8 px-2"
														>
															<Trash2 className="size-4" />
														</Button>
													</div>
												</div>

												{isEditing ? (
													<div className="mt-4 space-y-3">
														<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
															<div className="space-y-1">
																<label className="text-xs font-medium">
																	Skill Name
																</label>
																<Input
																	value={editName}
																	maxLength={80}
																	onChange={(e) => setEditName(e.target.value)}
																/>
															</div>
															<div className="space-y-1">
																<label className="text-xs font-medium">
																	Summary
																</label>
																<Input
																	value={editDescription}
																	maxLength={500}
																	onChange={(e) =>
																		setEditDescription(e.target.value)
																	}
																/>
															</div>
														</div>
														<div className="space-y-1">
															<label className="text-xs font-medium">
																SKILL.md Instructions
															</label>
															<Textarea
																rows={10}
																value={editInstructions}
																maxLength={12000}
																onChange={(e) =>
																	setEditInstructions(e.target.value)
																}
																className="font-mono text-xs leading-relaxed"
															/>
														</div>
														<div className="flex justify-end gap-2">
															<Button
																variant="outline"
																size="sm"
																onClick={() => setEditingSkillId(null)}
															>
																Cancel
															</Button>
															<Button
																size="sm"
																disabled={isSavingEdit}
																onClick={handleSaveSkillEdit}
															>
																{isSavingEdit ? "Saving..." : "Save Changes"}
															</Button>
														</div>
													</div>
												) : (
													<div className="mt-4 space-y-4">
														<StyleProfileSummary
															styleProfile={skill.styleProfile}
														/>
														{skill.sourceVideos.length > 0 && (
															<div className="border-border/60 border-t pt-3.5">
																<p className="mb-2 text-xs font-semibold">
																	Trained From {skill.sourceVideos.length}{" "}
																	Reference Clips
																</p>
																<div className="flex flex-wrap gap-1.5">
																	{skill.sourceVideos.map((v, idx) => (
																		<Badge
																			key={`${v.storageKey}-${idx}`}
																			variant="outline"
																			className="gap-1.5 text-[10px]"
																		>
																			<Film className="size-2.5" />
																			<span>{v.fileName}</span>
																			<span className="text-muted-foreground">
																				{formatBytes(v.sizeBytes)}
																				{v.durationSeconds
																					? ` · ${formatDurationCompact(v.durationSeconds)}`
																					: ""}
																			</span>
																		</Badge>
																	))}
																</div>
															</div>
														)}
													</div>
												)}
											</div>
										);
									})}
								</div>
							)}
						</section>

						{/* Job History */}
						{jobHistory && jobHistory.length > 1 && (
							<section className="border-border/70 bg-card/40 rounded-2xl border p-5">
								<div className="mb-3 flex items-center gap-2 text-xs font-semibold">
									<Clock className="size-3.5 text-muted-foreground" />
									<span>Recent Style Learning Jobs</span>
								</div>
								<div className="space-y-2">
									{jobHistory.map((job) => (
										<div
											key={job.jobId}
											className="border-border/50 bg-background/50 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
										>
											<div className="min-w-0">
												<span className="font-medium">
													{job.resultSkillName || `${job.videoCount} reference clips`}
												</span>
												<p className="text-muted-foreground truncate text-[11px]">
													{toHumanOnboardingError(
														job.error || job.message,
														"Background style learning update.",
													)}
												</p>
											</div>
											<div className="flex items-center gap-2">
												{job.status === "failed" &&
													(job.sourceVideos?.length ?? 0) >= 3 && (
														<Button
															size="sm"
															variant="outline"
															disabled={retryingJobId === job.jobId}
															onClick={() => handleRetryStyleJob(job.jobId)}
															className="h-6 gap-1 px-2 text-[10px]"
														>
															<RotateCcw className="size-2.5" />
															<span>
																{retryingJobId === job.jobId
																	? "Retrying..."
																	: "Retry"}
															</span>
														</Button>
													)}
												<Badge variant="outline" className="text-[10px] capitalize">
													{job.status} · {job.progress}%
												</Badge>
												<span className="text-muted-foreground text-[11px]">
													{formatRelativeTime(job.createdAt)}
												</span>
											</div>
										</div>
									))}
								</div>
							</section>
						)}
					</TabsContent>

					<TabsContent value="account" className="space-y-5">
						<div className="border-border/70 bg-card/60 rounded-2xl border p-5 sm:p-6 space-y-4">
							<h2 className="text-base font-semibold">Account & Storage Scope</h2>
							<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
								<div className="border-border/60 bg-background/60 rounded-xl border p-3.5">
									<p className="text-muted-foreground text-[11px]">Email</p>
									<p className="mt-1 font-medium">{user?.email || "—"}</p>
								</div>
								<div className="border-border/60 bg-background/60 rounded-xl border p-3.5">
									<p className="text-muted-foreground text-[11px]">
										Private Cloud Scope
									</p>
									<p className="mt-1 font-mono text-[11px]">users/{user?.id}</p>
								</div>
							</div>

							<div className="border-border/60 border-t pt-4">
								<p className="mb-2 text-xs font-semibold">
									Default Editing Mode
								</p>
								<div
									role="tablist"
									aria-label="Default editing mode"
									className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/60 p-1"
								>
									<button
										type="button"
										role="tab"
										aria-selected={workspaceMode === "chat"}
										onClick={() => {
											setWorkspaceMode("chat");
											toast.success("Default mode set to Agent Mode.");
										}}
										className={cn(
											"inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
											workspaceMode === "chat"
												? "bg-primary text-black"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<Sparkles className="size-3.5" />
										Agent Mode
									</button>
									<button
										type="button"
										role="tab"
										aria-selected={workspaceMode === "studio"}
										onClick={() => {
											setWorkspaceMode("studio");
											toast.success("Default mode set to Studio Mode.");
										}}
										className={cn(
											"inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
											workspaceMode === "studio"
												? "bg-primary text-black"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<LayoutPanelTop className="size-3.5" />
										Studio Mode
									</button>
								</div>
							</div>
						</div>
					</TabsContent>
				</Tabs>
			</main>
		</div>
	);
}
