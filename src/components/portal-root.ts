import * as React from "react";

/**
 * Resolves the active Top-Layer <dialog> ancestor if present so portalled
 * dropdowns, popovers, and tooltips paint above open native <dialog> modals
 * instead of rendering behind them on document.body.
 */
export function usePortalTarget(
  anchorRef: React.RefObject<Element | null>,
  active: boolean
): HTMLElement | null {
  const [target, setTarget] = React.useState<HTMLElement | null>(null);

  React.useLayoutEffect(() => {
    if (!active || typeof document === "undefined") return;
    const dialog = anchorRef.current?.closest("dialog");
    const resolved = (dialog instanceof HTMLElement ? dialog : null) ?? document.body;
    setTarget((prev) => (prev === resolved ? prev : resolved));
  }, [anchorRef, active]);

  return active ? target : null;
}
