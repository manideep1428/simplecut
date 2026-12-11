import { cn } from "@/lib/utils"
import { APP_NAME } from "@/lib/brand"

/** Simple Cut mark: a play button with a diagonal cut, in the theme's primary color. */
export function SimpleCutLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn("size-7 shrink-0", className)}
    >
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path d="M12 9.5v13l10.5-6.5z" className="fill-primary-foreground" />
      <path
        d="M9.5 20.5 23 12"
        strokeWidth="2.25"
        strokeLinecap="round"
        className="stroke-primary"
      />
    </svg>
  )
}

export function SimpleCutWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <SimpleCutLogo />
      <span className="font-heading text-base font-semibold tracking-tight">
        {APP_NAME}
      </span>
    </span>
  )
}
