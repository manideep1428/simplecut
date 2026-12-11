import { NextResponse, type NextRequest } from "next/server";
import { authkit, handleAuthkitProxy } from "@workos-inc/authkit-nextjs";
import {
	getWorkOSRedirectUri,
	isWorkOSServerConfigured,
} from "@/lib/workos-env";

const PROTECTED_PREFIXES = ["/projects", "/editor", "/onboarding", "/settings"];
const AUTH_PAGES = ["/sign-in", "/sign-up"];

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
	return prefixes.some(
		(prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
	);
}

export async function proxy(request: NextRequest) {
	if (!isWorkOSServerConfigured()) {
		return NextResponse.next();
	}

	const redirectUri = getWorkOSRedirectUri(request.url);
	const { session, headers } = await authkit(request, { redirectUri });
	const pathname = request.nextUrl.pathname;

	if (matchesPrefix(pathname, PROTECTED_PREFIXES) && !session.user) {
		const signInUrl = new URL("/sign-in", request.url);
		const returnTo = `${pathname}${request.nextUrl.search}`;
		if (returnTo && returnTo !== "/") {
			signInUrl.searchParams.set("returnTo", returnTo);
		}
		return handleAuthkitProxy(request, headers, { redirect: signInUrl });
	}

	if (matchesPrefix(pathname, AUTH_PAGES) && session.user) {
		const nextPath = request.nextUrl.searchParams.get("returnTo") || "/projects";
		const target = nextPath.startsWith("/") ? nextPath : "/projects";
		return handleAuthkitProxy(request, headers, {
			redirect: new URL(target, request.url),
		});
	}

	return handleAuthkitProxy(request, headers);
}

export default proxy;

export const config = {
	matcher: [
		"/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|wasm|woff2?)$).*)",
	],
};
