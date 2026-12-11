"use client";

import { Button } from "@/components/editor-ui/button";
import { useTheme } from "next-themes";
import { cn } from "@/utils/ui";
import { Sun03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

interface ThemeToggleProps {
	className?: string;
	iconClassName?: string;
	onToggle?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

export function ThemeToggle({
	className,
	iconClassName,
	onToggle,
}: ThemeToggleProps) {
	const { resolvedTheme, setTheme } = useTheme();

	return (
		<Button
			size="icon"
			variant="ghost"
			className={cn("size-8", className)}
			onClick={(e) => {
				// The applied theme, so "system" flips to the opposite of what's shown.
				setTheme(resolvedTheme === "dark" ? "light" : "dark");
				onToggle?.(e);
			}}
		>
			<HugeiconsIcon
				icon={Sun03Icon}
				className={cn("!size-[1.1rem]", iconClassName)}
			/>
			{/* The server can't read the saved theme, so the label follows the
			    .dark class next-themes sets before paint, not React state.
			    Otherwise server and browser render different text. */}
			<span className="sr-only dark:hidden">Dark</span>
			<span className="sr-only hidden dark:inline">Light</span>
		</Button>
	);
}
