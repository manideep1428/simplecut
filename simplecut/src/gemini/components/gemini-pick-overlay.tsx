"use client";

import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { registerCanceller } from "@/editor/cancel-interaction";
import { useGeminiChatStore } from "@/gemini/chat-store";
import {
	findPickedElement,
	getEditableElementsAtPlayhead,
} from "@/gemini/edit/capture";
import { pickOnCanvas, stopPicking } from "@/gemini/edit/run-edit";
import { getCornerPosition, type ElementBounds } from "@/preview/element-bounds";
import { usePreviewViewport } from "@/preview/components/preview-viewport";

/** Screen pixels a press has to move before it becomes a box. */
const DRAG_THRESHOLD_PX = 5;

type Point = { x: number; y: number };

function useOverlayPoint() {
	const ref = useRef<HTMLDivElement>(null);
	const toLocal = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => {
		const rect = ref.current?.getBoundingClientRect();
		return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
	};
	return { ref, toLocal };
}

/**
 * Covers the preview while picking what to edit with AI. A click picks the
 * element under the cursor, a drag picks the area inside the box. Escape or
 * the toolbar button cancels.
 */
export function GeminiPickOverlay() {
	const isPicking = useGeminiChatStore((state) => state.isPicking);
	if (!isPicking) return null;
	return <PickSurface />;
}

function PickSurface() {
	const viewport = usePreviewViewport();
	const isCapturing = useGeminiChatStore((state) => state.isCapturingTarget);
	const { ref, toLocal } = useOverlayPoint();
	const [hovered, setHovered] = useState<ElementBounds | null>(null);
	const [drag, setDrag] = useState<{ start: Point; current: Point } | null>(null);
	const pressRef = useRef<{ client: Point; pointerId: number } | null>(null);
	const frameRef = useRef<number | null>(null);

	useEffect(
		() => registerCanceller({ fn: () => stopPicking() }),
		[],
	);
	useEffect(
		() => () => {
			if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
		},
		[],
	);

	const updateHover = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
		if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
		frameRef.current = requestAnimationFrame(() => {
			frameRef.current = null;
			const point = viewport.screenToCanvas({ clientX, clientY });
			const hit = point
				? findPickedElement({
						elements: getEditableElementsAtPlayhead(),
						pick: { kind: "point", ...point },
					})
				: null;
			setHovered(hit?.bounds ?? null);
		});
	};

	const outline = hovered
		? (["top-left", "top-right", "bottom-right", "bottom-left"] as const)
				.map((corner) => {
					const position = getCornerPosition({ bounds: hovered, corner });
					const overlay = viewport.canvasToOverlay({
						canvasX: position.x,
						canvasY: position.y,
					});
					return `${overlay.x},${overlay.y}`;
				})
				.join(" ")
		: null;

	const box = drag
		? {
				left: Math.min(drag.start.x, drag.current.x),
				top: Math.min(drag.start.y, drag.current.y),
				width: Math.abs(drag.current.x - drag.start.x),
				height: Math.abs(drag.current.y - drag.start.y),
			}
		: null;

	const finish = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
		const press = pressRef.current;
		pressRef.current = null;
		setDrag(null);
		if (!press || isCapturing) return;

		const moved = Math.hypot(clientX - press.client.x, clientY - press.client.y);
		const end = viewport.screenToCanvas({ clientX, clientY });
		if (!end) return;

		if (moved < DRAG_THRESHOLD_PX) {
			void pickOnCanvas({ pick: { kind: "point", ...end } });
			return;
		}

		const start = viewport.screenToCanvas({
			clientX: press.client.x,
			clientY: press.client.y,
		});
		if (!start) return;
		void pickOnCanvas({
			pick: {
				kind: "box",
				x: Math.min(start.x, end.x),
				y: Math.min(start.y, end.y),
				width: Math.abs(end.x - start.x),
				height: Math.abs(end.y - start.y),
			},
		});
	};

	return (
		<div
			ref={ref}
			role="application"
			aria-label="Pick what to edit with AI"
			className="absolute inset-0 z-30 cursor-crosshair touch-none select-none"
			onPointerDown={(event) => {
				if (viewport.handlePanPointerDown({ event })) return;
				if (event.button !== 0) return;
				event.preventDefault();
				event.stopPropagation();
				event.currentTarget.setPointerCapture(event.pointerId);
				pressRef.current = {
					client: { x: event.clientX, y: event.clientY },
					pointerId: event.pointerId,
				};
			}}
			onPointerMove={(event) => {
				if (viewport.handlePanPointerMove({ event })) return;
				const press = pressRef.current;
				if (press && press.pointerId === event.pointerId) {
					const moved = Math.hypot(
						event.clientX - press.client.x,
						event.clientY - press.client.y,
					);
					if (moved >= DRAG_THRESHOLD_PX) {
						setDrag({
							start: toLocal({ clientX: press.client.x, clientY: press.client.y }),
							current: toLocal(event),
						});
						return;
					}
				}
				updateHover(event);
			}}
			onPointerUp={(event) => {
				if (viewport.handlePanPointerUp({ event })) return;
				if (event.button !== 0) return;
				finish(event);
			}}
			onPointerCancel={() => {
				pressRef.current = null;
				setDrag(null);
			}}
			onPointerLeave={() => {
				if (!pressRef.current) setHovered(null);
			}}
		>
			<svg className="pointer-events-none absolute inset-0 size-full overflow-visible">
				{outline && !box && (
					<polygon
						points={outline}
						className="fill-primary/10 stroke-primary"
						strokeWidth={2}
						strokeDasharray="6 4"
					/>
				)}
				{box && (
					<rect
						x={box.left}
						y={box.top}
						width={box.width}
						height={box.height}
						className="fill-primary/15 stroke-primary"
						strokeWidth={2}
						strokeDasharray="6 4"
					/>
				)}
			</svg>
			<div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-3">
				<div className="bg-background/90 text-foreground flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-sm backdrop-blur">
					{isCapturing ? (
						<>
							<Spinner className="size-3.5" />
							Capturing the frame…
						</>
					) : (
						<>Click what to edit, or drag a box around it · Esc to cancel</>
					)}
				</div>
			</div>
		</div>
	);
}
