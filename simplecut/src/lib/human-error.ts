const TECHNICAL_LEAK_RE =
	/googleapis\.com|generativelanguage|vertexai|aiplatform|bunnycdn|convex\.site|localhost:\d+|127\.0\.0\.1|projects\/\d+|PERMISSION_DENIED|API_KEY_SERVICE_BLOCKED|RESOURCE_EXHAUSTED|Backend unreachable at|at\s+\S+\s+\(|^\s*\{.*"error"|status\s+\d{3}|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN/i;

function extractRawErrorText(error: unknown): string {
	if (typeof error === "string") return error.trim();
	if (error instanceof Error) return error.message.trim();
	if (error && typeof error === "object") {
		const record = error as Record<string, unknown>;
		if (typeof record.message === "string") return record.message.trim();
		if (typeof record.error === "string") return record.error.trim();
		if (
			record.error &&
			typeof record.error === "object" &&
			typeof (record.error as Record<string, unknown>).message === "string"
		) {
			return String((record.error as Record<string, unknown>).message).trim();
		}
	}
	return "";
}

/**
 * Converts internal cloud, proxy, storage, or HTTP errors into calm human-facing messages
 * without exposing raw GCP/Vertex/Gemini/Bunny hostnames, project IDs, or stack traces.
 */
export function sanitizeUserFacingError({
	error,
	fallback = "Something went wrong. Please try again in a moment.",
}: {
	error: unknown;
	fallback?: string;
}): string {
	const raw = extractRawErrorText(error);
	if (!raw) return fallback;

	const normalized = raw.replace(/\s+/g, " ").trim();

	if (/upload session (not found|expired)/i.test(normalized)) {
		return "This upload session timed out. Please retry this clip.";
	}
	if (/authentication required|sign in|unauthorized|\b401\b/i.test(normalized)) {
		return "Your session expired. Please sign in again and retry.";
	}
	if (
		/permission_denied|permission denied|api_key_service_blocked|service has not been used|not authorized|invalid_grant|service.?account|credentials|projects\/\d+|billing|forbidden.*vertex|forbidden.*gemini|not configured on the backend|style analysis is not configured/i.test(
			normalized,
		)
	) {
		return "Our AI video service is temporarily unavailable right now. Please retry in a moment.";
	}
	if (
		/\b429\b|resource_exhausted|quota|rate limit|too many requests|exhausted/i.test(
			normalized,
		)
	) {
		return "Our AI editor is handling high demand right now. Please wait a few seconds and retry.";
	}
	if (
		/backend unreachable|\b502\b|\b503\b|\b504\b|bad gateway|gateway timeout|service unavailable|overloaded/i.test(
			normalized,
		)
	) {
		return "Our video processing service is momentarily busy. Please try again shortly.";
	}
	if (
		/timeout|timed out|etimedout|econnreset|econnrefused|enotfound|eai_again|fetch failed|failed to fetch|networkerror|network error|load failed|socket hang up|broken pipe/i.test(
			normalized,
		)
	) {
		return "A temporary connection hiccup interrupted the request. Please retry.";
	}
	if (/bunny|putobject|getobject|presign|bucket|storage service/i.test(normalized)) {
		return "We couldn’t sync your clip with cloud storage right now. Please retry.";
	}
	if (
		/\b500\b|internal server error|unexpected token|returned an empty response|failed to parse/i.test(
			normalized,
		)
	) {
		return fallback;
	}

	if (TECHNICAL_LEAK_RE.test(normalized)) {
		return fallback;
	}

	if (normalized.length > 220) {
		return fallback;
	}

	return normalized;
}
