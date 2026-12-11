import { proxyToBavk } from "@/lib/bavk-proxy";

/**
 * Thin Next.js proxy for `/api/gemini/chat`.
 * All Gemini chat/streaming AI logic lives in `bavk` (`/api/gemini/chat`).
 */
export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/chat",
	});
}
