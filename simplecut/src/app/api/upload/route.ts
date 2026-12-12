import { proxyToBavk } from "@/lib/bavk-proxy";

export async function POST(request: Request) {
	return proxyToBavk({
		request,
		targetPath: "/api/upload",
		includeSuccessFalse: true,
	});
}
