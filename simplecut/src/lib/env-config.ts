/**
 * Environment-aware URL helpers for `simplecut`
 * connecting cleanly to `bavk` across Local dev and Production main.
 */

export type SimpleCutEnvironment = "local" | "production";

export function getSimpleCutEnvironment(): SimpleCutEnvironment {
	const explicit =
		process.env.SIMPLECUT_ENV?.trim().toLowerCase() ||
		process.env.APP_ENV?.trim().toLowerCase();
	if (explicit === "local" || explicit === "development") return "local";
	if (explicit === "production" || explicit === "main") return "production";
	return process.env.NODE_ENV === "production" ? "production" : "local";
}

function pickEnvValue(keys: string[]): string | undefined {
	for (const key of keys) {
		const val = process.env[key]?.trim();
		if (val) return val;
	}
	return undefined;
}

export function getBavkBackendUrl(): string {
	const env = getSimpleCutEnvironment();
	const raw =
		env === "production"
			? pickEnvValue([
					"HONO_BACKEND_URL_PROD",
					"HONO_BACKEND_URL_MAIN",
					"BAVK_BACKEND_URL_PROD",
					"BAVK_URL_PROD",
					"HONO_BACKEND_URL",
					"BAVK_BACKEND_URL",
					"BAVK_URL",
				])
			: pickEnvValue([
					"HONO_BACKEND_URL_LOCAL",
					"BAVK_BACKEND_URL_LOCAL",
					"BAVK_URL_LOCAL",
					"HONO_BACKEND_URL",
					"BAVK_BACKEND_URL",
					"BAVK_URL",
				]);

	return (process.env.NEXT_PUBLIC_BAVK_URL?.trim() || raw || "http://localhost:3001").replace(/\/+$/, "");
}

export function getSimpleCutAppUrl(requestUrl?: string): string {
	const env = getSimpleCutEnvironment();
	const raw =
		env === "production"
			? pickEnvValue([
					"NEXT_PUBLIC_APP_URL_PROD",
					"NEXT_PUBLIC_APP_URL_MAIN",
					"APP_URL_PROD",
					"NEXT_PUBLIC_APP_URL",
					"APP_URL",
				])
			: pickEnvValue([
					"NEXT_PUBLIC_APP_URL_LOCAL",
					"APP_URL_LOCAL",
					"NEXT_PUBLIC_APP_URL",
					"APP_URL",
				]);
	if (raw) return raw.replace(/\/+$/, "");
	if (requestUrl) {
		try {
			return new URL(requestUrl).origin;
		} catch {
			// Fall back cleanly
		}
	}
	return "http://localhost:3000";
}

export function getEnvScopedConvexUrl(): string {
	const env = getSimpleCutEnvironment();
	const raw =
		env === "production"
			? pickEnvValue([
					"NEXT_PUBLIC_CONVEX_URL_PROD",
					"CONVEX_URL_PROD",
					"NEXT_PUBLIC_CONVEX_URL",
					"CONVEX_URL",
				])
			: pickEnvValue([
					"NEXT_PUBLIC_CONVEX_URL_LOCAL",
					"CONVEX_URL_LOCAL",
					"NEXT_PUBLIC_CONVEX_URL",
					"CONVEX_URL",
				]);
	return (raw || "http://127.0.0.1:3210").replace(/\/+$/, "");
}

/** Resolve current API paths and legacy same-origin URLs. Reject arbitrary
 * origins and paths before looking up a bearer token. */
export function bavkApiUrl(raw: string): URL | null {
	const origin = new URL(process.env.NEXT_PUBLIC_BAVK_URL || "http://localhost:3001");
	const base = typeof window === "undefined" ? origin.origin : window.location.origin;
	try {
		const url = new URL(raw, base);
		if (url.origin !== origin.origin && url.origin !== base) return null;
		if (url.username || url.password || !url.pathname.startsWith("/api/") ||
			/^\/api\/auth(?:\/|$)/.test(url.pathname)) return null;
		return new URL(url.pathname + url.search, origin.origin);
	} catch {
		return null;
	}
}

export function isPublicBavkPath(path: string) {
	return path === "/api/health" || path === "/api/convex/health" ||
		path === "/api/workflow/plugins" ||
		path === "/api/effects/registry" || path.startsWith("/api/audio/openverse/");
}

export function toClientBackendUrl(rawUrl?: unknown): string | undefined {
	if (typeof rawUrl !== "string" || !rawUrl.trim()) return undefined;
	const value = rawUrl.trim();
	return bavkApiUrl(value)?.href ?? value;
}
