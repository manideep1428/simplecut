"use client";

import Link from "next/link";
import {
	ArrowRight,
	Cloud,
	FolderKanban,
	Lock,
	ShieldCheck,
	Sparkles,
	User as UserIcon,
} from "lucide-react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { SimpleCutWordmark } from "@/components/simple-cut-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserAccountMenu } from "@/components/auth/user-account-menu";
import { useEditor } from "@/editor/use-editor";
import {
	AgentCardsGrid,
	CanvasPickVisual,
	HeroEditorShowcase,
	MultiShotTimelineVisual,
	NaturalPromptVisual,
} from "./home-visuals";

export function HomeLanding() {
	const { user, loading } = useAuth();
	const isAuthenticated = Boolean(user);

	return (
		<div className="bg-background text-foreground relative min-h-screen overflow-x-clip">
			{/* Subtle editorial vertical column lines */}
			<div
				aria-hidden="true"
				className="pointer-events-none fixed inset-0 bg-[linear-gradient(to_right,rgba(128,128,128,0.06)_1px,transparent_1px)] bg-[size:96px_100%]"
			/>

			<HomeNavbar isAuthenticated={isAuthenticated} loading={loading} />

			<main className="relative z-10">
				{/* 1. HERO SECTION — reveals user/workspace details strictly on auth */}
				<section className="mx-auto max-w-6xl px-4 pt-12 pb-16 sm:px-6 sm:pt-18 sm:pb-24">
					{isAuthenticated && user ? (
						<AuthenticatedHomeOverview user={user} />
					) : (
						<UnauthenticatedHomeHero loading={loading} />
					)}

					<HeroEditorShowcase />
				</section>

				{/* 2. CAPABILITY STRIP + CLOUD SECURITY BANNER */}
				<section className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
					<div className="border-border/60 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 border-y py-5 font-mono text-xs text-muted-foreground">
						<span>Agent Mode + Studio Mode</span>
						<span>WorkOS AuthKit</span>
						<span>Convex Cloud Sync</span>
						<span>Per-User Bunny Storage</span>
						<span>WebGPU &amp; WASM</span>
					</div>

					<div className="mt-10 overflow-hidden rounded-2xl border border-[#9ae600]/25 bg-gradient-to-r from-[#13190b] via-[#111216] to-[#0f1014] p-6 text-zinc-100 shadow-lg sm:p-8">
						<div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
							<div className="max-w-2xl">
								<span className="inline-flex items-center gap-1.5 rounded-full bg-[#9ae600]/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-[#b8f338] uppercase">
									<Lock className="size-3" />
									Authenticated Workspace Isolation
								</span>
								<h2 className="font-heading mt-3 text-xl font-semibold tracking-tight sm:text-2xl">
									{isAuthenticated
										? "Your account, projects, and Bunny Storage are isolated to you"
										: "Sign in to access your Dashboard, projects, and cloud storage"}
								</h2>
								<p className="mt-1.5 text-sm text-zinc-400">
									{isAuthenticated
										? "Open your Dashboard to browse projects, create new edits, and choose Agent Mode or Studio Mode before entering the editor."
										: "Browsing and creating projects unlocks once WorkOS authentication is complete so every timeline and media asset stays private to your account."}
								</p>
							</div>
							<div className="shrink-0">
								<Link
									href={isAuthenticated ? "/projects" : "/sign-in"}
									className="inline-flex h-10 items-center gap-2 rounded-full bg-[#9ae600] px-5 text-sm font-semibold text-black hover:bg-[#a9f01a]"
								>
									<span>
										{isAuthenticated ? "Go to Dashboard" : "Sign in to continue"}
									</span>
									<ArrowRight className="size-4" />
								</Link>
							</div>
						</div>
					</div>
				</section>

				{/* 3. ALTERNATING FEATURE ROWS */}
				<section
					id="features"
					className="mx-auto max-w-6xl space-y-20 px-4 py-16 sm:px-6 sm:py-24"
				>
					<div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
						<div className="lg:col-span-5">
							<span className="text-primary-strong font-mono text-xs font-semibold tracking-wider uppercase">
								Canvas Target Picking
							</span>
							<h2 className="font-heading mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
								Never repeat yourself
							</h2>
							<p className="text-muted-foreground mt-4 text-base leading-relaxed">
								Click directly on any video clip, image, text layer, or graphic
								on the preview canvas. Simple Cut captures the exact bounds and
								timeline segment so your prompt targets the right object every
								time.
							</p>
							<div className="mt-5 flex flex-wrap gap-2 text-xs text-muted-foreground">
								<span className="border-border rounded-full border px-3 py-1">
									Point &amp; box selection
								</span>
								<span className="border-border rounded-full border px-3 py-1">
									Full command undo
								</span>
							</div>
						</div>
						<div className="lg:col-span-7">
							<CanvasPickVisual />
						</div>
					</div>

					<div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
						<div className="order-2 lg:order-1 lg:col-span-7">
							<MultiShotTimelineVisual />
						</div>
						<div className="order-1 lg:order-2 lg:col-span-5">
							<span className="text-primary-strong font-mono text-xs font-semibold tracking-wider uppercase">
								Dual Workspace Modes
							</span>
							<h2 className="font-heading mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
								Start in Agent Mode or Studio Mode
							</h2>
							<p className="text-muted-foreground mt-4 text-base leading-relaxed">
								Pick your workflow up front on the Dashboard: launch into
								full-screen Agent Chat to direct edits in plain language, or jump
								straight into the multi-track timeline Studio.
							</p>
							<div className="mt-5 flex flex-wrap gap-2 text-xs text-muted-foreground">
								<span className="border-border rounded-full border px-3 py-1">
									Agent Mode
								</span>
								<span className="border-border rounded-full border px-3 py-1">
									Studio Mode
								</span>
							</div>
						</div>
					</div>

					<div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
						<div className="lg:col-span-5">
							<span className="text-primary-strong font-mono text-xs font-semibold tracking-wider uppercase">
								Smart Intent Routing
							</span>
							<h2 className="font-heading mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
								No prompt engineering required
							</h2>
							<p className="text-muted-foreground mt-4 text-base leading-relaxed">
								Write in plain language or select a mode. Simple Cut routes
								between Video Q&amp;A, Video Editing, Image Editing, Auto
								Caption, AI Music, and audio stripping automatically.
							</p>
						</div>
						<div className="lg:col-span-7">
							<NaturalPromptVisual />
						</div>
					</div>
				</section>

				{/* 4. AGENTS GRID */}
				<section
					id="agents"
					className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24"
				>
					<div className="mx-auto max-w-2xl text-center">
						<h2 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
							Your built-in creative agents
						</h2>
						<p className="text-muted-foreground mt-2 text-base">
							Specialized Gemini models integrated into Simple Cut.
						</p>
					</div>

					<div className="mt-10">
						<AgentCardsGrid />
					</div>

					<div className="mt-10 flex justify-center">
						<Link
							href={isAuthenticated ? "/projects" : "/sign-in"}
							className="bg-primary inline-flex h-11 items-center gap-2 rounded-full px-6 text-sm font-semibold text-black transition hover:opacity-90"
						>
							<span>
								{isAuthenticated ? "Open Dashboard" : "Sign in to get started"}
							</span>
							<ArrowRight className="size-4" />
						</Link>
					</div>
				</section>
			</main>

			<footer className="border-border/60 relative z-10 border-t bg-card/30">
				<div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
					<div className="grid grid-cols-2 gap-8 md:grid-cols-4">
						<div className="col-span-2">
							<SimpleCutWordmark />
							<p className="text-muted-foreground mt-3 max-w-xs text-sm leading-relaxed">
								Authenticated multi-track and agentic video studio synced via
								WorkOS AuthKit, Convex, and Bunny Storage.
							</p>
						</div>
						<div>
							<h4 className="font-heading text-xs font-semibold tracking-wider uppercase">
								Product
							</h4>
							<ul className="text-muted-foreground mt-3 space-y-2 text-sm">
								<li>
									<Link href="#features" className="hover:text-foreground">
										Features
									</Link>
								</li>
								<li>
									<Link href="#agents" className="hover:text-foreground">
										Agents
									</Link>
								</li>
							</ul>
						</div>
						<div>
							<h4 className="font-heading text-xs font-semibold tracking-wider uppercase">
								Account
							</h4>
							<ul className="text-muted-foreground mt-3 space-y-2 text-sm">
								{isAuthenticated ? (
									<li>
										<Link href="/projects" className="hover:text-foreground">
											Dashboard
										</Link>
									</li>
								) : (
									<>
										<li>
											<Link href="/sign-in" className="hover:text-foreground">
												Sign in
											</Link>
										</li>
										<li>
											<Link href="/sign-up" className="hover:text-foreground">
												Create account
											</Link>
										</li>
									</>
								)}
							</ul>
						</div>
					</div>

					<div className="border-border/60 text-muted-foreground mt-10 flex flex-col items-center justify-between gap-3 border-t pt-6 text-xs sm:flex-row">
						<span>Simple Cut · Browser Video Studio</span>
						<span>WorkOS AuthKit · Convex Sync · Bunny Storage</span>
					</div>
				</div>
			</footer>
		</div>
	);
}

function UnauthenticatedHomeHero({ loading }: { loading: boolean }) {
	return (
		<div className="relative mx-auto max-w-3xl text-center">
			<div className="border-border bg-card/60 text-muted-foreground mb-5 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs backdrop-blur-sm">
				<span className="size-1.5 rounded-full bg-[#9ae600]" />
				<span>Private Workspace · Sign in required</span>
			</div>

			<h1 className="font-heading text-4xl font-semibold tracking-tight text-balance sm:text-6xl lg:text-[4rem] lg:leading-[1.06]">
				The agentic video editor for serious creatives
			</h1>

			<p className="text-muted-foreground mx-auto mt-5 max-w-2xl text-base leading-relaxed sm:text-lg">
				Cut multi-track timelines in Studio Mode or direct edits with AI in Agent
				Mode. Sign in with WorkOS to unlock your personal Dashboard and cloud
				Bunny Storage workspace.
			</p>

			<div className="mt-8 flex flex-wrap items-center justify-center gap-3">
				<Link
					href="/sign-in"
					data-testid="home-signin-cta"
					className="bg-primary inline-flex h-11 items-center gap-2 rounded-full px-6 text-sm font-semibold text-black shadow-sm transition hover:opacity-90"
				>
					<span>{loading ? "Checking session..." : "Sign in to Workspace"}</span>
					<ArrowRight className="size-4" />
				</Link>
				<Link
					href="/sign-up"
					data-testid="home-signup-cta"
					className="border-border bg-card/70 hover:bg-accent inline-flex h-11 items-center gap-2 rounded-full border px-5 text-sm font-medium transition-colors"
				>
					<span>Create account</span>
				</Link>
			</div>
		</div>
	);
}

function AuthenticatedHomeOverview({
	user,
}: {
	user: {
		id: string;
		email: string;
		firstName?: string | null;
		lastName?: string | null;
	};
}) {
	const projectCount = useEditor((e) => e.project.getSavedProjects().length);
	const displayName =
		[user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
		user.email.split("@")[0];

	return (
		<div className="mx-auto max-w-4xl">
			<div className="text-center">
				<div className="border-border bg-card/60 text-muted-foreground mb-5 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs backdrop-blur-sm">
					<ShieldCheck className="size-3.5 text-[#9ae600]" />
					<span>Authenticated via WorkOS AuthKit</span>
				</div>

				<h1 className="font-heading text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
					Welcome back, {displayName}
				</h1>
				<p className="text-muted-foreground mx-auto mt-3 max-w-2xl text-base">
					Your account details, Convex workspace, and Bunny Storage prefix are
					connected. Head to your Dashboard to browse or create a new project.
				</p>
			</div>

			{/* Authenticated User & Workspace Details Card */}
			<div
				data-testid="authenticated-home-details"
				className="border-border bg-card/80 mt-8 grid grid-cols-1 gap-4 rounded-2xl border p-6 shadow-sm sm:grid-cols-3"
			>
				<div className="flex items-start gap-3">
					<div className="bg-primary/15 flex size-9 shrink-0 items-center justify-center rounded-lg">
						<UserIcon className="text-primary-strong size-4" />
					</div>
					<div className="min-w-0">
						<p className="text-muted-foreground text-[11px] font-medium uppercase">
							Signed-in account
						</p>
						<p className="truncate text-sm font-semibold">{displayName}</p>
						<p className="text-muted-foreground truncate text-xs">
							{user.email}
						</p>
					</div>
				</div>

				<div className="flex items-start gap-3">
					<div className="bg-primary/15 flex size-9 shrink-0 items-center justify-center rounded-lg">
						<FolderKanban className="text-primary-strong size-4" />
					</div>
					<div className="min-w-0">
						<p className="text-muted-foreground text-[11px] font-medium uppercase">
							Convex Projects
						</p>
						<p className="text-sm font-semibold">
							{projectCount} {projectCount === 1 ? "project" : "projects"}
						</p>
						<p className="text-muted-foreground truncate font-mono text-[11px]">
							ownerId: {user.id}
						</p>
					</div>
				</div>

				<div className="flex items-start gap-3">
					<div className="bg-primary/15 flex size-9 shrink-0 items-center justify-center rounded-lg">
						<Cloud className="text-primary-strong size-4" />
					</div>
					<div className="min-w-0">
						<p className="text-muted-foreground text-[11px] font-medium uppercase">
							Bunny Storage Scope
						</p>
						<p className="text-sm font-semibold">Isolated Media Vault</p>
						<p className="text-muted-foreground truncate font-mono text-[11px]">
							users/{user.id}
						</p>
					</div>
				</div>
			</div>

			<div className="mt-6 flex flex-wrap items-center justify-center gap-3">
				<Link
					href="/projects"
					data-testid="home-open-dashboard"
					className="bg-primary inline-flex h-11 items-center gap-2 rounded-full px-6 text-sm font-semibold text-black shadow-sm transition hover:opacity-90"
				>
					<Sparkles className="size-4" />
					<span>Open Dashboard ({projectCount})</span>
					<ArrowRight className="size-4" />
				</Link>
			</div>
		</div>
	);
}

function HomeNavbar({
	isAuthenticated,
	loading,
}: {
	isAuthenticated: boolean;
	loading: boolean;
}) {
	return (
		<header className="border-border/60 bg-background/80 sticky top-0 z-30 border-b backdrop-blur-md">
			<div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
				<Link href="/" className="shrink-0">
					<SimpleCutWordmark />
				</Link>

				<nav className="text-muted-foreground hidden items-center gap-6 text-sm md:flex">
					<Link href="#features" className="hover:text-foreground transition-colors">
						Features
					</Link>
					<Link href="#agents" className="hover:text-foreground transition-colors">
						Agents
					</Link>
					{isAuthenticated && (
						<Link
							href="/projects"
							className="hover:text-foreground inline-flex items-center gap-1.5 font-medium text-foreground transition-colors"
						>
							Dashboard
						</Link>
					)}
				</nav>

				<div className="flex items-center gap-2 sm:gap-3">
					<ThemeToggle />
					{isAuthenticated ? (
						<>
							<Link
								href="/projects"
								className="bg-primary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold text-black transition hover:opacity-90"
							>
								<span>Dashboard</span>
								<ArrowRight className="size-3.5" />
							</Link>
							<UserAccountMenu />
						</>
					) : (
						<>
							<Link
								href="/sign-in"
								className="border-border hover:bg-accent inline-flex h-9 items-center rounded-full border px-3.5 text-xs font-medium transition-colors"
							>
								{loading ? "..." : "Sign in"}
							</Link>
							<Link
								href="/sign-up"
								className="bg-primary inline-flex h-9 items-center rounded-full px-4 text-xs font-semibold text-black transition hover:opacity-90"
							>
								Get started
							</Link>
						</>
					)}
				</div>
			</div>
		</header>
	);
}
