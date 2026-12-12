/**
 * Environment-aware URL and internal auth helpers for `simplecut`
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

	return (raw || "http://localhost:3001").replace(/\/+$/, "");
}

export function getBavkInternalSecret(): string | undefined {
	const env = getSimpleCutEnvironment();
	if (env === "production") {
		return pickEnvValue([
			"BAVK_INTERNAL_SECRET_PROD",
			"BAVK_INTERNAL_SECRET_MAIN",
			"BAVK_INTERNAL_SECRET",
		]);
	}
	return pickEnvValue(["BAVK_INTERNAL_SECRET_LOCAL", "BAVK_INTERNAL_SECRET"]);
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

/**
 * Resolves media/download URLs returned by `bavk` safely on the client in both
 * local and production builds without hardcoding `http://localhost:3001`.
 * Relative `/api/...` paths stay on `simplecut`'s origin and flow through the
 * authenticated Next.js proxy routes (`/api/stream/[...path]`, `/api/download/[...path]`, etc.).
 */
export function toClientBackendUrl(rawUrl?: unknown): string | undefined {
	if (typeof rawUrl !== "string") return undefined;
	const trimmed = rawUrl.trim();
	if (!trimmed) return undefined;
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
	if (normalized.startsWith("/api/")) return normalized;
	const publicBackend = process.env.NEXT_PUBLIC_BAVK_URL?.trim();
	if (publicBackend) {
		return `${publicBackend.replace(/\/+$/, "")}${normalized}`;
	}
	return normalized;
}
