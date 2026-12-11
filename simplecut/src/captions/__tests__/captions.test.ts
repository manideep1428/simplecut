import { describe, expect, it } from "bun:test";
import { isCaptionStylePrompt } from "../ai-actions";
import { resolveEffectiveCaptionStyle } from "../canvas-render";
import { CAPTION_FONTS } from "../fonts";
import { DEFAULT_CAPTION_STYLE, CAPTION_PRESETS, getCaptionPresetById } from "../presets";
import { groupTranscriptWords } from "../grouping";
import {
	isCaptionOrSubtitleTrack,
	normalizeSubtitleCues,
} from "@/subtitles/caption-track-utils";
import type { TimelineTrack } from "@/timeline/types";
import type { TranscriptWord } from "../types";

const SAMPLE_WORDS: TranscriptWord[] = [
	{ id: "w1", text: "Hello", start: 0.0, end: 0.35 },
	{ id: "w2", text: "world.", start: 0.36, end: 0.75 },
	{ id: "w3", text: "This", start: 0.85, end: 1.05 },
	{ id: "w4", text: "is", start: 1.06, end: 1.2 },
	{ id: "w5", text: "fast", start: 1.21, end: 1.55 },
	{ id: "w6", text: "speech", start: 2.5, end: 2.9 }, // long pause before w6
	{ id: "w7", text: "captions", start: 2.92, end: 3.4 },
];

describe("Captions Feature (Grouping, Presets, Fonts, AI Detection)", () => {
	it("groups words respecting wordsPerCaption, sentence endings, and long pauses", () => {
		const chunks3 = groupTranscriptWords({
			words: SAMPLE_WORDS,
			wordsPerCaption: 3,
		});
		// Chunk 1 breaks early at "world." sentence end -> 2 words
		expect(chunks3[0]?.text).toBe("Hello world.");
		// Chunk 2 breaks early before "speech" due to 0.95s pause -> "This is fast"
		expect(chunks3[1]?.text).toBe("This is fast");
		// Chunk 3 -> "speech captions"
		expect(chunks3[2]?.text).toBe("speech captions");

		// Regrouping with wordsPerCaption=2 never alters underlying SAMPLE_WORDS
		const chunks2 = groupTranscriptWords({
			words: SAMPLE_WORDS,
			wordsPerCaption: 2,
		});
		expect(chunks2.map((c) => c.text)).toEqual([
			"Hello world.",
			"This is",
			"fast",
			"speech captions",
		]);
		expect(SAMPLE_WORDS[0]?.start).toBe(0.0);
		expect(SAMPLE_WORDS[6]?.end).toBe(3.4);
	});

	it("ships all 7 required presets as plain data and all commercial fonts", () => {
		const ids = CAPTION_PRESETS.map((p) => p.id);
		expect(ids).toEqual([
			"hormozi",
			"mrbeast",
			"karaoke",
			"tiktok-bounce",
			"neon",
			"minimal",
			"clean-subtitle",
		]);
		expect(getCaptionPresetById("Hormozi")?.style.highlightColor).toBe("#FACC15");
		expect(getCaptionPresetById("MrBeast")?.style.rotatingHighlightColors?.length).toBeGreaterThan(1);

		const fontFamilies = CAPTION_FONTS.map((f) => f.family);
		expect(fontFamilies).toContain("Anton");
		expect(fontFamilies).toContain("Montserrat");
		expect(fontFamilies).toContain("Bangers");
		expect(fontFamilies).toContain("Bebas Neue");
		expect(fontFamilies).toContain("Poppins");
		expect(fontFamilies).toContain("Inter");
		expect(fontFamilies).toContain("Roboto");
	});

	it("distinguishes AI caption style requests from transcription generation requests", () => {
		expect(isCaptionStylePrompt("make it bigger and yellow")).toBe(true);
		expect(isCaptionStylePrompt("can captions clors")).toBe(true);
		expect(isCaptionStylePrompt("show only two words at a time")).toBe(true);
		expect(isCaptionStylePrompt("use the Hormozi style")).toBe(true);
		expect(isCaptionStylePrompt("move the captions to the top")).toBe(true);
		expect(isCaptionStylePrompt("generate captions for my video")).toBe(false);
	});

	it("normalizes overlapping cues and identifies caption tracks without affecting user text tracks", () => {
		const normalized = normalizeSubtitleCues([
			{ startTime: 2.0, duration: 1.5, text: "Second line" },
			{ startTime: 0.0, duration: 2.5, text: "First line" },
			{ startTime: 5.0, duration: 1.0, text: "   " },
		]);
		expect(normalized).toHaveLength(2);
		expect(normalized[0]?.text).toBe("First line");
		expect(normalized[0]?.startTime).toBe(0);
		expect(normalized[0]?.duration).toBe(2.0);
		expect(normalized[1]?.startTime).toBe(2.0);

		const captionTrack = {
			id: "cap_t1",
			name: "Captions",
			type: "text",
			elements: [],
			hidden: false,
		} as unknown as TimelineTrack;
		const legacyCaptionTrack = {
			id: "txt_legacy",
			name: "Text track",
			type: "text",
			elements: [{ type: "text", name: "Caption 1" }],
			hidden: false,
		} as unknown as TimelineTrack;
		const userTitleTrack = {
			id: "txt_title",
			name: "Title",
			type: "text",
			elements: [{ type: "text", name: "My Custom Title" }],
			hidden: false,
		} as unknown as TimelineTrack;

		expect(isCaptionOrSubtitleTrack(captionTrack)).toBe(true);
		expect(isCaptionOrSubtitleTrack(legacyCaptionTrack)).toBe(true);
		expect(isCaptionOrSubtitleTrack(userTitleTrack)).toBe(false);
	});

	it("applies chunk-level fontFamily overrides and multiColorWords in resolveEffectiveCaptionStyle", () => {
		expect(isCaptionStylePrompt("multiple colors")).toBe(true);
		expect(isCaptionStylePrompt("use multiple clors on captions")).toBe(true);
		expect(isCaptionStylePrompt("rainbow captions")).toBe(true);
		expect(isCaptionStylePrompt("make podcast captions")).toBe(true);
		expect(isCaptionStylePrompt("use aesthetic scrapbook caption style")).toBe(true);
		expect(isCaptionStylePrompt("cinematic storytelling subtitles")).toBe(true);

		const resolved = resolveEffectiveCaptionStyle({
			style: { ...DEFAULT_CAPTION_STYLE, fontFamily: "Montserrat" },
			override: {
				fontFamily: "Pacifico",
				multiColorWords: true,
				rotatingHighlightColors: ["#EF4444", "#22C55E", "#3B82F6"],
			},
			chunkIndex: 1,
		});
		expect(resolved.fontFamily).toBe("Pacifico");
		expect(resolved.multiColorWords).toBe(true);
		expect(resolved.rotatingHighlightColors).toEqual(["#EF4444", "#22C55E", "#3B82F6"]);
		expect(resolved.resolvedHighlightColor).toBe("#22C55E");
	});
});
