import { afterEach, beforeEach, expect, test } from "bun:test";
import { bavkFetch, bavkRequest, fetchMedia, resolveMediaSource, setBavkTokenSource } from "../bavk-client";
import { bavkApiUrl } from "../env-config";

const originalFetch = globalThis.fetch;
const originalUrl = process.env.NEXT_PUBLIC_BAVK_URL;
const origin = "https://hono.example.org";

beforeEach(() => {
	process.env.NEXT_PUBLIC_BAVK_URL = origin;
	setBavkTokenSource(async () => "workos-test-token");
});

afterEach(() => {
	globalThis.fetch = originalFetch;
	setBavkTokenSource(null);
	if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_BAVK_URL;
	else process.env.NEXT_PUBLIC_BAVK_URL = originalUrl;
});

test("Hono receives each request's current token, never internal identity headers", async () => {
	const { url, headers } = await bavkRequest("/api/gemini/files", {
		headers: { "X-WorkOS-User-Id": "forged", "X-Bavk-Internal-Secret": "no", "X-File-Name": "clip.mp4" },
	});
	expect(url).toBe(origin + "/api/gemini/files");
	expect(headers.get("authorization")).toBe("Bearer workos-test-token");
	expect(headers.get("x-file-name")).toBe("clip.mp4");
	expect(headers.has("x-workos-user-id")).toBe(false);
	expect(headers.has("x-bavk-internal-secret")).toBe(false);
	setBavkTokenSource(async () => "refreshed");
	expect((await bavkRequest(url)).headers.get("authorization")).toBe("Bearer refreshed");
	setBavkTokenSource(null);
	expect((await bavkRequest(url)).headers.has("authorization")).toBe(false);
});

test("direct streaming keeps method, query, abort signal, headers and SSE body", async () => {
	const controller = new AbortController();
	const stream = new Response("data: ok\n\n", { headers: { "Content-Type": "text/event-stream" } });
	globalThis.fetch = (async (url, init) => {
		expect(url).toBe(origin + "/api/gemini/edit-jobs/start?id=a%2Fb");
		expect(init?.method).toBe("POST");
		expect(init?.credentials).toBe("omit");
		expect(init?.signal).toBe(controller.signal);
		expect(new Headers(init?.headers).get("accept")).toBe("text/event-stream");
		expect(init?.body).toBe("{}");
		return stream;
	}) as typeof fetch;
	const res = await bavkFetch("/api/gemini/edit-jobs/start?id=a%2Fb", {
		method: "POST", headers: { Accept: "text/event-stream" }, signal: controller.signal, body: "{}",
	});
	expect(res).toBe(stream);
	expect(res.bodyUsed).toBe(false);
});

test("third party URLs and Next auth routes never receive a Hono token", async () => {
	for (const input of ["/api/auth/password", "//external.example/api/files", "https://hono.example.org.invalid/api/files", "data:,video"]) {
		expect(bavkApiUrl(input)).toBeNull();
		await expect(bavkRequest(input)).rejects.toThrow("Invalid backend API URL");
	}
	const cdn = "https://cdn.example.com/api/stream/video/a.mp4?signature=abc";
	globalThis.fetch = (async (url, init) => {
		expect(url).toBe(cdn);
		expect(new Headers(init?.headers).has("authorization")).toBe(false);
		return new Response();
	}) as typeof fetch;
	await fetchMedia(cdn);
	const audio = await bavkRequest("/api/audio/openverse/stream?url=sample");
	expect(audio.headers.has("authorization")).toBe(false);
	expect((await resolveMediaSource(audio.url)).src).toBe(audio.url);
});

test("legacy private media paths load with a bearer and release temporary URLs", async () => {
	globalThis.fetch = (async (url, init) => {
		expect(url).toBe(origin + "/api/stream/video/example.mp4");
		expect(new Headers(init?.headers).get("authorization")).toBe("Bearer workos-test-token");
		return new Response("clip");
	}) as typeof fetch;
	const source = await resolveMediaSource("/api/stream/video/example.mp4");
	expect(source.src).toStartWith("blob:");
	source.release();
});
