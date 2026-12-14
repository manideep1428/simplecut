import { afterEach, describe, expect, test } from "bun:test";
import {
	getWorkOSClientId,
	getWorkOSRedirectUri,
	getWorkOSSignOutRedirectUri,
	isWorkOSClientConfigured,
	isWorkOSServerConfigured,
} from "../workos-env";

const originalEnv = { ...process.env };

afterEach(() => {
	process.env = { ...originalEnv };
});

describe("workos-env helpers", () => {
	test("reports server configured only when client id and 32+ char cookie password exist", () => {
		process.env.WORKOS_CLIENT_ID = "";
		process.env.WORKOS_COOKIE_PASSWORD = "";
		expect(isWorkOSServerConfigured()).toBe(false);

		process.env.WORKOS_CLIENT_ID = "client_123";
		process.env.WORKOS_COOKIE_PASSWORD = "too-short-password";
		expect(isWorkOSServerConfigured()).toBe(false);

		process.env.WORKOS_COOKIE_PASSWORD = "a".repeat(32);
		expect(isWorkOSServerConfigured()).toBe(true);
	});

	test("resolves client id and redirect uri safely", () => {
		process.env.WORKOS_CLIENT_ID = "";
		process.env.NEXT_PUBLIC_WORKOS_CLIENT_ID = "client_pub_1";
		expect(isWorkOSClientConfigured()).toBe(true);
		expect(getWorkOSClientId()).toBe("client_pub_1");

		process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI = "";
		expect(getWorkOSRedirectUri("https://studio.example.com/sign-in")).toBe(
			"https://studio.example.com/callback",
		);
		expect(getWorkOSRedirectUri()).toBe("http://localhost:3000/callback");
	});

	test("resolves WorkOS sign-out redirect URI across local, production, and request fallback", () => {
		const mutableEnv = process.env as Record<string, string | undefined>;
		mutableEnv.NODE_ENV = "development";
		delete process.env.SIMPLECUT_ENV;
		delete process.env.NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI;
		delete process.env.WORKOS_SIGNOUT_REDIRECT_URI;
		delete process.env.NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI_LOCAL;
		delete process.env.NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI_PROD;

		expect(getWorkOSSignOutRedirectUri()).toBe("http://localhost:3000/sign-in");
		expect(getWorkOSSignOutRedirectUri("https://preview.example.com/projects")).toBe(
			"https://preview.example.com/sign-in",
		);

		process.env.NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI_LOCAL =
			"http://localhost:3000/signed-out";
		expect(getWorkOSSignOutRedirectUri()).toBe("http://localhost:3000/signed-out");

		// Production protects against localhost inheritance and prefers _PROD override
		mutableEnv.NODE_ENV = "production";
		process.env.NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI =
			"http://localhost:3000/sign-in";
		expect(
			getWorkOSSignOutRedirectUri("https://simplecut-ten.vercel.app/projects"),
		).toBe("https://simplecut-ten.vercel.app/sign-in");

		process.env.NEXT_PUBLIC_WORKOS_SIGNOUT_REDIRECT_URI_PROD =
			"https://simplecut-ten.vercel.app/sign-in";
		expect(getWorkOSSignOutRedirectUri()).toBe(
			"https://simplecut-ten.vercel.app/sign-in",
		);
	});
});
