import { bavkApiUrl, isPublicBavkPath } from "./env-config";

type TokenSource = () => Promise<string | null>;
let tokenSource: TokenSource | null = null;

// Use the same refresh-aware WorkOS token source as the Convex client.
// Never store a token in a URL, local storage, or a project snapshot.
export function setBavkTokenSource(source: TokenSource | null) {
	tokenSource = source;
}

export async function bavkRequest(path: string, init: RequestInit = {}) {
	const target = bavkApiUrl(path);
	if (!target) throw new Error("Invalid backend API URL.");
	const headers = new Headers(init.headers);
	for (const name of ["authorization", "x-bavk-internal-secret", "x-workos-user-id", "x-workos-user-email"]) {
		headers.delete(name);
	}
	if (!isPublicBavkPath(target.pathname)) {
		const token = await tokenSource?.();
		if (token) headers.set("Authorization", "Bearer " + token);
	}
	return { url: target.href, headers };
}

export async function bavkFetch(path: string, init: RequestInit = {}) {
	const { url, headers } = await bavkRequest(path, init);
	// Keep the original response body intact for SSE and byte-range reads.
	return fetch(url, { ...init, headers, credentials: "omit", redirect: "error" });
}

// Persisted projects can contain legacy /api paths as well as public CDN,
// signed storage and blob URLs. Only send WorkOS tokens to our own API.
export function fetchMedia(url: string, init?: RequestInit) {
	return bavkApiUrl(url) ? bavkFetch(url, init) : fetch(url, init);
}

export async function resolveMediaSource(url: string, signal?: AbortSignal) {
	const target = bavkApiUrl(url);
	if (!target || isPublicBavkPath(target.pathname)) {
		return { src: target?.href ?? url, release: () => {} };
	}
	// Native media elements cannot attach an Authorization header.
	const response = await bavkFetch(url, { signal });
	if (!response.ok) throw new Error("Could not load the media file.");
	const src = URL.createObjectURL(await response.blob());
	return { src, release: () => URL.revokeObjectURL(src) };
}
