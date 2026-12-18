import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { EditorCore } from "@/core";
import { setBavkTokenSource } from "@/lib/bavk-client";
import * as mediabunny from "@/media/mediabunny";
import { storageService } from "@/services/storage/service";
import { mediaTimeFromSeconds, ZERO_MEDIA_TIME } from "@/wasm";
import { insertRenderedVideoLayer } from "../timeline";

const originalFetch = globalThis.fetch;

describe("insertRenderedVideoLayer", () => {
	const mocks: Array<{ mockRestore(): void }> = [];

	beforeEach(async () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		mocks.push(
			spyOn(storageService, "saveProject").mockResolvedValue(undefined),
			spyOn(storageService, "saveMediaAsset").mockResolvedValue(undefined),
			spyOn(storageService, "deleteMediaAsset").mockResolvedValue(undefined),
			spyOn(storageService, "canStoreFile").mockResolvedValue({
				canStore: true,
				reason: "enough-space",
				availableBytes: 500_000_000,
			}),
			spyOn(mediabunny, "readVideoFile").mockResolvedValue({
				duration: 6.5,
				width: 1080,
				height: 1920,
				fps: 30,
				hasAudio: true,
				codec: "avc",
				canDecode: true,
				thumbnailUrl: null,
			}),
		);
		await editor.project.createNewProject({ name: "Render test project" });
		setBavkTokenSource(async () => "test-token");
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		setBavkTokenSource(null);
		while (mocks.length) mocks.pop()?.mockRestore();
		EditorCore.reset();
	});

	it("imports Bunny CDN URLs, backend download/stream routes, non-mp4 extensions, and falls back to /api/media/cdn on CDN errors", async () => {
		const requested: Array<{ url: string; auth: string | null }> = [];
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			const headers = new Headers(init?.headers);
			requested.push({ url, auth: headers.get("authorization") });
			if (url.startsWith("https://simple-cut.b-cdn.net/users/u1/projects/p1/edits/neon_abc-123/blocked.mp4")) {
				return new Response("forbidden", { status: 403 });
			}
			const ext = url.includes(".webm") ? "video/webm" : url.includes(".mov") ? "video/quicktime" : "video/mp4";
			return new Response(new Uint8Array([0, 1, 2, 3, 4, 5]), {
				status: 200,
				headers: { "Content-Type": ext },
			});
		}) as unknown as typeof fetch;

		const editor = EditorCore.getInstance();
		const urls = [
			"https://simple-cut.b-cdn.net/users/u1/projects/p1/edits/neon_abc-123/short.mp4?signed=1",
			"/api/stream/video/edit_1.mp4",
			"/api/download/video/clip.mov",
			"/api/media/cdn/users/u1/projects/p1/edits/neon_abc-123/clip.webm",
			"https://simple-cut.b-cdn.net/users/u1/projects/p1/edits/neon_abc-123/blocked.mp4",
		];

		for (const url of urls) {
			const inserted = await insertRenderedVideoLayer(editor, url);
			expect(inserted.elementId).toBeTruthy();
		}

		// CDN calls never receive WorkOS bearer tokens; /api/* calls always do.
		expect(requested[0]?.auth).toBeNull();
		expect(requested[1]?.auth).toBe("Bearer test-token");
		expect(requested[4]?.url).toBe("https://simple-cut.b-cdn.net/users/u1/projects/p1/edits/neon_abc-123/blocked.mp4");
		expect(requested[5]?.url).toContain("/api/media/cdn/users/u1/projects/p1/edits/neon_abc-123/blocked.mp4");
		expect(requested[5]?.auth).toBe("Bearer test-token");

		const scene = editor.scenes.getActiveScene();
		expect(scene.tracks.main.elements).toHaveLength(1);
		expect(scene.tracks.overlay).toHaveLength(4);
		expect(editor.media.getAssets()).toHaveLength(5);
	});

	it("places video on Main Track when empty (even with existing audio) and adapts canvas size once", async () => {
		const editor = EditorCore.getInstance();
		const scene = editor.scenes.getActiveScene();
		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "audio" },
			element: {
				type: "audio",
				sourceType: "library",
				sourceUrl: "https://cdn.example/bgm.mp3",
				name: "BGM",
				duration: mediaTimeFromSeconds({ seconds: 10 }),
				startTime: ZERO_MEDIA_TIME,
				trimStart: ZERO_MEDIA_TIME,
				trimEnd: ZERO_MEDIA_TIME,
				sourceDuration: mediaTimeFromSeconds({ seconds: 10 }),
				params: {},
			},
		});

		globalThis.fetch = (async () =>
			new Response(new Uint8Array([1, 2, 3, 4]), {
				status: 200,
				headers: { "Content-Type": "video/mp4" },
			})) as unknown as typeof fetch;

		const inserted = await insertRenderedVideoLayer(editor, "/api/stream/video/short_1.mp4");
		const updatedScene = editor.scenes.getActiveScene();
		expect(inserted.trackId).toBe(scene.tracks.main.id);
		expect(updatedScene.tracks.main.elements).toHaveLength(1);
		expect(updatedScene.tracks.main.elements[0]?.startTime).toBe(ZERO_MEDIA_TIME);
		// Existing audio track stays intact.
		expect(updatedScene.tracks.audio).toHaveLength(1);
		expect(updatedScene.tracks.audio[0]?.elements).toHaveLength(1);
		expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1920 });
	});

	it("imports accompanying audio when rendered video has no embedded audio and supports duration fallback", async () => {
		const editor = EditorCore.getInstance();
		mocks.push(
			spyOn(mediabunny, "readVideoFile").mockResolvedValue({
				duration: 0,
				width: 1280,
				height: 720,
				fps: 24,
				hasAudio: false,
				codec: "avc",
				canDecode: true,
				thumbnailUrl: null,
			}),
		);

		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = String(input);
			if (url.includes("/audio/")) {
				return new Response(new Uint8Array(4096).fill(7), {
					status: 200,
					headers: { "Content-Type": "audio/wav" },
				});
			}
			return new Response(new Uint8Array([1, 2, 3, 4]), {
				status: 200,
				headers: { "Content-Type": "video/mp4" },
			});
		}) as unknown as typeof fetch;

		const inserted = await insertRenderedVideoLayer(editor, "/api/stream/video/faceswap_1.mp4", {
			audioUrl: "/api/stream/audio/faceswap_audio_1.wav",
			durationSeconds: 8,
		});

		expect(inserted.audioElementId).toBeTruthy();
		const scene = editor.scenes.getActiveScene();
		expect(scene.tracks.main.elements).toHaveLength(1);
		expect(scene.tracks.main.elements[0]?.duration).toBe(mediaTimeFromSeconds({ seconds: 8 }));
		expect(scene.tracks.audio).toHaveLength(1);
		expect(scene.tracks.audio[0]?.elements).toHaveLength(1);
		expect(scene.tracks.audio[0]?.elements[0]?.duration).toBe(mediaTimeFromSeconds({ seconds: 8 }));

		// Single undo removes both the imported video and its audio.
		editor.command.undo();
		const undone = editor.scenes.getActiveScene();
		expect(undone.tracks.main.elements).toHaveLength(0);
		expect(undone.tracks.audio[0]?.elements ?? []).toHaveLength(0);
	});

	it("rejects invalid non-media URLs cleanly", async () => {
		const editor = EditorCore.getInstance();
		await expect(insertRenderedVideoLayer(editor, "javascript:alert(1)")).rejects.toThrow(
			"This result did not include a Studio-compatible video.",
		);
	});
});
