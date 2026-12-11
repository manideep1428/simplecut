import { handleAuth } from "@workos-inc/authkit-nextjs";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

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

export const GET = handleAuth({
	returnPathname: "/projects",
	onSuccess: async ({ accessToken, user }) => {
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
			console.warn("[auth/callback] Convex user sync skipped:", error);
		}
	},
});
