import { describe, expect, it } from "bun:test";
import { getBuiltInElementParams } from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import {
	aggregateParamValue,
	buildBatchParamUpdates,
	classifySelection,
	resolveDefaultMultiTab,
} from "../multi-selection";

const mockVideo = (id: string, opacity = 1): TimelineElement =>
	({
		id,
		type: "video",
		name: `Video ${id}`,
		mediaId: "m1",
		startTime: 0,
		duration: 5000,
		trimStart: 0,
		trimEnd: 0,
		params: {
			opacity,
			"transform.positionX": 0,
			"transform.positionY": 0,
			"transform.scaleX": 1,
			"transform.scaleY": 1,
			"transform.rotate": 0,
			blendMode: "normal",
			volume: 1,
			muted: false,
		},
	}) as unknown as TimelineElement;

const mockText = (
	id: string,
	fontFamily: string,
	x = 0,
	captionChunkId?: string,
): TimelineElement =>
	({
		id,
		type: "text",
		name: `Text ${id}`,
		captionChunkId,
		startTime: 0,
		duration: 3000,
		trimStart: 0,
		trimEnd: 0,
		params: {
			content: "Sample",
			fontFamily,
			fontSize: 15,
			color: "#ffffff",
			"transform.positionX": x,
			"transform.positionY": 0,
			"transform.scaleX": 1,
			"transform.scaleY": 1,
			"transform.rotate": 0,
			opacity: 1,
		},
	}) as unknown as TimelineElement;

describe("Properties Panel Multi-Selection Helper", () => {
	it("prioritizes media controls first when video/image is mixed with captions/text", () => {
		const classified = classifySelection({
			elementsWithTracks: [
				{ track: { id: "t1" }, element: mockText("c1", "Anton", 0, "chunk1") },
				{ track: { id: "t2" }, element: mockVideo("v1") },
			],
			mediaAssets: [],
		});
		expect(classified.hasMedia).toBe(true);
		expect(classified.hasText).toBe(true);
		expect(classified.hasCaptions).toBe(true);
		expect(classified.summaryLabel).toBe("2 selected · 1 Video, 1 Caption");
		expect(resolveDefaultMultiTab({ classified })).toBe("transform");
	});

	it("defaults to text tab when only text/captions are selected", () => {
		const classified = classifySelection({
			elementsWithTracks: [
				{ track: { id: "t1" }, element: mockText("c1", "Anton", 0, "chunk1") },
				{ track: { id: "t1" }, element: mockText("c2", "Bangers", 10, "chunk2") },
			],
			mediaAssets: [],
		});
		expect(classified.hasMedia).toBe(false);
		expect(classified.hasCaptions).toBe(true);
		expect(resolveDefaultMultiTab({ classified })).toBe("text");
	});

	it("detects mixed fonts and builds atomic batch font updates", () => {
		const targets = [
			{ trackId: "t1", element: mockText("c1", "Anton", 0, "chunk1") },
			{ trackId: "t1", element: mockText("c2", "Bangers", 20, "chunk2") },
		];
		const fontParam = getBuiltInElementParams({ type: "text" }).find(
			(p) => p.key === "fontFamily",
		)!;
		const agg = aggregateParamValue({ targets, param: fontParam });
		expect(agg.isMixed).toBe(true);
		expect(agg.value).toBe("Anton");

		const batch = buildBatchParamUpdates({
			targets,
			param: fontParam,
			nextValue: "Pacifico",
			anchorValue: agg.value,
			isMixed: agg.isMixed,
		});
		expect(batch).toHaveLength(2);
		expect(batch[0]?.updates.params?.fontFamily).toBe("Pacifico");
		expect(batch[1]?.updates.params?.fontFamily).toBe("Pacifico");
	});

	it("applies relative delta on mixed position X while using absolute value on uniform fields", () => {
		const targets = [
			{ trackId: "t1", element: mockText("c1", "Anton", 10) },
			{ trackId: "t1", element: mockText("c2", "Anton", 50) },
		];
		const posX = getBuiltInElementParams({ type: "text" }).find(
			(p) => p.key === "transform.positionX",
		)!;
		const agg = aggregateParamValue({ targets, param: posX });
		expect(agg.isMixed).toBe(true);
		expect(agg.value).toBe(10);

		const shifted = buildBatchParamUpdates({
			targets,
			param: posX,
			nextValue: 30, // +20 shift from anchor 10
			anchorValue: agg.value,
			isMixed: agg.isMixed,
		});
		expect(shifted[0]?.updates.params?.["transform.positionX"]).toBe(30);
		expect(shifted[1]?.updates.params?.["transform.positionX"]).toBe(70);
	});
});
