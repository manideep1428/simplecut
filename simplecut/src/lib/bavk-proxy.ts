import { isWorkOSServerConfigured } from "@/lib/workos-env";
import { sanitizeUserFacingError } from "@/lib/human-error";

const HONO_BACKEND_URL = (
	process.env.HONO_BACKEND_URL || "http://localhost:3001"
).replace(/\/+$/, "");

export function getBavkBackendUrl(): string {
	return HONO_BACKEND_URL;
}

const FORWARDED_REQUEST_HEADERS = [
	"accept",
	"content-type",
	"content-length",
	"range",
	"x-chunk-index",
	"x-file-name",
	"x-upload-id",
] as const;

const FORWARDED_RESPONSE_HEADERS = [
	"accept-ranges",
	"content-length",
	"content-range",
	"content-type",
	"cache-control",
	"x-accel-buffering",
] as const;

interface ProxyOptions {
	request: Request;
	targetPath: string;
	unreachableStatus?: number;
	unreachableMessage?: string;
	includeSuccessFalse?: boolean;
	requireAuth?: boolean;
}

const PUBLIC_PROXY_PATHS = new Set([
	"/api/convex/health",
	"/api/effects/registry",
	"/api/health",
]);

/**
 * Forwards an incoming Next.js App Router request to the `bavk` Hono backend,
 * preserving streaming request/response bodies and attaching authenticated
 * WorkOS user context (`x-workos-user-id`, `x-workos-user-email`, Bearer JWT).
 */
export async function proxyToBavk({
	request,
	targetPath,
	unreachableStatus = 502,
	unreachableMessage,
	includeSuccessFalse = false,
	requireAuth,
}: ProxyOptions): Promise<Response> {
	const { search } = new URL(request.url);
	const upstreamUrl = `${HONO_BACKEND_URL}${targetPath}${search}`;

	const headers = new Headers();
	for (const headerName of FORWARDED_REQUEST_HEADERS) {
		const value = request.headers.get(headerName);
		if (value) headers.set(headerName, value);
	}

	const shouldEnforceAuth =
		requireAuth ?? !PUBLIC_PROXY_PATHS.has(targetPath);

	if (isWorkOSServerConfigured()) {
		try {
			const { withAuth } = await import("@workos-inc/authkit-nextjs");
			const auth = await withAuth();
			if (auth.user) {
				headers.set("x-workos-user-id", auth.user.id);
				if (auth.user.email) {
					headers.set("x-workos-user-email", auth.user.email);
				}
				if (auth.accessToken) {
					headers.set("authorization", `Bearer ${auth.accessToken}`);
				}
				const internalSecret = process.env.BAVK_INTERNAL_SECRET?.trim();
				if (internalSecret) {
					headers.set("x-bavk-internal-secret", internalSecret);
				}
			} else if (shouldEnforceAuth) {
				return Response.json(
					includeSuccessFalse
						? { success: false, error: "Authentication required. Please sign in." }
						: { error: "Authentication required. Please sign in." },
					{ status: 401, headers: { "Cache-Control": "no-store" } },
				);
			}
		} catch (error) {
			if (shouldEnforceAuth) {
				return Response.json(
					includeSuccessFalse
						? { success: false, error: "Unable to verify session." }
						: { error: "Unable to verify session." },
					{ status: 401, headers: { "Cache-Control": "no-store" } },
				);
			}
			console.warn("[bavk-proxy] Auth session read warning:", error);
		}
	}

	const hasBody =
		request.method !== "GET" &&
		request.method !== "HEAD" &&
		request.body !== null;

	let upstream: Response;
	try {
		upstream = await fetch(upstreamUrl, {
			method: request.method,
			headers,
			body: hasBody ? request.body : undefined,
			signal: request.signal,
			cache: "no-store",
			...(hasBody ? { duplex: "half" } : {}),
		} as RequestInit);
	} catch (error) {
		const detail =
			error instanceof Error && error.message ? error.message : String(error);
		console.error(
			`[bavk-proxy] Upstream unreachable at ${upstreamUrl}:`,
			detail,
		);
		const message =
			unreachableMessage ??
			"Our video processing service is temporarily unavailable. Please try again in a moment.";
		return Response.json(
			includeSuccessFalse ? { success: false, error: message } : { error: message },
			{ status: unreachableStatus, headers: { "Cache-Control": "no-store" } },
		);
	}

	const responseHeaders = new Headers();
	for (const headerName of FORWARDED_RESPONSE_HEADERS) {
		const value = upstream.headers.get(headerName);
		if (value) responseHeaders.set(headerName, value);
	}

	if (upstream.status === 204 || upstream.status === 304) {
		return new Response(null, {
			status: upstream.status,
			headers: responseHeaders,
		});
	}

	const contentType = upstream.headers.get("content-type") ?? "";
	if (upstream.status >= 500 && contentType.includes("application/json")) {
		const rawBody = await upstream.text().catch(() => "");
		try {
			const parsed = JSON.parse(rawBody) as Record<string, unknown>;
			if (parsed && typeof parsed.error === "string") {
				console.error(
					`[bavk-proxy] Upstream ${upstream.status} from ${upstreamUrl}:`,
					parsed.error,
				);
				const safeError = sanitizeUserFacingError({
					error: parsed.error,
					fallback:
						"Our video processing service hit a temporary error. Please retry.",
				});
				return Response.json(
					{ ...parsed, error: safeError },
					{ status: upstream.status, headers: responseHeaders },
				);
			}
		} catch {
			// Fall through with original text body
		}
		return new Response(rawBody, {
			status: upstream.status,
			headers: responseHeaders,
		});
	}

	return new Response(upstream.body, {
		status: upstream.status,
		headers: responseHeaders,
	});
}
