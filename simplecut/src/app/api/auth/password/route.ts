import { NextResponse, type NextRequest } from "next/server";
import { getWorkOS, saveSession } from "@workos-inc/authkit-nextjs";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import {
	getWorkOSClientId,
	isWorkOSServerConfigured,
} from "@/lib/workos-env";
import {
	extractWorkOSError,
	isDuplicateUserError,
	isInvalidCredentialsError,
} from "@/lib/workos-auth-errors";

const syncSignedInUserRef = makeFunctionReference<
	"mutation",
	{
		email?: string;
		name?: string;
		firstName?: string;
		lastName?: string;
		avatarUrl?: string;
	},
	string
>("auth:syncSignedInUser");

async function syncUserToConvex(
	accessToken: string | undefined,
	user: {
		email?: string;
		firstName?: string | null;
		lastName?: string | null;
		profilePictureUrl?: string | null;
	} | null | undefined,
) {
	const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
	if (!convexUrl || !accessToken || !user) return;
	try {
		const client = new ConvexHttpClient(convexUrl);
		client.setAuth(accessToken);
		const fullName = [user.firstName, user.lastName]
			.filter(Boolean)
			.join(" ")
			.trim();
		await client.mutation(syncSignedInUserRef, {
			email: user.email,
			...(fullName ? { name: fullName } : {}),
			...(user.firstName ? { firstName: user.firstName } : {}),
			...(user.lastName ? { lastName: user.lastName } : {}),
			...(user.profilePictureUrl ? { avatarUrl: user.profilePictureUrl } : {}),
		});
	} catch (error) {
		console.warn("[auth/password] Convex user sync skipped:", error);
	}
}

async function lookupWorkOSUserByEmail(
	workos: ReturnType<typeof getWorkOS>,
	email: string,
) {
	try {
		const result = await workos.userManagement.listUsers({ email, limit: 1 });
		return result.data[0] ?? null;
	} catch {
		return undefined;
	}
}

export async function POST(request: NextRequest) {
	if (!isWorkOSServerConfigured() || !process.env.WORKOS_API_KEY?.trim()) {
		return NextResponse.json(
			{
				ok: false,
				code: "workos_not_configured",
				error:
					"WorkOS credentials (WORKOS_CLIENT_ID, WORKOS_API_KEY, WORKOS_COOKIE_PASSWORD) are not configured yet.",
			},
			{ status: 503 },
		);
	}

	let body: {
		action?: "sign-in" | "sign-up" | "verify-email" | "resend-code";
		email?: string;
		password?: string;
		firstName?: string;
		lastName?: string;
		code?: string;
		pendingAuthenticationToken?: string;
		returnTo?: string;
	};
	try {
		body = await request.json();
	} catch {
		return NextResponse.json(
			{ ok: false, error: "Invalid request payload." },
			{ status: 400 },
		);
	}

	const clientId = getWorkOSClientId();
	const workos = getWorkOS();
	const action = body.action || "sign-in";
	const returnTo =
		body.returnTo && body.returnTo.startsWith("/") ? body.returnTo : "/projects";
	const email = body.email?.trim().toLowerCase() || "";

	try {
		if (action === "verify-email") {
			const code = body.code?.trim();
			const pendingToken = body.pendingAuthenticationToken?.trim();
			if (!code || !pendingToken) {
				return NextResponse.json(
					{ ok: false, error: "Verification code is required." },
					{ status: 400 },
				);
			}
			const authResponse =
				await workos.userManagement.authenticateWithEmailVerification({
					clientId,
					pendingAuthenticationToken: pendingToken,
					code,
				});
			await saveSession(authResponse, request);
			await syncUserToConvex(authResponse.accessToken, authResponse.user);
			return NextResponse.json({
				ok: true,
				message: "Email verified! Opening your Dashboard.",
				returnTo,
			});
		}

		if (action === "resend-code") {
			if (!email) {
				return NextResponse.json(
					{ ok: false, error: "Email address is required to resend OTP." },
					{ status: 400 },
				);
			}
			const existingUser = await lookupWorkOSUserByEmail(workos, email);
			if (existingUser === null) {
				return NextResponse.json(
					{
						ok: false,
						code: "user_not_found",
						error: `Account not found for '${email}'. Please create an account first.`,
					},
					{ status: 404 },
				);
			}
			if (existingUser) {
				await workos.userManagement.sendVerificationEmail({
					userId: existingUser.id,
				});
			}
			return NextResponse.json({
				ok: true,
				resent: true,
				message: `Verification code sent to '${email}'. Check your inbox.`,
			});
		}

		const password = body.password || "";
		if (!email || !password) {
			return NextResponse.json(
				{ ok: false, error: "Email and password are required." },
				{ status: 400 },
			);
		}

		if (action === "sign-up") {
			await workos.userManagement.createUser({
				email,
				password,
				...(body.firstName?.trim()
					? { firstName: body.firstName.trim() }
					: {}),
				...(body.lastName?.trim() ? { lastName: body.lastName.trim() } : {}),
			});
		}

		const authResponse =
			await workos.userManagement.authenticateWithPassword({
				clientId,
				email,
				password,
			});

		await saveSession(authResponse, request);
		await syncUserToConvex(authResponse.accessToken, authResponse.user);
		return NextResponse.json({
			ok: true,
			message:
				action === "sign-up"
					? "Account created! Opening your Dashboard."
					: "Signed in successfully!",
			returnTo,
		});
	} catch (error) {
		const parsed = extractWorkOSError(error);

		if (
			parsed.code === "email_verification_required" &&
			parsed.pendingAuthenticationToken
		) {
			return NextResponse.json(
				{
					ok: false,
					requiresVerification: true,
					pendingAuthenticationToken: parsed.pendingAuthenticationToken,
					message: `We sent a 6-digit verification code to '${email}'. Enter it below to verify your account.`,
				},
				{ status: 202 },
			);
		}

		if (action === "sign-up" && isDuplicateUserError(parsed)) {
			return NextResponse.json(
				{
					ok: false,
					code: "user_already_exists",
					error: `An account for '${email}' already exists. Please sign in instead.`,
				},
				{ status: 409 },
			);
		}

		if (action === "sign-in" && email && isInvalidCredentialsError(parsed)) {
			const existingUser = await lookupWorkOSUserByEmail(workos, email);
			if (existingUser === null) {
				return NextResponse.json(
					{
						ok: false,
						code: "user_not_found",
						error: `Account not found for '${email}'. Please create an account first.`,
					},
					{ status: 404 },
				);
			}
			if (existingUser) {
				return NextResponse.json(
					{
						ok: false,
						code: "invalid_credentials",
						error: `Incorrect password for '${email}'. Try again or use Continue with Google.`,
					},
					{ status: 401 },
				);
			}
		}

		return NextResponse.json(
			{
				ok: false,
				code: parsed.code,
				error: parsed.message,
			},
			{ status: parsed.status && parsed.status >= 400 ? parsed.status : 400 },
		);
	}
}
