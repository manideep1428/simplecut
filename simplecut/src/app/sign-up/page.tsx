import { Suspense } from "react";
import { AuthSplitScreen } from "@/components/auth/auth-split-screen";
import { isWorkOSServerConfigured } from "@/lib/workos-env";

export default function SignUpPage() {
	return (
		<Suspense fallback={<div className="min-h-screen bg-white" />}>
			<AuthSplitScreen
				initialMode="sign-up"
				workosConfigured={isWorkOSServerConfigured()}
			/>
		</Suspense>
	);
}
