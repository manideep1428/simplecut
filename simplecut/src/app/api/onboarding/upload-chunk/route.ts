import { NextRequest } from "next/server";
import { proxyToBavk } from "@/lib/bavk-proxy";

export const dynamic = "force-dynamic";

export async function PUT(request: NextRequest) {
	return proxyToBavk({
		request,
		targetPath: "/api/onboarding/upload-chunk",
		unreachableStatus: 502,
		includeSuccessFalse: true,
		requireAuth: true,
	});
}
