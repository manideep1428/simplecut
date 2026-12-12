import { getBavkBackendUrl, proxyToBavk } from "@/lib/bavk-proxy";
import { getSimpleCutEnvironment } from "@/lib/env-config";

/**
 * Thin Next.js proxy for `/api/gemini/transform`.
 * All pipeline routing, Veo, Colab faceswap, and FFmpeg transform logic lives in `bavk` (`/api/transform`).
 */
export async function POST(request: Request) {
	const unreachableMessage =
		getSimpleCutEnvironment() === "local"
			? `Unable to connect to local Hono backend at ${getBavkBackendUrl()}. Make sure 'bavk' is running (\`bun run dev\` on port 3001).`
			: "Our video processing service is temporarily unreachable. Please try again in a moment.";

	return proxyToBavk({
		request,
		targetPath: "/api/transform",
		unreachableStatus: 503,
		unreachableMessage,
		includeSuccessFalse: true,
	});
}
