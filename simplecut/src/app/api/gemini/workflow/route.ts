import { getBavkBackendUrl, proxyToBavk } from "@/lib/bavk-proxy";
import { getSimpleCutEnvironment } from "@/lib/env-config";

/**
 * Thin Next.js proxy for `/api/gemini/workflow`.
 * All agent workflow and tool execution logic lives in `bavk` (`/api/workflow/*`).
 */
export async function POST(request: Request) {
	const unreachableMessage =
		getSimpleCutEnvironment() === "local"
			? `Hono backend workflow is unreachable at ${getBavkBackendUrl()}. Ensure the local backend server is running.`
			: "Our AI editing workflow service is temporarily unreachable. Please try again shortly.";

	return proxyToBavk({
		request,
		targetPath: "/api/workflow/agent",
		unreachableMessage,
		includeSuccessFalse: true,
	});
}

export async function GET(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/workflow/tools",
		includeSuccessFalse: true,
	});
}
