"use client"

import type { ComponentProps } from "react"
import type { Side } from "@/components/floating"
import { LiveThemeIcon } from "@/components/icons/live-theme"
import { Tooltip } from "@/components/tooltip"
import { useTheme } from "@/lib/theme"

export interface ThemeToggleProps extends Omit<
  ComponentProps<"button">,
  "children" | "onClick"
> {
  tooltipSide?: Side
}

export function ThemeToggle({
  tooltipSide = "bottom",
  className = "",
  ...props
}: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme()
  const label = isDark ? "Switch to light mode" : "Switch to dark mode"

  return (
    <Tooltip content={label} side={tooltipSide}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={isDark}
        onClick={(event) => toggleTheme(event.currentTarget)}
        className={`theme-toggle-button grid cursor-pointer place-items-center rounded-full ${className}`}
        {...props}
      >
        <LiveThemeIcon size={18} active={isDark} />
      </button>
    </Tooltip>
  )
}

export default ThemeToggle
