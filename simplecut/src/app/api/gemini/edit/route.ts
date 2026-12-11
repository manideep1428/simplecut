import { proxyToBavk } from "@/lib/bavk-proxy";

/**
 * Thin Next.js proxy for `/api/gemini/edit`.
 * All Gemini element edit planning and generation logic lives in `bavk` (`/api/gemini/edit`).
 */
export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/edit",
	});
}
