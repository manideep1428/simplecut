"use client";

import Link from "next/link";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import {
	CheckCircle2,
	FolderKanban,
	Loader2,
	LogOut,
	Settings,
	Sparkles,
	Square,
	User as UserIcon,
	AlertCircle,
} from "lucide-react";
import { api } from "@convex/_generated/api";
import { toHumanOnboardingError } from "@/lib/style-onboarding";
import { getWorkOSSignOutRedirectUri } from "@/lib/workos-env";
import { stopEditJobByUser } from "@/gemini/generation";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/editor-ui/dropdown-menu";
import { Button } from "@/components/editor-ui/button";
import { Progress } from "@/components/editor-ui/progress";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/utils/ui";

export function UserAccountMenu() {
	const { user, loading, signOut } = useAuth();
	const { isAuthenticated: isConvexAuthenticated } = useConvexAuth();
	const latestJob = useQuery(
		api.userSkills.getLatestStyleJob,
		isConvexAuthenticated ? {} : "skip",
	);
	const onboardingState = useQuery(
		api.userSkills.getOnboardingState,
		isConvexAuthenticated ? {} : "skip",
	);
	const editJobs = useQuery(
		api.editJobs.listActiveOrRecent,
		isConvexAuthenticated ? {} : "skip",
	);
	const stopEditJobMutation = useMutation(api.editJobs.stopEditJob);

	if (loading) {
		return (
			<div className="h-8 w-8 rounded-full bg-muted/60 animate-pulse" />
		);
	}

	if (!user) {
		return (
			<Link
				href="/sign-in"
				className="border-border hover:bg-accent inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors"
			>
				Sign in
			</Link>
		);
	}

	const displayName =
		[user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
		user.email.split("@")[0];
	const initials =
		displayName
			.split(/\s+/)
			.slice(0, 2)
			.map((part) => part[0]?.toUpperCase() || "")
			.join("") || "U";

	const isLearning =
		latestJob?.status === "queued" || latestJob?.status === "running";
	const activeEditJob =
		(editJobs ?? []).find(
			(job) => job.status === "queued" || job.status === "running",
		) ?? null;
	const hasAnyRunningJob = isLearning || Boolean(activeEditJob);
	const isFailedJob =
		latestJob?.status === "failed" && !onboardingState?.activeSkill;
	const activeSkillName = onboardingState?.activeSkill?.name ?? null;

	return (
		<div className="flex items-center gap-1.5">
			{activeEditJob && (
				<div
					data-testid="topbar-edit-job-pill"
					className="border-border bg-muted/70 text-foreground hidden items-center gap-1.5 rounded-full border pl-2.5 pr-1 py-0.5 text-[11px] font-medium md:inline-flex"
				>
					<Link
						href={`/editor/${encodeURIComponent(activeEditJob.projectId)}`}
						title={activeEditJob.step}
						className="inline-flex items-center gap-1.5 hover:underline"
					>
						<Loader2 className="size-3 animate-spin" />
						<span>Editing {activeEditJob.progress}%</span>
					</Link>
					<button
						type="button"
						aria-label="Stop server edit job"
						title="Stop editing job (only you can stop it)"
						onClick={async () => {
							try {
								await stopEditJobByUser(activeEditJob.jobId);
								await stopEditJobMutation({ jobId: activeEditJob.jobId }).catch(() => null);
								toast.info("Stopped server editing job.");
							} catch {
								toast.error("Could not stop the edit job right now.");
							}
						}}
						className="hover:bg-destructive/20 hover:text-destructive flex size-5 items-center justify-center rounded-full transition-colors cursor-pointer"
					>
						<Square className="size-2.5 fill-current" />
					</button>
				</div>
			)}

			{isLearning && latestJob && (
				<Link
					href="/settings?tab=personality"
					data-testid="topbar-learning-pill"
					title={latestJob.message}
					className="border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors md:inline-flex"
				>
					<Loader2 className="size-3 animate-spin" />
					<span>Learning style {latestJob.progress}%</span>
				</Link>
			)}

			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						type="button"
						variant="outline"
						size="sm"
						data-testid="user-account-menu"
						className={cn(
							"h-8 gap-2 rounded-full pl-1.5 pr-3 text-xs transition-colors",
							hasAnyRunningJob && "border-primary/50",
						)}
					>
						<span className="relative flex size-5 items-center justify-center rounded-full">
							{user.profilePictureUrl ? (
								<img
									src={user.profilePictureUrl}
									alt={displayName}
									className="size-5 rounded-full object-cover"
								/>
							) : (
								<span className="bg-primary/20 text-foreground flex size-5 items-center justify-center rounded-full text-[10px] font-semibold">
									{initials}
								</span>
							)}
							{hasAnyRunningJob && (
								<span
									aria-label="Background job in progress"
									className="border-background bg-primary absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 animate-pulse"
								/>
							)}
							{!hasAnyRunningJob && isFailedJob && (
								<span
									aria-label="Style learning failed"
									className="border-background bg-destructive absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2"
								/>
							)}
						</span>
						<span className="hidden max-w-[120px] truncate sm:inline">
							{displayName}
						</span>
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-72">
					<DropdownMenuLabel className="font-normal">
						<div className="flex items-center justify-between gap-2">
							<div className="min-w-0 flex-1 space-y-0.5">
								<p className="text-xs font-medium leading-none truncate">
									{displayName}
								</p>
								<p className="text-[11px] text-muted-foreground truncate">
									{user.email}
								</p>
							</div>
							{activeSkillName && !isLearning && (
								<Badge variant="secondary" className="h-5 text-[10px] shrink-0">
									Style On
								</Badge>
							)}
						</div>
					</DropdownMenuLabel>

					{activeEditJob && (
						<>
							<DropdownMenuSeparator />
							<div className="bg-muted/35 border-border mx-1 my-1 rounded-lg border p-2.5 text-[11px]">
								<div className="flex items-center justify-between gap-2 font-medium text-foreground">
									<span className="flex items-center gap-1.5">
										<Loader2 className="size-3 animate-spin" />
										Server Edit Job
									</span>
									<span className="tabular-nums">{activeEditJob.progress}%</span>
								</div>
								<Progress value={activeEditJob.progress} className="mt-1.5 h-1.5" />
								<p className="text-muted-foreground mt-1.5 line-clamp-2">
									{activeEditJob.step}
								</p>
								<div className="mt-2 flex items-center justify-between gap-2">
									<Link
										href={`/editor/${encodeURIComponent(activeEditJob.projectId)}`}
										className="text-primary font-medium hover:underline"
									>
										Open Project
									</Link>
									<button
										type="button"
										onClick={async () => {
											try {
												await stopEditJobByUser(activeEditJob.jobId);
												await stopEditJobMutation({ jobId: activeEditJob.jobId }).catch(
													() => null,
												);
												toast.info("Stopped server editing job.");
											} catch {
												toast.error("Could not stop the edit job right now.");
											}
										}}
										className="text-destructive hover:underline font-medium cursor-pointer"
									>
										Stop Job
									</button>
								</div>
							</div>
						</>
					)}

					{isLearning && latestJob && (
						<>
							<DropdownMenuSeparator />
							<Link
								href="/settings?tab=personality"
								className="bg-primary/5 hover:bg-primary/10 mx-1 my-1 block rounded-lg border border-primary/25 p-2.5 transition-colors"
							>
								<div className="flex items-center justify-between gap-2 text-[11px] font-medium">
									<span className="text-primary flex items-center gap-1.5">
										<Loader2 className="size-3 animate-spin" />
										Learning Personality Job
									</span>
									<span className="tabular-nums">{latestJob.progress}%</span>
								</div>
								<Progress value={latestJob.progress} className="mt-1.5 h-1.5" />
								<p className="text-muted-foreground mt-1.5 line-clamp-2 text-[11px]">
									{latestJob.message}
								</p>
							</Link>
						</>
					)}

					{!isLearning && latestJob?.status === "failed" && (
						<>
							<DropdownMenuSeparator />
							<Link
								href="/settings?tab=personality"
								className="bg-destructive/5 hover:bg-destructive/10 border-destructive/25 mx-1 my-1 block rounded-lg border p-2.5 text-[11px] transition-colors"
							>
								<div className="text-destructive flex items-center gap-1.5 font-medium">
									<AlertCircle className="size-3.5 shrink-0" />
									<span>Background style job paused</span>
								</div>
								<p className="text-muted-foreground mt-1 line-clamp-2">
									{toHumanOnboardingError(
										latestJob.error || latestJob.message,
										"Open Settings → Personality to retry",
									)}
								</p>
								<p className="text-primary mt-1 font-medium">
									Tap to retry in Settings → Personality
								</p>
							</Link>
						</>
					)}

					<DropdownMenuSeparator />
					<DropdownMenuItem asChild>
						<Link
							href="/settings?tab=personality"
							className="flex items-center justify-between gap-2 cursor-pointer"
						>
							<span className="flex items-center gap-2">
								<Settings className="size-3.5 text-primary" />
								<span>Settings · Personality</span>
							</span>
							{isLearning && latestJob ? (
								<Badge className="h-4 px-1.5 text-[9px] tabular-nums">
									{latestJob.progress}%
								</Badge>
							) : activeSkillName ? (
								<CheckCircle2 className="size-3.5 text-emerald-500" />
							) : null}
						</Link>
					</DropdownMenuItem>
					<DropdownMenuItem asChild>
						<Link href="/projects" className="flex items-center gap-2 cursor-pointer">
							<FolderKanban className="size-3.5" />
							<span>Your projects</span>
						</Link>
					</DropdownMenuItem>
					<DropdownMenuItem asChild>
						<Link href="/onboarding" className="flex items-center gap-2 cursor-pointer">
							<Sparkles className="size-3.5 text-primary" />
							<span>Teach new style (3–10 clips)</span>
						</Link>
					</DropdownMenuItem>
					<DropdownMenuItem disabled className="flex items-center gap-2 text-xs">
						<UserIcon className="size-3.5" />
						<span className="truncate font-mono text-[10px]">
							{user.id}
						</span>
					</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuItem
						onClick={() => {
							const returnTo = getWorkOSSignOutRedirectUri(
								typeof window !== "undefined" ? window.location.origin : undefined,
							);
							void signOut({ returnTo }).catch(() => {
								window.location.assign("/api/auth/signout");
							});
						}}
						className="flex items-center gap-2 text-red-600 focus:text-red-600 cursor-pointer"
					>
						<LogOut className="size-3.5" />
						<span>Sign out</span>
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}
