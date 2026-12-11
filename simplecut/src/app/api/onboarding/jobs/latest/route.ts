import { NextRequest } from "next/server";
import { proxyToBavk } from "@/lib/bavk-proxy";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
	return proxyToBavk({
		request,
		targetPath: "/api/onboarding/jobs/latest",
		unreachableStatus: 502,
		includeSuccessFalse: true,
		requireAuth: true,
	});
}
