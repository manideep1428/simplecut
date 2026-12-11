import { proxyToBavk } from "@/lib/bavk-proxy";

/**
 * Thin Next.js proxy for `/api/gemini/files`.
 * All Gemini Files API upload/poll/delete logic lives in `bavk` (`/api/gemini/files`).
 */
export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/files",
	});
}

export async function GET(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/files",
	});
}

export async function DELETE(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/files",
	});
}
