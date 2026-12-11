"use client";

import { useEffect, useRef } from "react";
import { useGeminiChatStore } from "@/gemini/chat-store";
import {
	buildDiamondLattice,
	shouldShowAiEditingEffect,
} from "@/preview/ai-shimmer-math";
import { usePreviewViewport } from "./preview-viewport";

export function AiDiamondShimmerCanvas({
	width,
	height,
	stepPx = 24,
}: {
	width: number;
	height: number;
	stepPx?: number;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || width <= 0 || height <= 0) return;

		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		let rafId = 0;
		const startMs = performance.now();

		const drawFrame = (nowMs: number) => {
			const dpr = window.devicePixelRatio || 1;
			const targetW = Math.max(1, Math.round(width * dpr));
			const targetH = Math.max(1, Math.round(height * dpr));
			if (canvas.width !== targetW || canvas.height !== targetH) {
				canvas.width = targetW;
				canvas.height = targetH;
			}

			ctx.save();
			ctx.scale(dpr, dpr);
			ctx.clearRect(0, 0, width, height);

			// Subtle dark scrim so bright diamond sparkles read clearly over bright video frames
			ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
			ctx.fillRect(0, 0, width, height);

			const elapsedSeconds = (nowMs - startMs) / 1000;
			const cells = buildDiamondLattice({
				width,
				height,
				elapsedSeconds,
				stepPx,
			});

			for (const cell of cells) {
				const r = cell.halfSize;
				ctx.beginPath();
				ctx.moveTo(cell.x, cell.y - r);
				ctx.lineTo(cell.x + r, cell.y);
				ctx.lineTo(cell.x, cell.y + r);
				ctx.lineTo(cell.x - r, cell.y);
				ctx.closePath();
				ctx.fillStyle = `rgba(255, 255, 255, ${cell.alpha.toFixed(3)})`;
				ctx.fill();
			}

			ctx.restore();
			rafId = requestAnimationFrame(drawFrame);
		};

		rafId = requestAnimationFrame(drawFrame);
		return () => cancelAnimationFrame(rafId);
	}, [width, height, stepPx]);

	return (
		<canvas
			ref={canvasRef}
			style={{ width, height }}
			className="pointer-events-none block size-full"
		/>
	);
}

/**
 * Renders the sweeping white diamond-matrix + blue bounding handles over the
 * active scene whenever Gemini AI is editing, restyling, captioning, or
 * generating within the scene.
 */
export function AiSceneEditingOverlay() {
	const viewport = usePreviewViewport();
	const isGenerating = useGeminiChatStore((state) => state.isGenerating);
	const isCapturingTarget = useGeminiChatStore(
		(state) => state.isCapturingTarget,
	);
	const hasActiveModelMessage = useGeminiChatStore((state) =>
		state.messages.some(
			(msg) =>
				msg.role === "model" &&
				(msg.status === "pending" || msg.status === "streaming"),
		),
	);

	const active = shouldShowAiEditingEffect({
		isGenerating,
		isCapturingTarget,
		hasActiveModelMessage,
	});

	if (!active || viewport.sceneWidth <= 0 || viewport.sceneHeight <= 0) {
		return null;
	}

	return (
		<div
			data-testid="ai-scene-editing-overlay"
			aria-hidden="true"
			className="pointer-events-none absolute z-30"
			style={{
				left: viewport.sceneLeft,
				top: viewport.sceneTop,
				width: viewport.sceneWidth,
				height: viewport.sceneHeight,
			}}
		>
			{/* Inner clipped animated diamond sparkle sweep */}
			<div className="relative size-full overflow-hidden">
				<AiDiamondShimmerCanvas
					width={viewport.sceneWidth}
					height={viewport.sceneHeight}
					stepPx={24}
				/>
			</div>

			{/* Crisp Blue Selection Frame + Corner Circles & Edge Pill Handles */}
			<div className="absolute inset-0 border-2 border-[#1b87ff]">
				<span className="absolute -top-1.5 -left-1.5 size-2.5 rounded-full border-[1.5px] border-[#1b87ff] bg-white shadow-xs" />
				<span className="absolute -top-1.5 -right-1.5 size-2.5 rounded-full border-[1.5px] border-[#1b87ff] bg-white shadow-xs" />
				<span className="absolute -bottom-1.5 -left-1.5 size-2.5 rounded-full border-[1.5px] border-[#1b87ff] bg-white shadow-xs" />
				<span className="absolute -right-1.5 -bottom-1.5 size-2.5 rounded-full border-[1.5px] border-[#1b87ff] bg-white shadow-xs" />

				{/* Edge Pill Handles */}
				<span className="absolute top-1/2 -left-[5px] h-5 w-2 -translate-y-1/2 rounded-full border-[1.5px] border-[#1b87ff] bg-white shadow-xs" />
				<span className="absolute top-1/2 -right-[5px] h-5 w-2 -translate-y-1/2 rounded-full border-[1.5px] border-[#1b87ff] bg-white shadow-xs" />
				<span className="absolute -bottom-[5px] left-1/2 h-2 w-5 -translate-x-1/2 rounded-full border-[1.5px] border-[#1b87ff] bg-white shadow-xs" />
			</div>
		</div>
	);
}
