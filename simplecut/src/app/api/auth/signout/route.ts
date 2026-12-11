import { NextResponse, type NextRequest } from "next/server";
import { signOut } from "@workos-inc/authkit-nextjs";
import { isWorkOSServerConfigured } from "@/lib/workos-env";

async function handleSignOut(request: NextRequest) {
	if (!isWorkOSServerConfigured()) {
		return NextResponse.redirect(new URL("/sign-in", request.url));
	}
	try {
		await signOut({ returnTo: "/sign-in" });
	} catch {
		const res = NextResponse.redirect(new URL("/sign-in", request.url));
		res.cookies.delete(process.env.WORKOS_COOKIE_NAME || "wos-session");
		return res;
	}
	return NextResponse.redirect(new URL("/sign-in", request.url));
}

export async function GET(request: NextRequest) {
	return handleSignOut(request);
}

export async function POST(request: NextRequest) {
	return handleSignOut(request);
}
