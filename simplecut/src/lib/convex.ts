import { ConvexHttpClient } from "convex/browser";
import { ConvexReactClient } from "convex/react";

/**
 * Path on the app's own origin that Next.js forwards to the Convex backend
 * (see `rewrites` in next.config.ts). Using the same origin means the browser
 * works the same whether the app is opened as localhost, a server hostname,
 * or through a tunnel, and the backend can stay bound to 127.0.0.1.
 */
export const CONVEX_PROXY_PATH = "/convex";

function getBrowserConvexAddress(): string {
	if (typeof window === "undefined") {
		throw new Error("The Convex client can only be used in the browser");
	}
	const publicUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
	if (
		publicUrl &&
		!/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(publicUrl)
	) {
		return publicUrl.replace(/\/+$/, "");
	}
	return `${window.location.origin}${CONVEX_PROXY_PATH}`;
}

let httpClient: ConvexHttpClient | null = null;
let httpTokenFetcher: (() => Promise<string | null>) | null = null;

export function setConvexHttpTokenFetcher(
	fetcher: (() => Promise<string | null>) | null,
): void {
	httpTokenFetcher = fetcher;
	if (!fetcher && typeof window !== "undefined") {
		getConvexHttpClient().clearAuth();
	}
}

/**
 * Ensures the singleton `ConvexHttpClient` carries the latest WorkOS JWT before
 * imperative reads/mutations run.
 */
export async function syncConvexHttpAuth(): Promise<ConvexHttpClient> {
	const client = getConvexHttpClient();
	if (httpTokenFetcher) {
		try {
			const token = await httpTokenFetcher();
			if (token) {
				client.setAuth(token);
			} else {
				client.clearAuth();
			}
		} catch {
			// Ignore transient refresh failures; Convex will surface auth state
		}
	}
	return client;
}

/**
 * Request/response client for one-off reads and writes (project storage).
 * Calls fail fast when the backend is down instead of waiting for a socket.
 */
export function getConvexHttpClient(): ConvexHttpClient {
	httpClient ??= new ConvexHttpClient(getBrowserConvexAddress());
	return httpClient;
}

let reactClient: ConvexReactClient | null = null;

/** Live client for `useQuery`/`useMutation`. Connects on first use. */
export function getConvexReactClient(): ConvexReactClient {
	reactClient ??= new ConvexReactClient(getBrowserConvexAddress());
	return reactClient;
}
