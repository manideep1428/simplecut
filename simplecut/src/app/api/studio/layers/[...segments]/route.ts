import { proxyToBavk } from "@/lib/bavk-proxy";

type RouteContext = { params: Promise<{ segments: string[] }> };

async function forward(request: Request, context: RouteContext) {
	const { segments } = await context.params;
	const isTemplates = segments.length === 1 && segments[0] === "templates";
	const isJob = segments.length === 2;
	const isAsset = segments.length === 4 && segments[2] === "assets";
	if (!isJob && (request.method !== "GET" || (!isTemplates && !isAsset))) {
		return new Response(null, { status: 404 });
	}
	return proxyToBavk({
		request,
		targetPath: "/api/studio/layers/" + segments.map(encodeURIComponent).join("/"),
	});
}

export const GET = forward;
export const POST = forward;
