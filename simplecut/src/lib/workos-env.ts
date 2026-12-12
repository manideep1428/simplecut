import { getSimpleCutEnvironment } from "@/lib/env-config";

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

export function getWorkOSRedirectUri(requestUrl?: string): string {
	const env = getSimpleCutEnvironment();
	const configured =
		env === "production"
			? process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI_PROD?.trim() ||
				process.env.WORKOS_REDIRECT_URI_PROD?.trim() ||
				process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI?.trim()
			: process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI_LOCAL?.trim() ||
				process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI?.trim();

	if (configured) {
		const isLocalhostUrl = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::|\/|$)/i.test(
			configured,
		);
		if (env === "production" && isLocalhostUrl && requestUrl) {
			try {
				return new URL("/callback", requestUrl).toString();
			} catch {
				// Keep configured fallback if requestUrl isn't parseable
			}
		}
		return configured;
	}
	if (requestUrl) {
		return new URL("/callback", requestUrl).toString();
	}
	return "http://localhost:3000/callback";
}
