import { proxyToBavk } from "@/lib/bavk-proxy";

export async function GET(
	request: Request,
	context: { params: Promise<{ path: string[] }> },
) {
	const { path } = await context.params;
	return proxyToBavk({
		request,
		targetPath: `/api/convex/${path.join("/")}`,
	});
}

export async function POST(
	request: Request,
	context: { params: Promise<{ path: string[] }> },
) {
	const { path } = await context.params;
	return proxyToBavk({
		request,
		targetPath: `/api/convex/${path.join("/")}`,
	});
}

export async function DELETE(
	request: Request,
	context: { params: Promise<{ path: string[] }> },
) {
	const { path } = await context.params;
	return proxyToBavk({
		request,
		targetPath: `/api/convex/${path.join("/")}`,
	});
}
