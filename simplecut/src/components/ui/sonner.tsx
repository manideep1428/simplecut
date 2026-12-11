"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CheckCircleIcon, InfoIcon, WarningIcon, XCircleIcon, SpinnerIcon } from "@phosphor-icons/react"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      richColors
      className="toaster group"
      icons={{
        success: (
          <CheckCircleIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
        ),
        info: (
          <InfoIcon className="size-4 text-sky-600 dark:text-sky-400" />
        ),
        warning: (
          <WarningIcon className="size-4 text-amber-600 dark:text-amber-400" />
        ),
        error: (
          <XCircleIcon className="size-4 text-red-600 dark:text-red-400" />
        ),
        loading: (
          <SpinnerIcon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast border shadow-md",
          success:
            "!bg-emerald-50 !text-emerald-900 !border-emerald-200 dark:!bg-emerald-950/95 dark:!text-emerald-100 dark:!border-emerald-800",
          info:
            "!bg-sky-50 !text-sky-900 !border-sky-200 dark:!bg-sky-950/95 dark:!text-sky-100 dark:!border-sky-800",
          warning:
            "!bg-amber-50 !text-amber-900 !border-amber-200 dark:!bg-amber-950/95 dark:!text-amber-100 dark:!border-amber-800",
          error:
            "!bg-red-50 !text-red-900 !border-red-200 dark:!bg-red-950/95 dark:!text-red-100 dark:!border-red-800",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
