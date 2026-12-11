import { clamp } from "@/utils/math";
import type {
	CaptionChunk,
	CaptionChunkOverride,
	CaptionStyle,
	TranscriptWord,
} from "./types";

export const DEFAULT_MULTI_COLOR_PALETTE: readonly string[] = [
	"#FACC15",
	"#22C55E",
	"#38BDF8",
	"#FB7185",
	"#A855F7",
];

export interface ResolvedCaptionStyle extends CaptionStyle {
	resolvedHighlightColor: string;
}

export function resolveEffectiveCaptionStyle({
	style,
	override,
	chunkIndex,
}: {
	style: CaptionStyle;
	override?: CaptionChunkOverride;
	chunkIndex: number;
}): ResolvedCaptionStyle {
	const palette =
		override?.rotatingHighlightColors && override.rotatingHighlightColors.length > 0
			? override.rotatingHighlightColors
			: style.rotatingHighlightColors;
	const baseHighlight =
		override?.highlightColor ??
		(palette && palette.length > 0
			? palette[chunkIndex % palette.length]!
			: style.highlightColor);

	return {
		...style,
		...(override?.fontFamily !== undefined ? { fontFamily: override.fontFamily } : {}),
		...(override?.textColor !== undefined ? { textColor: override.textColor } : {}),
		...(override?.rotatingHighlightColors !== undefined
			? { rotatingHighlightColors: override.rotatingHighlightColors }
			: {}),
		...(override?.multiColorWords !== undefined
			? { multiColorWords: override.multiColorWords }
			: {}),
		...(override?.outlineColor !== undefined
			? { outlineColor: override.outlineColor }
			: {}),
		...(override?.position !== undefined ? { position: override.position } : {}),
		...(override?.fontSize !== undefined ? { fontSize: override.fontSize } : {}),
		...(override?.maxWidth !== undefined ? { maxWidth: override.maxWidth } : {}),
		...(override?.alignment !== undefined ? { alignment: override.alignment } : {}),
		highlightColor: baseHighlight,
		resolvedHighlightColor: baseHighlight,
	};
}

interface PositionedWord {
	word: TranscriptWord;
	displayText: string;
	x: number;
	y: number;
	width: number;
	isActive: boolean;
	sweepProgress: number;
}

export interface MeasuredCaptionLayout {
	words: PositionedWord[];
	fontString: string;
	fontSizePx: number;
	lineHeightPx: number;
	outlinePx: number;
	centerX: number;
	centerY: number;
	boxLeft: number;
	boxTop: number;
	boxWidth: number;
	boxHeight: number;
}

function easeOutBack(t: number): number {
	const c1 = 1.70158;
	const c3 = c1 + 1;
	return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function computeAnimationTransform({
	animation,
	elapsed,
}: {
	animation: CaptionStyle["animation"];
	elapsed: number;
}): { alpha: number; scale: number; offsetYRatio: number } {
	if (animation === "none") {
		return { alpha: 1, scale: 1, offsetYRatio: 0 };
	}

	if (animation === "fade") {
		const alpha = clamp({ value: elapsed / 0.14, min: 0, max: 1 });
		return { alpha, scale: 1, offsetYRatio: 0 };
	}

	if (animation === "pop") {
		const p = clamp({ value: elapsed / 0.16, min: 0, max: 1 });
		const scale = 0.78 + 0.22 * easeOutBack(p);
		return { alpha: clamp({ value: p * 2.5, min: 0, max: 1 }), scale, offsetYRatio: 0 };
	}

	if (animation === "bounce") {
		const p = clamp({ value: elapsed / 0.26, min: 0, max: 1 });
		const damped =
			p < 1
				? 1 - Math.exp(-7 * p) * Math.cos(14 * p) * 0.42
				: 1;
		return {
			alpha: clamp({ value: p * 3, min: 0, max: 1 }),
			scale: Math.max(0.65, damped),
			offsetYRatio: (1 - damped) * 0.25,
		};
	}

	// slide-up
	const p = clamp({ value: elapsed / 0.18, min: 0, max: 1 });
	const eased = 1 - Math.pow(1 - p, 3);
	return {
		alpha: eased,
		scale: 1,
		offsetYRatio: (1 - eased) * 0.45,
	};
}

export function measureCaptionLayout({
	ctx,
	words,
	style,
	canvasWidth,
	canvasHeight,
	currentTime,
}: {
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	words: TranscriptWord[];
	style: ResolvedCaptionStyle;
	canvasWidth: number;
	canvasHeight: number;
	currentTime: number;
}): MeasuredCaptionLayout {
	const fontSizePx = Math.max(12, (style.fontSize / 100) * canvasHeight);
	const lineHeightPx = fontSizePx * 1.24;
	const outlinePx = (style.outlineWidth / 100) * fontSizePx * 1.15;
	const quotedFont = `"${style.fontFamily.replace(/"/g, '\\"')}"`;
	const fontString = `${style.fontWeight} ${fontSizePx}px ${quotedFont}, sans-serif`;

	ctx.save();
	ctx.font = fontString;

	const maxLineWidth = Math.max(80, style.maxWidth * canvasWidth);
	const spaceWidth = ctx.measureText(" ").width;

	const lines: Array<{
		items: Array<{
			word: TranscriptWord;
			displayText: string;
			width: number;
		}>;
		totalWidth: number;
	}> = [];

	let currentLineItems: Array<{
		word: TranscriptWord;
		displayText: string;
		width: number;
	}> = [];
	let currentWidth = 0;

	for (const word of words) {
		const displayText = style.uppercase ? word.text.toUpperCase() : word.text;
		const width = ctx.measureText(displayText).width;
		const addedWidth =
			currentLineItems.length === 0 ? width : spaceWidth + width;

		if (
			currentLineItems.length > 0 &&
			currentWidth + addedWidth > maxLineWidth
		) {
			lines.push({ items: currentLineItems, totalWidth: currentWidth });
			currentLineItems = [{ word, displayText, width }];
			currentWidth = width;
		} else {
			currentLineItems.push({ word, displayText, width });
			currentWidth += addedWidth;
		}
	}

	if (currentLineItems.length > 0) {
		lines.push({ items: currentLineItems, totalWidth: currentWidth });
	}

	ctx.restore();

	const totalBlockHeight = Math.max(lineHeightPx, lines.length * lineHeightPx);
	const maxMeasuredLineWidth = lines.reduce(
		(acc, line) => Math.max(acc, line.totalWidth),
		0,
	);

	const centerX = clamp({ value: style.position.x, min: 0.04, max: 0.96 }) * canvasWidth;
	const centerY = clamp({ value: style.position.y, min: 0.04, max: 0.96 }) * canvasHeight;

	const padX = style.backgroundBox.enabled
		? (style.backgroundBox.paddingX / 100) * fontSizePx * 2.2
		: outlinePx * 0.6 + fontSizePx * 0.25;
	const padY = style.backgroundBox.enabled
		? (style.backgroundBox.paddingY / 100) * fontSizePx * 2.0
		: outlinePx * 0.5 + fontSizePx * 0.16;

	const boxWidth = maxMeasuredLineWidth + padX * 2;
	const boxHeight = totalBlockHeight + padY * 2;
	const boxLeft =
		style.alignment === "left"
			? centerX - maxMeasuredLineWidth / 2 - padX
			: style.alignment === "right"
				? centerX + maxMeasuredLineWidth / 2 + padX - boxWidth
				: centerX - boxWidth / 2;
	const boxTop = centerY - boxHeight / 2;

	const positionedWords: PositionedWord[] = [];

	for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
		const line = lines[lineIdx]!;
		const lineY =
			centerY -
			totalBlockHeight / 2 +
			lineIdx * lineHeightPx +
			lineHeightPx / 2;

		let cursorX: number;
		if (style.alignment === "left") {
			cursorX = centerX - maxMeasuredLineWidth / 2;
		} else if (style.alignment === "right") {
			cursorX = centerX + maxMeasuredLineWidth / 2 - line.totalWidth;
		} else {
			cursorX = centerX - line.totalWidth / 2;
		}

		for (const item of line.items) {
			const wordStart = item.word.start;
			const wordEnd = Math.max(wordStart + 0.05, item.word.end);
			const isActive = currentTime >= wordStart && currentTime <= wordEnd;
			const sweepProgress = clamp({
				value: (currentTime - wordStart) / (wordEnd - wordStart),
				min: 0,
				max: 1,
			});

			positionedWords.push({
				word: item.word,
				displayText: item.displayText,
				x: cursorX,
				y: lineY,
				width: item.width,
				isActive,
				sweepProgress,
			});

			cursorX += item.width + spaceWidth;
		}
	}

	return {
		words: positionedWords,
		fontString,
		fontSizePx,
		lineHeightPx,
		outlinePx,
		centerX,
		centerY,
		boxLeft,
		boxTop,
		boxWidth,
		boxHeight,
	};
}

/**
 * Renders a caption chunk + style onto a 2D canvas context. Used identically by
 * both the live browser preview compositor and WebCodecs export renderer.
 */
export function renderCaptionToContext({
	ctx,
	chunk,
	style,
	override,
	canvasWidth,
	canvasHeight,
	currentTime,
	chunkStartTime,
	opacity = 1,
	transformOffset = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotate: 0 },
}: {
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	chunk: CaptionChunk;
	style: CaptionStyle;
	override?: CaptionChunkOverride;
	canvasWidth: number;
	canvasHeight: number;
	currentTime: number;
	chunkStartTime?: number;
	opacity?: number;
	transformOffset?: {
		x: number;
		y: number;
		scaleX: number;
		scaleY: number;
		rotate: number;
	};
}): void {
	if (chunk.words.length === 0) return;

	const effectiveStyle = resolveEffectiveCaptionStyle({
		style,
		override,
		chunkIndex: chunk.index,
	});
	const layout = measureCaptionLayout({
		ctx,
		words: chunk.words,
		style: effectiveStyle,
		canvasWidth,
		canvasHeight,
		currentTime,
	});

	const elapsed = Math.max(0, currentTime - (chunkStartTime ?? chunk.startTime));
	const anim = computeAnimationTransform({
		animation: effectiveStyle.animation,
		elapsed,
	});

	const finalAlpha = clamp({ value: opacity * anim.alpha, min: 0, max: 1 });
	if (finalAlpha <= 0.001) return;

	ctx.save();
	ctx.globalAlpha = finalAlpha;

	// Apply element transform + animation scale/offset around the caption center
	ctx.translate(
		layout.centerX + transformOffset.x,
		layout.centerY + transformOffset.y + anim.offsetYRatio * layout.fontSizePx,
	);
	if (transformOffset.rotate) {
		ctx.rotate((transformOffset.rotate * Math.PI) / 180);
	}
	ctx.scale(
		transformOffset.scaleX * anim.scale,
		transformOffset.scaleY * anim.scale,
	);
	ctx.translate(-layout.centerX, -layout.centerY);

	// 1. Background Box
	if (effectiveStyle.backgroundBox.enabled) {
		const radius = Math.min(
			(effectiveStyle.backgroundBox.cornerRadius / 100) *
				Math.min(layout.boxWidth, layout.boxHeight) *
				1.2,
			Math.min(layout.boxWidth, layout.boxHeight) / 2,
		);
		ctx.save();
		ctx.fillStyle = effectiveStyle.backgroundBox.color;
		ctx.beginPath();
		ctx.roundRect(
			layout.boxLeft,
			layout.boxTop,
			layout.boxWidth,
			layout.boxHeight,
			radius,
		);
		ctx.fill();
		ctx.restore();
	}

	ctx.font = layout.fontString;
	ctx.textAlign = "left";
	ctx.textBaseline = "middle";
	ctx.lineJoin = "round";
	ctx.lineCap = "round";

	const scaleFactor = canvasHeight / 1080;
	const activePalette =
		effectiveStyle.rotatingHighlightColors &&
		effectiveStyle.rotatingHighlightColors.length > 0
			? effectiveStyle.rotatingHighlightColors
			: DEFAULT_MULTI_COLOR_PALETTE;

	for (let wordIdx = 0; wordIdx < layout.words.length; wordIdx++) {
		const pw = layout.words[wordIdx]!;
		const wordPaletteColor =
			activePalette[(chunk.index + wordIdx) % activePalette.length] ??
			effectiveStyle.resolvedHighlightColor;
		const wordBoost =
			effectiveStyle.highlightMode === "active-word" &&
			pw.isActive &&
			(effectiveStyle.animation === "pop" || effectiveStyle.animation === "bounce")
				? 1.08
				: 1;

		ctx.save();
		if (wordBoost !== 1) {
			const wx = pw.x + pw.width / 2;
			const wy = pw.y;
			ctx.translate(wx, wy);
			ctx.scale(wordBoost, wordBoost);
			ctx.translate(-wx, -wy);
		}

		// 2. Shadow
		if (effectiveStyle.shadow.enabled) {
			ctx.shadowColor = effectiveStyle.shadow.color;
			ctx.shadowBlur = effectiveStyle.shadow.blur * scaleFactor;
			ctx.shadowOffsetX = effectiveStyle.shadow.offsetX * scaleFactor;
			ctx.shadowOffsetY = effectiveStyle.shadow.offsetY * scaleFactor;
		} else {
			ctx.shadowColor = "transparent";
			ctx.shadowBlur = 0;
		}

		// 3. Outline
		if (layout.outlinePx > 0.25) {
			ctx.strokeStyle = effectiveStyle.outlineColor;
			ctx.lineWidth = layout.outlinePx;
			ctx.strokeText(pw.displayText, pw.x, pw.y);
		}

		// Reset shadow before fill so fill doesn't double-blur
		ctx.shadowColor = "transparent";
		ctx.shadowBlur = 0;

		// 4. Fill / Highlight
		if (effectiveStyle.highlightMode === "karaoke-sweep") {
			// Base text
			ctx.fillStyle = effectiveStyle.textColor;
			ctx.fillText(pw.displayText, pw.x, pw.y);

			// Progressive swept fill clipped to word progress
			if (pw.sweepProgress > 0) {
				ctx.save();
				ctx.beginPath();
				ctx.rect(
					pw.x - 2,
					pw.y - layout.lineHeightPx,
					(pw.width + 4) * pw.sweepProgress,
					layout.lineHeightPx * 2,
				);
				ctx.clip();
				ctx.fillStyle = effectiveStyle.multiColorWords
					? wordPaletteColor
					: effectiveStyle.resolvedHighlightColor;
				ctx.fillText(pw.displayText, pw.x, pw.y);
				ctx.restore();
			}
		} else if (
			effectiveStyle.highlightMode === "active-word" &&
			pw.isActive
		) {
			ctx.fillStyle = effectiveStyle.multiColorWords
				? wordPaletteColor
				: effectiveStyle.resolvedHighlightColor;
			ctx.fillText(pw.displayText, pw.x, pw.y);
		} else {
			ctx.fillStyle = effectiveStyle.multiColorWords
				? wordPaletteColor
				: effectiveStyle.textColor;
			ctx.fillText(pw.displayText, pw.x, pw.y);
		}

		ctx.restore();
	}

	ctx.restore();
}
