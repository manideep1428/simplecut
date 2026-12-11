import { proxyToBavk } from "@/lib/bavk-proxy";

/**
 * Thin Next.js proxy for `/api/gemini/caption`.
 * All audio transcription and caption generation logic lives in `bavk` (`/api/caption`).
 */
export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/caption",
		includeSuccessFalse: true,
	});
}
