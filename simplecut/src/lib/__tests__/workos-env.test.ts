import { afterEach, describe, expect, test } from "bun:test";
import {
	getWorkOSClientId,
	getWorkOSRedirectUri,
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
});
