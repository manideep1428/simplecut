"use client";

import * as React from "react";
import { Progress as ProgressPrimitive } from "@animate-ui/react/primitives/radix-ui";

import { cn } from "@/utils/ui";

const Progress = React.forwardRef<
	React.ElementRef<typeof ProgressPrimitive.Root>,
	React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>
>(({ className, value, max = 100, ...props }, ref) => (
	<ProgressPrimitive.Root
		ref={ref}
		value={value}
		max={max}
		className={cn(
			"bg-accent relative h-2 w-full overflow-hidden rounded-full",
			className,
		)}
		{...props}
	>
		<ProgressPrimitive.Indicator
			className="bg-primary size-full flex-1"
			style={{ transform: `translateX(${((value ?? 0) / max - 1) * 100}%)` }}
		/>
	</ProgressPrimitive.Root>
));
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
