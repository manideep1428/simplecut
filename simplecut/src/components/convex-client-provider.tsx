"use client";

import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";
import {
	ConvexProvider,
	ConvexProviderWithAuth,
	ConvexReactClient,
	useConvexAuth,
	useMutation,
} from "convex/react";
import type { NoUserInfo, UserInfo } from "@workos-inc/authkit-nextjs";
import {
	AuthKitProvider,
	useAccessToken,
	useAuth,
} from "@workos-inc/authkit-nextjs/components";
import { api } from "@convex/_generated/api";
import {
	CONVEX_PROXY_PATH,
	getConvexHttpClient,
	getConvexReactClient,
	setConvexHttpTokenFetcher,
} from "@/lib/convex";

// Used only while rendering on the server. ConvexReactClient doesn't open a
// connection until a hook runs, and hooks only run in the browser.
const SERVER_RENDER_ADDRESS = `http://localhost${CONVEX_PROXY_PATH}`;

type InitialAuth = Omit<UserInfo | NoUserInfo, "accessToken">;

function useAuthFromWorkOS() {
	const { user, loading: authLoading } = useAuth();
	const { getAccessToken, refresh, loading: tokenLoading } = useAccessToken();

	const fetchAccessToken = useCallback(
		async ({
			forceRefreshToken = false,
		}: {
			forceRefreshToken?: boolean;
		} = {}) => {
			if (!user) return null;
			try {
				if (forceRefreshToken) {
					return (await refresh()) ?? null;
				}
				return (await getAccessToken()) ?? null;
			} catch {
				return null;
			}
		},
		[user, refresh, getAccessToken],
	);

	return useMemo(
		() => ({
			isLoading: authLoading || tokenLoading,
			isAuthenticated: Boolean(user),
			fetchAccessToken,
		}),
		[authLoading, tokenLoading, user, fetchAccessToken],
	);
}

function ConvexHttpAndUserSync() {
	const { user } = useAuth();
	const { accessToken, getAccessToken } = useAccessToken();
	const { isAuthenticated } = useConvexAuth();
	const syncSignedInUser = useMutation(api.auth.syncSignedInUser);
	const syncedUserIdRef = useRef<string | null>(null);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const httpClient = getConvexHttpClient();
		if (!user) {
			setConvexHttpTokenFetcher(null);
			httpClient.clearAuth();
			syncedUserIdRef.current = null;
			return;
		}

		setConvexHttpTokenFetcher(async () => {
			try {
				return (await getAccessToken()) ?? null;
			} catch {
				return null;
			}
		});

		if (accessToken) {
			httpClient.setAuth(accessToken);
		} else {
			void getAccessToken().then((token) => {
				if (token) {
					httpClient.setAuth(token);
				}
			});
		}
	}, [user, accessToken, getAccessToken]);

	useEffect(() => {
		if (!isAuthenticated || !user) return;
		if (syncedUserIdRef.current === user.id) return;
		syncedUserIdRef.current = user.id;

		const fullName = [user.firstName, user.lastName]
			.filter(Boolean)
			.join(" ")
			.trim();
		void syncSignedInUser({
			email: user.email,
			...(fullName ? { name: fullName } : {}),
			...(user.firstName ? { firstName: user.firstName } : {}),
			...(user.lastName ? { lastName: user.lastName } : {}),
			...(user.profilePictureUrl ? { avatarUrl: user.profilePictureUrl } : {}),
		}).catch(() => {
			// Reset ref so a future re-render can retry if initial token race occurred
			if (syncedUserIdRef.current === user.id) {
				syncedUserIdRef.current = null;
			}
		});
	}, [isAuthenticated, user, syncSignedInUser]);

	return null;
}

export function ConvexClientProvider({
	children,
	initialAuth,
	workosConfigured = false,
}: {
	children: ReactNode;
	initialAuth?: InitialAuth;
	workosConfigured?: boolean;
}) {
	const [client] = useState(() =>
		typeof window === "undefined"
			? new ConvexReactClient(SERVER_RENDER_ADDRESS)
			: getConvexReactClient(),
	);

	if (!workosConfigured) {
		return (
			<AuthKitProvider
				initialAuth={initialAuth ?? { user: null }}
				onSessionExpired={false}
			>
				<ConvexProvider client={client}>{children}</ConvexProvider>
			</AuthKitProvider>
		);
	}

	return (
		<AuthKitProvider initialAuth={initialAuth}>
			<ConvexProviderWithAuth client={client} useAuth={useAuthFromWorkOS}>
				<ConvexHttpAndUserSync />
				{children}
			</ConvexProviderWithAuth>
		</AuthKitProvider>
	);
}
