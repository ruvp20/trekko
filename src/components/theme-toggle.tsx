"use client";

import { Button, type ButtonProps } from "@/components/button";
import type { Side } from "@/components/floating";
import { LiveThemeIcon } from "@/components/icons/live-theme";
import { Tooltip } from "@/components/tooltip";
import { useTheme } from "@/lib/theme";

export interface ThemeToggleProps
  extends Omit<ButtonProps, "icon" | "children" | "onClick"> {
  tooltipSide?: Side;
}

/**
 * Circular Hairline icon button that toggles directly between light and dark mode
 * with the live sun-to-moon transition icon.
 */
export function ThemeToggle({
  variant = "secondary",
  size = "icon",
  tooltipSide = "bottom",
  className = "",
  ...props
}: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <Tooltip content={label} side={tooltipSide}>
      <Button
        variant={variant}
        size={size}
        aria-label={label}
        aria-pressed={isDark}
        onClick={toggleTheme}
        className={className}
        icon={<LiveThemeIcon size={16} active={isDark} className="shrink-0" />}
        {...props}
      />
    </Tooltip>
  );
}

export default ThemeToggle;
