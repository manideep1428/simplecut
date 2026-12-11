"use client";

import { useState } from "react";
import { Button } from "@/components/editor-ui/button";
import { useEditor } from "@/editor/use-editor";
import type { GraphicElement } from "@/timeline";
import { queueMotion } from "./timeline";
import type { StudioMotion } from "./types";

export function MotionProperties({
	element,
	trackId,
	motion,
}: {
	element: GraphicElement;
	trackId: string;
	motion: StudioMotion;
}) {
	const editor = useEditor();
	const [color, setColor] = useState(motion.recipe.color);
	const [speed, setSpeed] = useState(motion.recipe.speed);
	const [parameters, setParameters] = useState(motion.recipe.parameters ?? {});
	const setParameter = (key: string, value: string | number) => {
		setParameters((previous) => ({ ...previous, [key]: value }));
	};
	const busy = motion.status === "queued" || motion.status === "rendering";
	const changed = color !== motion.recipe.color || speed !== motion.recipe.speed ||
		JSON.stringify(parameters) !== JSON.stringify(motion.recipe.parameters ?? {});
	const canRender = !busy && (changed || motion.status === "failed") && speed >= 0.25 && speed <= 4;
	const regenerate = () => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		if (!projectId || !canRender) return;
		editor.timeline.updateElements({ updates: [{
			trackId,
			elementId: element.id,
			patch: { studioMotion: queueMotion(projectId, { ...motion.recipe, color, speed, parameters }, motion.atlas) },
		}] });
	};

	const status = { queued: "Queued", rendering: "Rendering", ready: "Ready", failed: "Render failed" }[motion.status];
	return (
		<div className="grid gap-3 p-3 text-xs">
			<p className="font-medium" role="status">{status}</p>
			{motion.error && <p className="break-words text-destructive">{motion.error}</p>}
			<label className="flex items-center justify-between gap-2">
				Stroke color
				<input type="color" value={color} onChange={(event) => setColor(event.target.value)}
					className="size-8 rounded border border-border bg-background" />
			</label>
			<label className="flex items-center justify-between gap-2">
				Animation speed
				<input type="number" min={0.25} max={4} step={0.25} value={Number.isFinite(speed) ? speed : ""}
					onChange={(event) => setSpeed(event.target.valueAsNumber)}
					className="w-20 rounded border border-border bg-background p-1 text-right" />
			</label>
			{motion.recipe.controls?.map((control) => {
				const value = parameters[control.key] ?? control.initial;
				const className = "w-28 rounded border border-border bg-background p-1";
				return (
					<label key={control.key} className="flex items-center justify-between gap-2">
						{control.label}
						{control.kind === "select" ? (
							<select className={className} value={String(value)}
								onChange={(event) => setParameter(control.key, event.target.value)}>
								{control.options.map((option) => <option key={option}>{option}</option>)}
							</select>
						) : control.kind === "number" ? (
							<input className={className} type="number" value={Number(value)} min={control.min} max={control.max} step={control.step}
								onChange={(event) => {
									const next = event.target.valueAsNumber;
									if (Number.isFinite(next)) setParameter(control.key, Math.max(control.min, Math.min(control.max, next)));
								}} />
						) : (
							<input className={className} value={String(value)} maxLength={200}
								onChange={(event) => setParameter(control.key, event.target.value)} />
						)}
					</label>
				);
			})}
			<Button type="button" size="sm" variant="secondary" disabled={!canRender} onClick={regenerate}>
				{motion.status === "failed" ? "Retry layer" : "Update animation"}
			</Button>
		</div>
	);
}
