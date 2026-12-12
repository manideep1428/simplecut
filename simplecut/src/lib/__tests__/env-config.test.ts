import { afterEach, describe, expect, test } from "bun:test";
import {
	getBavkBackendUrl,
	getBavkInternalSecret,
	getEnvScopedConvexUrl,
	getSimpleCutEnvironment,
	toClientBackendUrl,
} from "../env-config";
import { getWorkOSRedirectUri } from "../workos-env";

const originalEnv = { ...process.env };

afterEach(() => {
	process.env = { ...originalEnv };
});

describe("simplecut <-> bavk local vs production env wiring", () => {
	test("uses local backend URL in development and _PROD overrides in production", () => {
		process.env = { ...originalEnv, NODE_ENV: "development" };
		delete process.env.SIMPLECUT_ENV;
		delete process.env.APP_ENV;
		process.env.HONO_BACKEND_URL_LOCAL = "http://localhost:3001/";
		process.env.HONO_BACKEND_URL_PROD = "https://api.simplecut.app/";
		process.env.BAVK_INTERNAL_SECRET_LOCAL = "local-sec";
		process.env.BAVK_INTERNAL_SECRET_PROD = "prod-sec";

		expect(getSimpleCutEnvironment()).toBe("local");
		expect(getBavkBackendUrl()).toBe("http://localhost:3001");
		expect(getBavkInternalSecret()).toBe("local-sec");

		const mutableEnv = process.env as Record<string, string | undefined>;
		mutableEnv.NODE_ENV = "production";
		expect(getSimpleCutEnvironment()).toBe("production");
		expect(getBavkBackendUrl()).toBe("https://api.simplecut.app");
		expect(getBavkInternalSecret()).toBe("prod-sec");

		// Explicit SIMPLECUT_ENV=local keeps local targets even during local production builds
		process.env.SIMPLECUT_ENV = "local";
		expect(getSimpleCutEnvironment()).toBe("local");
		expect(getBavkBackendUrl()).toBe("http://localhost:3001");
	});

	test("keeps client media/upload URLs relative to app proxy without hardcoding localhost:3001", () => {
		expect(toClientBackendUrl("/api/stream/video/clip_1.mp4")).toBe(
			"/api/stream/video/clip_1.mp4",
		);
		expect(toClientBackendUrl("/api/download/video/clip_1.mp4")).toBe(
			"/api/download/video/clip_1.mp4",
		);
		expect(toClientBackendUrl("https://cdn.example.com/out.mp4")).toBe(
			"https://cdn.example.com/out.mp4",
		);
		expect(toClientBackendUrl(undefined)).toBeUndefined();
	});

	test("switches Convex URL cleanly and protects production WorkOS callbacks from localhost", () => {
		process.env = { ...originalEnv, NODE_ENV: "production" };
		delete process.env.SIMPLECUT_ENV;
		delete process.env.APP_ENV;
		process.env.NEXT_PUBLIC_CONVEX_URL = "http://127.0.0.1:3210";
		process.env.NEXT_PUBLIC_CONVEX_URL_PROD = "https://prod.convex.cloud/";
		expect(getEnvScopedConvexUrl()).toBe("https://prod.convex.cloud");

		process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI = "http://localhost:3000/callback";
		delete process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI_PROD;
		expect(getWorkOSRedirectUri("https://editor.example.com/sign-in")).toBe(
			"https://editor.example.com/callback",
		);

		process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI_PROD =
			"https://auth.example.com/callback";
		expect(getWorkOSRedirectUri("https://editor.example.com/sign-in")).toBe(
			"https://auth.example.com/callback",
		);
	});
});
