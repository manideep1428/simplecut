import { describe, expect, test } from "bun:test";
import { PREVIEW_ASPECT_RATIO_PRESETS } from "@/canvas/sizes";
import { dimensionToAspectRatio } from "@/utils/geometry";

describe("Preview Fit Aspect Ratio Presets", () => {
	test("includes 9:16, 16:9, 1:1, and 4:3 with matching dimensions", () => {
		const labels = PREVIEW_ASPECT_RATIO_PRESETS.map((p) => p.label);
		expect(labels).toEqual(["9:16", "16:9", "1:1", "4:3"]);

		for (const preset of PREVIEW_ASPECT_RATIO_PRESETS) {
			expect(dimensionToAspectRatio(preset.canvasSize)).toBe(preset.label);
		}
	});
});
