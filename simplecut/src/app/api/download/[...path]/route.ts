import { proxyToBavk } from "@/lib/bavk-proxy";

export async function GET(
	request: Request,
	{ params }: { params: Promise<{ path: string[] }> },
) {
	const { path } = await params;
	return proxyToBavk({
		request,
		targetPath: `/api/download/${path.map(encodeURIComponent).join("/")}`,
	});
}
