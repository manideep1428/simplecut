import { describe, expect, test } from "bun:test";
import {
	buildDiamondLattice,
	computeSparkleSpotlights,
	shouldShowAiEditingEffect,
} from "../ai-shimmer-math";

describe("AI Scene Editing Diamond Shimmer Effect", () => {
	test("activates when AI is generating, capturing target, or streaming a reply", () => {
		expect(
			shouldShowAiEditingEffect({
				isGenerating: false,
				isCapturingTarget: false,
				hasActiveModelMessage: false,
			}),
		).toBe(false);

		expect(
			shouldShowAiEditingEffect({
				isGenerating: true,
			}),
		).toBe(true);

		expect(
			shouldShowAiEditingEffect({
				isGenerating: false,
				hasActiveModelMessage: true,
			}),
		).toBe(true);
	});

	test("moves spotlight patches across time and illuminates bounded diamond lattice cells", () => {
		const spotsT0 = computeSparkleSpotlights({
			width: 640,
			height: 360,
			elapsedSeconds: 0,
		});
		const spotsT2 = computeSparkleSpotlights({
			width: 640,
			height: 360,
			elapsedSeconds: 2.0,
		});

		expect(spotsT0.length).toBe(3);
		expect(spotsT0[0].x).not.toBeCloseTo(spotsT2[0].x, 1);

		const cells = buildDiamondLattice({
			width: 640,
			height: 360,
			elapsedSeconds: 1.2,
			stepPx: 24,
		});
		expect(cells.length).toBeGreaterThan(10);
		for (const cell of cells) {
			expect(cell.intensity).toBeGreaterThan(0);
			expect(cell.intensity).toBeLessThanOrEqual(1);
			expect(cell.halfSize).toBeGreaterThan(1);
			expect(cell.alpha).toBeGreaterThan(0.1);
		}
	});
});
