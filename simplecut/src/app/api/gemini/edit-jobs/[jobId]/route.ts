import { proxyToBavk } from "@/lib/bavk-proxy";

export async function GET(
	request: Request,
	context: { params: Promise<{ jobId: string }> },
) {
	const { jobId } = await context.params;
	return proxyToBavk({
		request,
		targetPath: `/api/gemini/edit-jobs/${encodeURIComponent(jobId)}`,
		requireAuth: true,
	});
}
