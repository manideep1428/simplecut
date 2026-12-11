import { describe, expect, it } from "bun:test";
import {
	buildOpenverseSearchUrl,
	normalizeOpenverseApiPayload,
	validateOpenverseAudioStreamUrl,
} from "../openverse-normalize";

describe("Openverse audio normalization", () => {
	it("builds query URLs with documented Openverse params and defaults", () => {
		const url = buildOpenverseSearchUrl({
			q: "whoosh transition",
			source: "freesound",
			length: "shortest",
			licenseType: "commercial",
			page: 2,
			pageSize: 12,
		});
		const parsed = new URL(url);
		expect(parsed.origin).toBe("https://api.openverse.org");
		expect(parsed.pathname).toBe("/v1/audio/");
		expect(parsed.searchParams.get("q")).toBe("whoosh transition");
		expect(parsed.searchParams.get("source")).toBe("freesound");
		expect(parsed.searchParams.get("length")).toBe("shortest");
		expect(parsed.searchParams.get("license_type")).toBe("commercial");
		expect(parsed.searchParams.get("page")).toBe("2");
		expect(parsed.searchParams.get("page_size")).toBe("12");
		expect(parsed.searchParams.get("mature")).toBe("false");
	});

	it("converts Openverse millisecond durations and maps proxy + waveform URLs", () => {
		const normalized = normalizeOpenverseApiPayload(
			{
				result_count: 1,
				page_count: 1,
				page_size: 16,
				page: 1,
				results: [
					{
						id: "f1dc6045-7965-41de-87f8-4731d2583fd2",
						title: "Swosh swoosh whoosh air sound",
						url: "https://cdn.freesound.org/previews/60/60026_71257-lq.mp3",
						duration: 490,
						creator: "qubodup",
						license: "cc0",
						license_version: "1.0",
						source: "freesound",
						tags: [{ name: "whoosh" }, { name: "sfx" }],
						attribution: '"Swosh swoosh" by qubodup is marked with CC0 1.0.',
					},
				],
			},
			{ sourceFilter: "freesound" },
		);

		expect(normalized.results).toHaveLength(1);
		const item = normalized.results[0]!;
		expect(item.durationMs).toBe(490);
		expect(item.durationSeconds).toBe(0.49);
		expect(item.tags).toEqual(["whoosh", "sfx"]);
		expect(item.streamUrl).toBe(
			"/api/audio/openverse/stream?url=https%3A%2F%2Fcdn.freesound.org%2Fpreviews%2F60%2F60026_71257-lq.mp3",
		);
		expect(item.waveformUrl).toBe(
			"/api/audio/openverse/waveform/f1dc6045-7965-41de-87f8-4731d2583fd2",
		);
	});

	it("blocks localhost, private IP, and non-https URLs in stream validation", () => {
		expect(
			validateOpenverseAudioStreamUrl("https://cdn.freesound.org/previews/a.mp3")?.hostname,
		).toBe("cdn.freesound.org");
		expect(validateOpenverseAudioStreamUrl("http://cdn.freesound.org/a.mp3")).toBeNull();
		expect(validateOpenverseAudioStreamUrl("https://localhost:3001/a.mp3")).toBeNull();
		expect(validateOpenverseAudioStreamUrl("https://127.0.0.1/a.mp3")).toBeNull();
		expect(validateOpenverseAudioStreamUrl("https://192.168.1.10/a.mp3")).toBeNull();
	});
});
