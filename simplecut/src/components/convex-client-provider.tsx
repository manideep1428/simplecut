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
import { setBavkTokenSource } from "@/lib/bavk-client";
import { api } from "@convex/_generated/api";
import {
	CONVEX_PROXY_PATH,
	getConvexHttpClient,
	getConvexReactClient,
	setConvexHttpTokenFetcher,
} from "@/lib/convex";
import { BackgroundStyleJobSync } from "@/components/onboarding/background-style-job-sync";
import { BackgroundEditJobSync } from "@/gemini/components/background-edit-job-sync";

// Used only while rendering on the server. ConvexReactClient doesn't open a
// connection until a hook runs, and hooks only run in the browser.
const SERVER_RENDER_ADDRESS = `http://localhost${CONVEX_PROXY_PATH}`;

type InitialAuth = Omit<UserInfo | NoUserInfo, "accessToken">;

function useAuthFromWorkOS() {
	const { user, loading: authLoading } = useAuth();
	const { getAccessToken, refresh } = useAccessToken();
	const userId = user?.id ?? null;

	const getAccessTokenRef = useRef(getAccessToken);
	getAccessTokenRef.current = getAccessToken;
	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;
	const inFlightRef = useRef<Promise<string | null> | null>(null);
	const lastForcedRefreshAtRef = useRef(0);

	const fetchAccessToken = useCallback(
		async ({
			forceRefreshToken = false,
		}: {
			forceRefreshToken?: boolean;
		} = {}) => {
			if (!userId) return null;
			if (inFlightRef.current) {
				return inFlightRef.current;
			}

			const pending = (async () => {
				try {
					if (forceRefreshToken) {
						const now = Date.now();
						// Guard against rapid consecutive forced-refresh loops
						if (now - lastForcedRefreshAtRef.current < 10_000) {
							return (await getAccessTokenRef.current()) ?? null;
						}
						lastForcedRefreshAtRef.current = now;
						return (await refreshRef.current()) ?? null;
					}
					return (await getAccessTokenRef.current()) ?? null;
				} catch {
					return null;
				} finally {
					inFlightRef.current = null;
				}
			})();

			inFlightRef.current = pending;
			return pending;
		},
		[userId],
	);

	// IMPORTANT: Never include tokenLoading from useAccessToken() in isLoading here.
	// Toggling isLoading during refresh() causes ConvexProviderWithAuth to tear down
	// and re-run setAuth(), creating an infinite refreshAccessTokenAction() loop.
	return useMemo(
		() => ({
			isLoading: authLoading,
			isAuthenticated: Boolean(userId),
			fetchAccessToken,
		}),
		[authLoading, userId, fetchAccessToken],
	);
}

function ConvexHttpAndUserSync() {
	const { user } = useAuth();
	const { accessToken, getAccessToken } = useAccessToken();
	const { isAuthenticated } = useConvexAuth();
	const syncSignedInUser = useMutation(api.auth.syncSignedInUser);
	const syncedUserIdRef = useRef<string | null>(null);
	const userId = user?.id ?? null;
	const userRef = useRef(user);
	userRef.current = user;
	const getAccessTokenRef = useRef(getAccessToken);
	getAccessTokenRef.current = getAccessToken;

	useEffect(() => {
		if (typeof window === "undefined") return;
		const httpClient = getConvexHttpClient();
		if (!userId) {
			setBavkTokenSource(null);
			setConvexHttpTokenFetcher(null);
			httpClient.clearAuth();
			syncedUserIdRef.current = null;
			return;
		}

		const readToken = async () => {
			try {
				return (await getAccessTokenRef.current()) ?? null;
			} catch {
				return null;
			}
		};
		setBavkTokenSource(readToken);
		setConvexHttpTokenFetcher(readToken);

		if (accessToken) {
			httpClient.setAuth(accessToken);
		}
		return () => setBavkTokenSource(null);
	}, [userId, accessToken]);

	useEffect(() => {
		const currentUser = userRef.current;
		if (!isAuthenticated || !currentUser || !userId) return;
		if (syncedUserIdRef.current === userId) return;
		syncedUserIdRef.current = userId;

		const fullName = [currentUser.firstName, currentUser.lastName]
			.filter(Boolean)
			.join(" ")
			.trim();
		void syncSignedInUser({
			email: currentUser.email,
			...(fullName ? { name: fullName } : {}),
			...(currentUser.firstName ? { firstName: currentUser.firstName } : {}),
			...(currentUser.lastName ? { lastName: currentUser.lastName } : {}),
			...(currentUser.profilePictureUrl
				? { avatarUrl: currentUser.profilePictureUrl }
				: {}),
		}).catch(() => {
			// Reset ref so a future re-render can retry if initial token race occurred
			if (syncedUserIdRef.current === userId) {
				syncedUserIdRef.current = null;
			}
		});
	}, [isAuthenticated, userId, syncSignedInUser]);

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
				<BackgroundStyleJobSync />
				<BackgroundEditJobSync />
				{children}
			</ConvexProviderWithAuth>
		</AuthKitProvider>
	);
}
