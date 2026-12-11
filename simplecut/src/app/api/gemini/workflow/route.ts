import { getBavkBackendUrl, proxyToBavk } from "@/lib/bavk-proxy";

/**
 * Thin Next.js proxy for `/api/gemini/workflow`.
 * All agent workflow and tool execution logic lives in `bavk` (`/api/workflow/*`).
 */
export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/workflow/agent",
		unreachableMessage:
			`Hono backend workflow is unreachable at ${getBavkBackendUrl()}. Ensure the Hono backend server is running.`,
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
