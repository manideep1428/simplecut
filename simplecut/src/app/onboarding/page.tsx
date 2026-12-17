import { RequireAuthGate } from "@/components/auth/require-auth-gate";
import { StyleOnboardingStudio } from "@/components/onboarding/style-onboarding-studio";

export default function OnboardingPage() {
	return (
		<RequireAuthGate
			title="Personalize your editing AI"
			description="Sign in to save a private editing style from 1–10 reference videos."
		>
			<StyleOnboardingStudio />
		</RequireAuthGate>
	);
}
