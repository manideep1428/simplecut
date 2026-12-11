import { RequireAuthGate } from "@/components/auth/require-auth-gate";
import { StyleOnboardingStudio } from "@/components/onboarding/style-onboarding-studio";

export default function OnboardingPage() {
	return (
		<RequireAuthGate
			title="Personalize your editing AI"
			description="Sign in with WorkOS to upload 3–10 reference videos and let SimpleCut learn your private editing personality."
		>
			<StyleOnboardingStudio />
		</RequireAuthGate>
	);
}
