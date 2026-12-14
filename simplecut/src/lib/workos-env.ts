import { getSimpleCutAppUrl, getSimpleCutEnvironment } from "@/lib/env-config";

export function isWorkOSServerConfigured(): boolean {
	const clientId = process.env.WORKOS_CLIENT_ID?.trim() || "";
	const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD?.trim() || "";
	return clientId.length > 0 && cookiePassword.length >= 32;
}

export function isWorkOSClientConfigured(): boolean {
	return Boolean(process.env.NEXT_PUBLIC_WORKOS_CLIENT_ID?.trim());
}

export function getWorkOSClientId(): string {
	return (
		process.env.WORKOS_CLIENT_ID?.trim() ||
		process.env.NEXT_PUBLIC_WORKOS_CLIENT_ID?.trim() ||
		""
	);
}

export function getWorkOSCookiePassword(): string {
	return process.env.WORKOS_COOKIE_PASSWORD?.trim() || "";
}

function resolveScopedWorkOSUrl({
	prodKeys,
	localKeys,
	defaultPath,
	requestUrl,
}: {
	prodKeys: string[];
	localKeys: string[];
	defaultPath: string;
	requestUrl?: string;
}): string {
	const env = getSimpleCutEnvironment();
	const keys = env === "production" ? prodKeys : localKeys;
	let configured = "";
	for (const key of keys) {
		const val = process.env[key]?.trim();
		if (val) {
			configured = val;
			break;
		}
	}

	if (configured) {
		const isLocalhostUrl = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::|\/|$)/i.test(
			configured,
		);
		if (env === "production" && isLocalhostUrl && requestUrl) {
			try {
				return new URL(defaultPath, requestUrl).toString();
			} catch {
				// Keep configured fallback if requestUrl isn't parseable
			}
		}
		if (configured.startsWith("/")) {
			const base = requestUrl || getSimpleCutAppUrl();
			try {
				return new URL(configured, base).toString();
			} catch {
				// Return raw below if base cannot be parsed
			}
		}
		return configured;
	}

	if (requestUrl) {
		try {
			return new URL(defaultPath, requestUrl).toString();
		} catch {
			// Fall back to app URL below
		}
	}
	return new URL(defaultPath, getSimpleCutAppUrl()).toString();
}

export function getWorkOSRedirectUri(requestUrl?: string): string {
	return resolveScopedWorkOSUrl({
		prodKeys: [
			"NEXT_PUBLIC_WORKOS_REDIRECT_URI_PROD",
			"WORKOS_REDIRECT_URI_PROD",
			"NEXT_PUBLIC_WORKOS_REDIRECT_URI",
			"WORKOS_REDIRECT_URI",
		],
		localKeys: [
			"NEXT_PUBLIC_WORKOS_REDIRECT_URI_LOCAL",
			"WORKOS_REDIRECT_URI_LOCAL",
			"NEXT_PUBLIC_WORKOS_REDIRECT_URI",
			"WORKOS_REDIRECT_URI",
		],
		defaultPath: "/callback",
		requestUrl,
	});
}

export function getWorkOSSignOutRedirectUri(requestUrl?: string): string {
	return resolveScopedWorkOSUrl({
		prodKeys: [
			"NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI_PROD",
			"WORKOS_SIGNOUT_REDIRECT_URI_PROD",
			"NEXT_PUBLIC_WORKOS_SIGN_OUT_REDIRECT_URI_PROD",
			"WORKOS_SIGN_OUT_REDIRECT_URI_PROD",
			"NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI",
			"WORKOS_SIGNOUT_REDIRECT_URI",
			"NEXT_PUBLIC_WORKOS_SIGN_OUT_REDIRECT_URI",
			"WORKOS_SIGN_OUT_REDIRECT_URI",
		],
		localKeys: [
			"NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI_LOCAL",
			"WORKOS_SIGNOUT_REDIRECT_URI_LOCAL",
			"NEXT_PUBLIC_WORKOS_SIGN_OUT_REDIRECT_URI_LOCAL",
			"WORKOS_SIGN_OUT_REDIRECT_URI_LOCAL",
			"NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI",
			"WORKOS_SIGNOUT_REDIRECT_URI",
			"NEXT_PUBLIC_WORKOS_SIGN_OUT_REDIRECT_URI",
			"WORKOS_SIGN_OUT_REDIRECT_URI",
		],
		defaultPath: "/sign-in",
		requestUrl,
	});
}
