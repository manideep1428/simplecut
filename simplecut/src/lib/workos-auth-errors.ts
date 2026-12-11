export type AuthFeedbackTone = "info" | "success" | "warning" | "error";

export interface AuthFeedback {
	tone: AuthFeedbackTone;
	message: string;
	code?: string;
}

export function extractWorkOSError(error: unknown): {
	code?: string;
	message: string;
	pendingAuthenticationToken?: string;
	status?: number;
} {
	if (typeof error === "object" && error !== null) {
		const obj = error as Record<string, unknown>;
		const rawData =
			typeof obj.rawData === "object" && obj.rawData !== null
				? (obj.rawData as Record<string, unknown>)
				: undefined;
		const code =
			(typeof obj.code === "string" && obj.code) ||
			(typeof rawData?.code === "string" && rawData.code) ||
			undefined;
		const pendingAuthenticationToken =
			(typeof obj.pendingAuthenticationToken === "string" &&
				obj.pendingAuthenticationToken) ||
			(typeof rawData?.pending_authentication_token === "string" &&
				rawData.pending_authentication_token) ||
			undefined;
		const status =
			(typeof obj.status === "number" && obj.status) || undefined;
		const message =
			(typeof rawData?.message === "string" && rawData.message) ||
			(typeof obj.message === "string" && obj.message) ||
			"Authentication failed.";
		return { code, message, pendingAuthenticationToken, status };
	}
	return { message: String(error || "Authentication failed.") };
}

export function isInvalidCredentialsError(parsed: {
	code?: string;
	message: string;
}): boolean {
	if (parsed.code === "invalid_credentials") return true;
	const lower = parsed.message.toLowerCase();
	return (
		lower.includes("invalid credentials") ||
		lower.includes("invalid email or password")
	);
}

export function isDuplicateUserError(parsed: {
	code?: string;
	message: string;
}): boolean {
	if (
		parsed.code === "email_not_available" ||
		parsed.code === "user_already_exists"
	) {
		return true;
	}
	const lower = parsed.message.toLowerCase();
	return (
		lower.includes("already exists") ||
		lower.includes("already been taken") ||
		lower.includes("email is not available")
	);
}

export function resolveAuthFeedbackFromResponse(data: {
	ok?: boolean;
	code?: string;
	requiresVerification?: boolean;
	resent?: boolean;
	message?: string;
	error?: string;
}): AuthFeedback {
	if (data.requiresVerification || data.resent) {
		return {
			tone: "info",
			code: "email_verification_required",
			message:
				data.message ||
				data.error ||
				"Enter the 6-digit verification code sent to your email.",
		};
	}

	if (data.ok) {
		return {
			tone: "success",
			message: data.message || "Signed in successfully.",
		};
	}

	if (
		data.code === "user_not_found" ||
		data.code === "user_already_exists" ||
		data.code === "workos_not_configured"
	) {
		return {
			tone: "warning",
			code: data.code,
			message: data.error || "Please check your account details.",
		};
	}

	return {
		tone: "error",
		code: data.code,
		message: data.error || "Unable to authenticate. Please try again.",
	};
}
