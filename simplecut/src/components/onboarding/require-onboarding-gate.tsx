"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { useConvexAuth, useQuery } from "convex/react";
import { ArrowRight, Lock, RefreshCw, Sparkles } from "lucide-react";
import { api } from "@convex/_generated/api";
import { SimpleCutWordmark } from "@/components/simple-cut-logo";
import { Button } from "@/components/editor-ui/button";
import { hasSatisfiedOnboardingGate } from "@/lib/style-onboarding";

export function RequireOnboardingGate({
	children,
}: {
	children: ReactNode;
}) {
	const router = useRouter();
	const { user, loading: isWorkOSLoading } = useAuth();
	const {
		isLoading: isConvexAuthLoading,
		isAuthenticated: isConvexAuthenticated,
	} = useConvexAuth();
	const workosClientConfigured = Boolean(
		process.env.NEXT_PUBLIC_WORKOS_CLIENT_ID?.trim(),
	);

	const onboardingState = useQuery(
		api.userSkills.getOnboardingState,
		isConvexAuthenticated ? {} : "skip",
	);

	const onboardingAllowed = hasSatisfiedOnboardingGate(onboardingState);
	const needsRedirectToOnboarding =
		workosClientConfigured &&
		Boolean(user) &&
		isConvexAuthenticated &&
		onboardingState != null &&
		!onboardingAllowed;

	useEffect(() => {
		if (needsRedirectToOnboarding) {
			router.replace("/onboarding");
		}
	}, [needsRedirectToOnboarding, router]);

	if (!workosClientConfigured) {
		return <>{children}</>;
	}

	if (
		isWorkOSLoading ||
		isConvexAuthLoading ||
		(isConvexAuthenticated && onboardingState === undefined)
	) {
		return (
			<div className="bg-background flex min-h-screen flex-col items-center justify-center gap-3 px-4">
				<SimpleCutWordmark />
				<div className="text-muted-foreground flex items-center gap-2 text-sm">
					<Sparkles className="text-primary size-4 animate-pulse" />
					<span>Checking your editing style onboarding...</span>
				</div>
			</div>
		);
	}

	if (user && (!isConvexAuthenticated || onboardingState === null)) {
		return (
			<div className="bg-background text-foreground flex min-h-screen flex-col items-center justify-center px-4 py-12">
				<div className="border-border bg-card w-full max-w-md rounded-2xl border p-8 text-center shadow-sm">
					<div className="mx-auto mb-5 flex justify-center">
						<SimpleCutWordmark />
					</div>
					<div className="bg-muted mx-auto mb-4 flex size-11 items-center justify-center rounded-full">
						<Lock className="text-muted-foreground size-5" />
					</div>
					<h1 className="font-heading text-lg font-semibold tracking-tight">
						Syncing your workspace session
					</h1>
					<p className="text-muted-foreground mt-2 text-sm leading-relaxed">
						Confirming your WorkOS token with Convex before verifying your style
						onboarding status.
					</p>
					<div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
						<Button
							variant="outline"
							onClick={() => window.location.reload()}
							className="gap-1.5"
						>
							<RefreshCw className="size-3.5" />
							Retry Sync
						</Button>
						<Button asChild className="gap-1.5">
							<Link href="/onboarding">
								<span>Open Onboarding</span>
								<ArrowRight className="size-3.5" />
							</Link>
						</Button>
					</div>
				</div>
			</div>
		);
	}

	if (needsRedirectToOnboarding) {
		return (
			<div className="bg-background flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
				<SimpleCutWordmark />
				<div className="border-border/70 bg-card/60 flex max-w-md flex-col items-center gap-3 rounded-2xl border p-6">
					<Sparkles className="text-primary size-6 animate-pulse" />
					<h2 className="text-base font-semibold">
						Complete style onboarding first
					</h2>
					<p className="text-muted-foreground text-xs leading-relaxed">
						Upload 3–10 reference clips so SimpleCut learns your editing style
						(or choose Skip inside onboarding) before entering your workspace.
					</p>
					<Button asChild size="sm" className="gap-1.5">
						<Link href="/onboarding">
							<span>Go to Onboarding</span>
							<ArrowRight className="size-3.5" />
						</Link>
					</Button>
				</div>
			</div>
		);
	}

	return <>{children}</>;
}
