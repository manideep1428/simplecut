import { proxyToBavk } from "@/lib/bavk-proxy";

export async function DELETE(
	request: Request,
	{ params }: { params: Promise<{ projectId: string }> },
) {
	const { projectId } = await params;
	return proxyToBavk({
		request,
		targetPath: `/api/media/project/${encodeURIComponent(projectId)}`,
	});
}
