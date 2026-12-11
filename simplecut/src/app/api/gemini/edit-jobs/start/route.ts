import { proxyToBavk } from "@/lib/bavk-proxy";

export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/edit-jobs/start",
		requireAuth: true,
	});
}
