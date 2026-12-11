import { proxyToBavk } from "@/lib/bavk-proxy";

export async function GET(
	request: Request,
	{ params }: { params: Promise<{ jobId: string }> },
) {
	const { jobId } = await params;
	return proxyToBavk({
		request,
		targetPath: `/api/media/jobs/${encodeURIComponent(jobId)}`,
	});
}
