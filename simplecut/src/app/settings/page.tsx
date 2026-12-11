import { Suspense } from "react";
import { RequireAuthGate } from "@/components/auth/require-auth-gate";
import { SettingsWorkspace } from "@/components/settings/settings-workspace";

export default function SettingsPage() {
	return (
		<RequireAuthGate
			title="Settings locked"
			description="Sign in with WorkOS to manage your AI Personality, view background style jobs, and configure your workspace."
		>
			<Suspense
				fallback={
					<div className="bg-background flex min-h-screen items-center justify-center text-sm text-muted-foreground">
						Loading settings...
					</div>
				}
			>
				<SettingsWorkspace />
			</Suspense>
		</RequireAuthGate>
	);
}
