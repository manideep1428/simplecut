import { proxyToBavk } from "@/lib/bavk-proxy";

export async function PUT(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/media/upload-chunk",
	});
}
