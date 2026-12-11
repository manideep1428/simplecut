import { proxyToBavk } from "@/lib/bavk-proxy";

export async function GET(
	request: Request,
	context: { params: Promise<{ projectId: string }> },
) {
	const { projectId } = await context.params;
	return proxyToBavk({
		request,
		targetPath: `/api/gemini/edit-jobs/project/${encodeURIComponent(projectId)}`,
		requireAuth: true,
	});
}
