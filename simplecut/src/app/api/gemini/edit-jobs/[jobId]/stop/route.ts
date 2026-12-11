import { proxyToBavk } from "@/lib/bavk-proxy";

export async function POST(
	request: Request,
	context: { params: Promise<{ jobId: string }> },
) {
	const { jobId } = await context.params;
	return proxyToBavk({
		request,
		targetPath: `/api/gemini/edit-jobs/${encodeURIComponent(jobId)}/stop`,
		requireAuth: true,
	});
}
