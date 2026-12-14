import { unstable_rethrow } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import { signOut } from "@workos-inc/authkit-nextjs";
import {
	getWorkOSSignOutRedirectUri,
	isWorkOSServerConfigured,
} from "@/lib/workos-env";

async function handleSignOut(request: NextRequest) {
	const returnTo = getWorkOSSignOutRedirectUri(request.url);
	if (!isWorkOSServerConfigured()) {
		return NextResponse.redirect(returnTo);
	}
	try {
		await signOut({ returnTo });
	} catch (error) {
		// Preserve Next.js internal NEXT_REDIRECT thrown by WorkOS signOut().
		unstable_rethrow(error);
		const res = NextResponse.redirect(returnTo);
		res.cookies.delete(process.env.WORKOS_COOKIE_NAME || "wos-session");
		return res;
	}
	return NextResponse.redirect(returnTo);
}

export async function GET(request: NextRequest) {
	return handleSignOut(request);
}

export async function POST(request: NextRequest) {
	return handleSignOut(request);
}
