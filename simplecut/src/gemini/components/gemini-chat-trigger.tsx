"use client";

import { GoogleGeminiIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/editor-ui/button";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/editor-ui/tooltip";
import { useSidebar } from "@/components/ui/sidebar";
import { getPlatformSpecialKey } from "@/utils/platform";
import { cn } from "@/utils/ui";

/** Editor header button that opens and closes the Gemini chat sidebar. */
export function GeminiChatTrigger() {
	const { isMobile, open, openMobile, toggleSidebar } = useSidebar();
	const isOpen = isMobile ? openMobile : open;

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					size="icon"
					variant="ghost"
					className={cn("size-8", isOpen && "bg-accent")}
					aria-label="Gemini chat"
					aria-pressed={isOpen}
					onClick={toggleSidebar}
				>
					<HugeiconsIcon icon={GoogleGeminiIcon} className="!size-[1.1rem]" />
				</Button>
			</TooltipTrigger>
			<TooltipContent>
				Gemini chat ({getPlatformSpecialKey()}+B)
			</TooltipContent>
		</Tooltip>
	);
}
