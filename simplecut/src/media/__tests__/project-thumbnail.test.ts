import { describe, expect, it } from "bun:test";
import type { MediaTime } from "@/wasm";
import {
	getFirstVideoUrlCandidates,
	getFirstVisualElementWindow,
	pickVideoThumbnailTime,
} from "../project-thumbnail";

const tick = (value: number) => value as MediaTime;

describe("Project Banner & First Video Frame Helpers", () => {
	it("picks the first frame on attempt 0 and a bounded sampled/random frame when retrying dark intros", () => {
		expect(pickVideoThumbnailTime({ duration: 12, attempt: 0 })).toBe(0);
		expect(pickVideoThumbnailTime({ duration: 12, attempt: 1 })).toBe(1);
		expect(pickVideoThumbnailTime({ duration: 1.2, attempt: 1 })).toBeCloseTo(0.3, 5);

		const sampledLow = pickVideoThumbnailTime({
			duration: 10,
			attempt: 2,
			randomFn: () => 0,
		});
		const sampledHigh = pickVideoThumbnailTime({
			duration: 10,
			attempt: 2,
			randomFn: () => 1,
		});
		expect(sampledLow).toBeCloseTo(1, 5);
		expect(sampledHigh).toBeCloseTo(7.5, 5);

		expect(pickVideoThumbnailTime({ duration: 0.04, attempt: 2 })).toBe(0);
	});

	it("finds the earliest video (preferred) or image element on timeline tracks", () => {
		expect(getFirstVisualElementWindow({ tracks: null })).toBeNull();

		const window = getFirstVisualElementWindow({
			tracks: {
				main: {
					id: "main",
					type: "video",
					name: "Main",
					muted: false,
					hidden: false,
					elements: [
						{
							id: "v2",
							type: "video",
							name: "Second",
							mediaId: "m2",
							startTime: tick(5),
							duration: tick(4),
							trimStart: tick(0),
							trimEnd: tick(0),
							params: {},
						},
						{
							id: "v1",
							type: "video",
							name: "First",
							mediaId: "m1",
							startTime: tick(1.5),
							duration: tick(3),
							trimStart: tick(0),
							trimEnd: tick(0),
							params: {},
						},
					],
				},
				overlay: [
					{
						id: "ov1",
						type: "video",
						name: "Overlay",
						muted: false,
						hidden: false,
						elements: [
							{
								id: "img0",
								type: "image",
								name: "Title",
								mediaId: "m0",
								startTime: tick(1.5),
								duration: tick(2),
								trimStart: tick(0),
								trimEnd: tick(0),
								params: {},
							},
						],
					},
				],
				audio: [],
			},
		});

		expect(window).toEqual({
			type: "video",
			startTime: 1.5,
			duration: 3,
		});
	});

	it("prioritizes CORS-friendly MP4 proxy/CDN video URLs and ignores non-video assets", () => {
		const urls = getFirstVideoUrlCandidates({
			records: [
				{
					mediaType: "audio",
					filename: "music.mp3",
					cdnUrl: "https://cdn.example.com/music.mp3",
				},
				{
					mediaType: "video",
					cdnUrl: "https://simple-cut-162.b-cdn.net/projects/p1/media/raw-no-ext",
					proxyUrl: "https://simple-cut-162.b-cdn.net/projects/p1/media/proxy_480p.mp4",
				},
			],
		});

		expect(urls[0]).toBe(
			"https://simple-cut-162.b-cdn.net/projects/p1/media/proxy_480p.mp4",
		);
		expect(urls).not.toContain("https://cdn.example.com/music.mp3");
	});
});
