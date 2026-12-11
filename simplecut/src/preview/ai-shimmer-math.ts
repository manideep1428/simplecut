export interface SparkleSpotlight {
	x: number;
	y: number;
	radius: number;
}

export interface DiamondCell {
	x: number;
	y: number;
	intensity: number;
	halfSize: number;
	alpha: number;
}

export function shouldShowAiEditingEffect({
	isGenerating,
	isCapturingTarget = false,
	hasActiveModelMessage = false,
}: {
	isGenerating: boolean;
	isCapturingTarget?: boolean;
	hasActiveModelMessage?: boolean;
}): boolean {
	return Boolean(isGenerating || isCapturingTarget || hasActiveModelMessage);
}

/**
 * Generates drifting spotlight regions inside `(width, height)` that sweep
 * organically across the scene, matching the moving diamond cluster zones.
 */
export function computeSparkleSpotlights({
	width,
	height,
	elapsedSeconds,
}: {
	width: number;
	height: number;
	elapsedSeconds: number;
}): SparkleSpotlight[] {
	const baseRadius = Math.max(48, Math.min(width, height) * 0.34);
	const t = elapsedSeconds;

	return [
		{
			x: width * (0.5 + 0.34 * Math.sin(t * 0.85)),
			y: height * (0.28 + 0.22 * Math.cos(t * 0.68)),
			radius: baseRadius * 0.95,
		},
		{
			x: width * (0.34 + 0.36 * Math.cos(t * 0.62 + 2.1)),
			y: height * (0.72 + 0.2 * Math.sin(t * 0.92 + 1.1)),
			radius: baseRadius * 0.9,
		},
		{
			x: width * (0.72 + 0.22 * Math.sin(t * 1.1 + 4.0)),
			y: height * (0.52 + 0.28 * Math.cos(t * 0.77 + 2.7)),
			radius: baseRadius * 0.72,
		},
	];
}

export function evaluateSparkleIntensityAtPoint({
	x,
	y,
	spotlights,
	elapsedSeconds,
}: {
	x: number;
	y: number;
	spotlights: SparkleSpotlight[];
	elapsedSeconds: number;
}): number {
	let peak = 0;
	for (const spot of spotlights) {
		const dx = x - spot.x;
		const dy = y - spot.y;
		const dist = Math.hypot(dx, dy);
		if (dist >= spot.radius) continue;
		const normalized = 1 - dist / spot.radius;
		const smooth = normalized * normalized * (3 - 2 * normalized);
		if (smooth > peak) peak = smooth;
	}
	if (peak <= 0.04) return 0;

	// Subtle per-cell organic twinkle so diamonds gently breathe inside spotlights
	const cellSeed = Math.sin(x * 0.13 + y * 0.19) * 43758.5453;
	const phase = (cellSeed - Math.floor(cellSeed)) * Math.PI * 2;
	const twinkle = 0.78 + 0.22 * Math.sin(elapsedSeconds * 3.4 + phase);

	return Math.max(0, Math.min(1, peak * twinkle));
}

export function buildDiamondLattice({
	width,
	height,
	elapsedSeconds,
	stepPx = 24,
}: {
	width: number;
	height: number;
	elapsedSeconds: number;
	stepPx?: number;
}): DiamondCell[] {
	if (width <= 0 || height <= 0 || stepPx <= 0) return [];
	const spotlights = computeSparkleSpotlights({
		width,
		height,
		elapsedSeconds,
	});
	const cells: DiamondCell[] = [];
	const offsetX = (width % stepPx) * 0.5 || stepPx * 0.5;
	const offsetY = (height % stepPx) * 0.5 || stepPx * 0.5;

	for (let y = offsetY; y < height - 4; y += stepPx) {
		for (let x = offsetX; x < width - 4; x += stepPx) {
			const intensity = evaluateSparkleIntensityAtPoint({
				x,
				y,
				spotlights,
				elapsedSeconds,
			});
			if (intensity <= 0.04) continue;
			cells.push({
				x,
				y,
				intensity,
				halfSize: 1.1 + intensity * 2.5,
				alpha: Math.min(0.96, 0.12 + intensity * 0.88),
			});
		}
	}

	return cells;
}
