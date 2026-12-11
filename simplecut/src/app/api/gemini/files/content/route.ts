import { proxyToBavk } from "@/lib/bavk-proxy";

/**
 * Thin Next.js proxy for `/api/gemini/files/content`.
 * All Gemini generated-file download logic lives in `bavk` (`/api/gemini/files/content`).
 */
export async function GET(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/files/content",
	});
}
