import { proxyToBavk } from "@/lib/bavk-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/gemini/edit-jobs/start",
		requireAuth: true,
	});
}
