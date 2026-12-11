import { NextRequest } from "next/server";
import { proxyToBavk } from "@/lib/bavk-proxy";

export const dynamic = "force-dynamic";

export async function GET(
	request: NextRequest,
	context: { params: Promise<{ jobId: string }> },
) {
	const { jobId } = await context.params;
	return proxyToBavk({
		request,
		targetPath: `/api/onboarding/jobs/${encodeURIComponent(jobId)}`,
		unreachableStatus: 502,
		includeSuccessFalse: true,
		requireAuth: true,
	});
}
