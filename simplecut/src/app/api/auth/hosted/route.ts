import { NextResponse, type NextRequest } from "next/server";
import { getSignInUrl, getSignUpUrl } from "@workos-inc/authkit-nextjs";
import {
	getWorkOSRedirectUri,
	isWorkOSServerConfigured,
} from "@/lib/workos-env";

export async function GET(request: NextRequest) {
	if (!isWorkOSServerConfigured()) {
		return NextResponse.redirect(
			new URL("/sign-in?error=workos_not_configured", request.url),
		);
	}

	const screenHint =
		request.nextUrl.searchParams.get("screenHint") === "sign-up"
			? "sign-up"
			: "sign-in";
	const rawReturnTo = request.nextUrl.searchParams.get("returnTo") || "/projects";
	const returnTo = rawReturnTo.startsWith("/") ? rawReturnTo : "/projects";
	const redirectUri = getWorkOSRedirectUri(request.url);

	const url =
		screenHint === "sign-up"
			? await getSignUpUrl({ returnTo, redirectUri })
			: await getSignInUrl({ returnTo, redirectUri });

	return NextResponse.redirect(url);
}
