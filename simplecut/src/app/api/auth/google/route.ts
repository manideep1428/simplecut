import { NextResponse, type NextRequest } from "next/server";
import { sealData } from "iron-session";
import { getWorkOS } from "@workos-inc/authkit-nextjs";
import {
	getWorkOSClientId,
	getWorkOSCookiePassword,
	getWorkOSRedirectUri,
	isWorkOSServerConfigured,
} from "@/lib/workos-env";

function fnv1a32Hex(input: string): string {
	const bytes = new TextEncoder().encode(input);
	let hash = 0x811c9dc5;
	for (let i = 0; i < bytes.length; i++) {
		hash ^= bytes[i];
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}

export async function GET(request: NextRequest) {
	if (!isWorkOSServerConfigured()) {
		return NextResponse.redirect(
			new URL("/sign-in?error=workos_not_configured", request.url),
		);
	}

	const returnToParam = request.nextUrl.searchParams.get("returnTo") || "/projects";
	const returnPathname = returnToParam.startsWith("/") ? returnToParam : "/projects";
	const redirectUri = getWorkOSRedirectUri(request.url);
	const clientId = getWorkOSClientId();
	const cookiePassword = getWorkOSCookiePassword();

	const workos = getWorkOS();
	const pkce = await workos.pkce.generate();

	const statePayload = {
		nonce: crypto.randomUUID(),
		codeVerifier: pkce.codeVerifier,
		returnPathname,
		redirectUri,
	};

	const sealedState = await sealData(statePayload, {
		password: cookiePassword,
		ttl: 600,
	});

	const authorizationUrl = workos.userManagement.getAuthorizationUrl({
		provider: "GoogleOAuth",
		clientId,
		redirectUri,
		state: sealedState,
		codeChallenge: pkce.codeChallenge,
		codeChallengeMethod: pkce.codeChallengeMethod,
	});

	const cookieName = `wos-auth-verifier-${fnv1a32Hex(sealedState)}`;
	const isHttps =
		redirectUri.startsWith("https://") ||
		request.nextUrl.protocol === "https:" ||
		request.headers.get("x-forwarded-proto") === "https";

	const response = NextResponse.redirect(authorizationUrl);
	response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
	response.cookies.set(cookieName, sealedState, {
		httpOnly: true,
		path: "/",
		sameSite: "lax",
		secure: isHttps,
		maxAge: 600,
	});

	return response;
}
