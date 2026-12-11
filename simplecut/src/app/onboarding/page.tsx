import { RequireAuthGate } from "@/components/auth/require-auth-gate";
import { StyleOnboardingStudio } from "@/components/onboarding/style-onboarding-studio";

export default function OnboardingPage() {
	return (
		<RequireAuthGate
			title="Personalize your editing AI"
			description="Sign in with WorkOS to upload 3–5 reference videos and build your private SimpleCut editing skill."
		>
			<StyleOnboardingStudio />
		</RequireAuthGate>
	);
}
