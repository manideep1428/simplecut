import { NextRequest } from "next/server";
import { proxyToBavk } from "@/lib/bavk-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
	return proxyToBavk({
		request,
		targetPath: "/api/onboarding/analyze-style",
		unreachableStatus: 502,
		includeSuccessFalse: true,
		requireAuth: true,
	});
}
