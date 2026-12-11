import { getBavkBackendUrl, proxyToBavk } from "@/lib/bavk-proxy";

/**
 * Thin Next.js proxy for `/api/gemini/transform`.
 * All pipeline routing, Veo, Colab faceswap, and FFmpeg transform logic lives in `bavk` (`/api/transform`).
 */
export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/transform",
		unreachableStatus: 503,
		unreachableMessage:
			`Unable to connect to Hono backend at ${getBavkBackendUrl()}. Make sure the Hono server in 'bavk' is running (\`bun run start\` or \`bun run dev\` on port 3001).`,
		includeSuccessFalse: true,
	});
}
