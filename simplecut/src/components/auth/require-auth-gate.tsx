"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "@workos-inc/authkit-nextjs/components";
import { Lock, ArrowRight } from "lucide-react";
import { SimpleCutWordmark } from "@/components/simple-cut-logo";
import { canAccessDashboard } from "@/lib/workspace-navigation";

export function RequireAuthGate({
	children,
	title = "Sign in required",
	description = "Complete WorkOS authentication to browse your dashboard, projects, and cloud media.",
}: {
	children: ReactNode;
	title?: string;
	description?: string;
}) {
	const { user, loading } = useAuth();
	const pathname = usePathname();
	const router = useRouter();
	const isAuthenticated = canAccessDashboard({ userId: user?.id });
	const workosClientConfigured = Boolean(
		process.env.NEXT_PUBLIC_WORKOS_CLIENT_ID?.trim(),
	);

	useEffect(() => {
		if (!loading && !isAuthenticated && workosClientConfigured) {
			const returnTo = pathname && pathname.startsWith("/") ? pathname : "/projects";
			router.replace(`/sign-in?returnTo=${encodeURIComponent(returnTo)}`);
		}
	}, [loading, isAuthenticated, workosClientConfigured, pathname, router]);

	if (loading) {
		return (
			<div className="bg-background flex min-h-screen flex-col items-center justify-center gap-3 px-4">
				<SimpleCutWordmark />
				<p className="text-muted-foreground text-sm">
					Verifying WorkOS session...
				</p>
			</div>
		);
	}

	if (!isAuthenticated) {
		const returnTo = pathname && pathname.startsWith("/") ? pathname : "/projects";
		const signInHref = `/sign-in?returnTo=${encodeURIComponent(returnTo)}`;
		return (
			<div className="bg-background text-foreground flex min-h-screen flex-col items-center justify-center px-4 py-12">
				<div className="border-border bg-card w-full max-w-md rounded-2xl border p-8 text-center shadow-sm">
					<div className="mx-auto mb-5 flex justify-center">
						<SimpleCutWordmark />
					</div>
					<div className="bg-muted mx-auto mb-4 flex size-11 items-center justify-center rounded-full">
						<Lock className="text-muted-foreground size-5" />
					</div>
					<h1 className="font-heading text-xl font-semibold tracking-tight">
						{title}
					</h1>
					<p className="text-muted-foreground mt-2 text-sm leading-relaxed">
						{description}
					</p>
					<div className="mt-6 flex flex-col gap-2.5">
						<Link
							href={signInHref}
							data-testid="auth-gate-signin"
							className="bg-primary inline-flex h-10 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold text-black transition hover:opacity-90"
						>
							<span>Continue to Sign In</span>
							<ArrowRight className="size-4" />
						</Link>
						<Link
							href="/"
							className="border-border hover:bg-accent inline-flex h-10 items-center justify-center rounded-full border px-5 text-sm font-medium transition-colors"
						>
							Back to Home
						</Link>
					</div>
				</div>
			</div>
		);
	}

	return <>{children}</>;
}
