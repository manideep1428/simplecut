"use client";

import { Button } from "@/components/editor-ui/button";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/editor-ui/tooltip";
import { toggleCursorAgentMode } from "@/gemini/edit/run-edit";

/** Preview toolbar button: Cursor Agent Mode (currently under construction). */
export function GeminiPickButton() {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant="text"
					size="icon"
					aria-disabled="true"
					aria-label="Cursor Agent Mode (A) - Under Construction"
					onClick={toggleCursorAgentMode}
					className="relative font-mono font-black text-xs text-amber-700 opacity-85 hover:bg-amber-500/10 dark:text-amber-300"
				>
					<span>A</span>
					<span
						aria-hidden="true"
						className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500"
					/>
				</Button>
			</TooltipTrigger>
			<TooltipContent>
				Cursor Agent Mode (A) — Under Construction
			</TooltipContent>
		</Tooltip>
	);
}
