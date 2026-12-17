"use client";

import Link from "next/link";
import { useConvexAuth, useQuery } from "convex/react";
import { ArrowRight, Loader2, Lock, Settings, Sparkles } from "lucide-react";
import { api } from "@convex/_generated/api";
import { SimpleCutWordmark } from "@/components/simple-cut-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserAccountMenu } from "@/components/auth/user-account-menu";
import { RequireAuthGate } from "@/components/auth/require-auth-gate";
import { RequireOnboardingGate } from "@/components/onboarding/require-onboarding-gate";
import { NewProjectButton } from "@/project/components/new-project-dialog";
import { Button } from "@/components/editor-ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import {
	ProjectsSearchBar,
	ProjectsWorkspace,
	VIEW_MODE_OPTIONS,
} from "@/components/home/projects-workspace";
import { useProjectsStore } from "@/app/projects-store";
import { useWorkspaceStore } from "@/editor/workspace-store";
import { cn } from "@/utils/ui";

export default function ProjectsPage() {
	return (
		<RequireAuthGate
			title="Dashboard locked"
			description="Sign in with WorkOS to browse your saved projects, manage Bunny cloud media, or create a new project."
		>
			<RequireOnboardingGate>
				<AuthenticatedDashboard />
			</RequireOnboardingGate>
		</RequireAuthGate>
	);
}

function AuthenticatedDashboard() {
	const { isAuthenticated } = useConvexAuth();
	const onboardingState = useQuery(
		api.userSkills.getOnboardingState,
		isAuthenticated ? {} : "skip",
	);
	const latestJob = useQuery(
		api.userSkills.getLatestStyleJob,
		isAuthenticated ? {} : "skip",
	);
	const { viewMode, isHydrated, setViewMode } = useProjectsStore();
	const workspaceMode = useWorkspaceStore((state) => state.workspaceMode);

	return (
		<div className="bg-background min-h-screen">
			<header className="sticky top-0 z-20 px-4 sm:px-8 bg-background border-b border-border/50 flex flex-col gap-2">
				<div className="flex items-center justify-between h-16 pt-1">
					<div className="flex items-center gap-5">
						<Link href="/">
							<SimpleCutWordmark />
						</Link>

						<div className="hidden md:flex items-center rounded-md border p-1 px-1.5 h-10">
							{VIEW_MODE_OPTIONS.map(({ mode, icon, label }) => (
								<Button
									key={mode}
									variant="ghost"
									size="icon"
									className={cn(
										"rounded-sm hover:bg-background",
										isHydrated && viewMode === mode && "!bg-accent",
									)}
									onClick={() => setViewMode({ viewMode: mode })}
									aria-label={label}
									aria-pressed={isHydrated && viewMode === mode}
								>
									<HugeiconsIcon icon={icon} className="size-4" />
								</Button>
							))}
						</div>
					</div>

					<div className="flex items-center gap-2.5 md:gap-3">
						<ProjectsSearchBar className="hidden md:block w-56" />
						<NewProjectButton
							size="lg"
							defaultMode={workspaceMode}
							className="flex px-4 md:px-5 gap-1.5 text-black"
						>
							<HugeiconsIcon icon={PlusSignIcon} className="size-4 md:hidden" />
							<span className="text-sm font-medium hidden md:block">
								New project
							</span>
							<span className="text-sm font-medium block md:hidden">New</span>
						</NewProjectButton>
						<ThemeToggle />
						<Button
							variant="outline"
							size="icon"
							asChild
							aria-label="Settings and AI Personality"
							title="Settings · AI Personality"
							className="size-9 rounded-full"
						>
							<Link href="/settings?tab=personality">
								<Settings className="size-4" />
							</Link>
						</Button>
						<UserAccountMenu />
					</div>
				</div>
				<ProjectsSearchBar className="block md:hidden mb-3" />
			</header>

			<main className="mx-auto max-w-7xl px-4 sm:px-8 pt-6 pb-8">
				{/* Live Background Learning Banner OR Personal Editing Style Strip */}
				{latestJob &&
				(latestJob.status === "queued" || latestJob.status === "running") ? (
					<div className="border-primary/40 bg-primary/5 mb-4 flex flex-col justify-between gap-3 rounded-2xl border px-4 py-3 sm:flex-row sm:items-center">
						<div className="flex items-center gap-3 min-w-0">
							<div className="bg-primary/15 text-primary flex size-8 shrink-0 items-center justify-center rounded-xl">
								<Loader2 className="size-4 animate-spin" />
							</div>
							<div className="min-w-0">
								<div className="flex flex-wrap items-center gap-2">
									<span className="text-xs font-semibold">
										Background Job: Learning your style ({latestJob.progress}%)
									</span>
									<span className="text-muted-foreground text-[11px]">
										{latestJob.videoCount} clip{latestJob.videoCount === 1 ? "" : "s"} · Running in background
									</span>
								</div>
								<p className="text-muted-foreground truncate text-xs">
									{latestJob.message}
								</p>
							</div>
						</div>
						<Button variant="outline" size="sm" asChild className="shrink-0 gap-1.5 text-xs">
							<Link href="/settings?tab=personality">
								<span>View in Personality</span>
								<ArrowRight className="size-3.5" />
							</Link>
						</Button>
					</div>
				) : (
					onboardingState && (
						<div className="border-border/70 bg-card/50 mb-4 flex flex-col justify-between gap-3 rounded-2xl border px-4 py-3 sm:flex-row sm:items-center">
							<div className="flex items-center gap-3 min-w-0">
								<div className="bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-xl">
									<Sparkles className="size-4" />
								</div>
								<div className="min-w-0">
									{onboardingState.skillsCount > 0 ? (
										<>
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-xs font-semibold">
													{onboardingState.skillsCount} saved style{onboardingState.skillsCount === 1 ? "" : "s"}
												</span>
												<span className="text-muted-foreground inline-flex items-center gap-1 text-[11px]">
													<Lock className="size-3" />
													Private
												</span>
											</div>
											<p className="text-muted-foreground truncate text-xs">
												Type @ in chat to choose a style for this edit.
											</p>
										</>
									) : (
										<>
											<p className="text-xs font-semibold">
												Bring your editing style to SimpleCut AI
											</p>
											<p className="text-muted-foreground text-xs">
												Add 1–10 reference videos up to 100 MB each to learn a private editing style.
											</p>
										</>
									)}
								</div>
							</div>
							<div className="flex items-center gap-2 shrink-0">
								<Button variant="outline" size="sm" asChild className="gap-1.5 text-xs">
									<Link
										href={
											onboardingState.skillsCount > 0
												? "/settings?tab=personality"
												: "/onboarding"
										}
									>
										<span>
											{onboardingState.skillsCount > 0
												? "Settings · Personality"
												: "Set Up Style"}
										</span>
										<ArrowRight className="size-3.5" />
									</Link>
								</Button>
							</div>
						</div>
					)
				)}

				<ProjectsWorkspace />
			</main>
		</div>
	);
}
