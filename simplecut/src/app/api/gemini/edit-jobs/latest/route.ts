import { proxyToBavk } from "@/lib/bavk-proxy";

export async function GET(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/edit-jobs/latest",
		requireAuth: true,
	});
}
