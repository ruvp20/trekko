import type * as React from "react";

export type LacquerTone = "cobalt" | "ember" | "rose" | "emerald" | "midnight" | "violet";

export const LACQUER: Record<LacquerTone, string> = {
  cobalt: "var(--text-secondary)",
  ember: "var(--input)",
  rose: "var(--text-muted)",
  emerald: "var(--primary)",
  midnight: "var(--text-secondary)",
  violet: "var(--input)",
};

/** Any named tone or CSS colour, as the colour the lacquer is mixed from. */
export const toneColor = (tone: LacquerTone | (string & {})) => (tone in LACQUER ? LACQUER[tone as LacquerTone] : tone);

type Rgb = [number, number, number];
const hex = (h: string): Rgb | null => {
  const m = /^#([0-9a-f]{6})$/i.exec(h.trim());
  return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : null;
};
const rgba = ([r, g, b]: Rgb, a = 1) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`;
const blend = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] * t + b[0] * (1 - t), a[1] * t + b[1] * (1 - t), a[2] * t + b[2] * (1 - t)];

/**
 * A tone mixed with another colour: `share` of the tone (0 to 1). Plain rgba() for hex colours (named tones included);
 * anything else (oklch(), a theme variable) falls back to color-mix(), which needs a browser that paints it.
 */
export function mixTone(tone: LacquerTone | (string & {}), share: number, other: "transparent" | (string & {}) = "transparent") {
  const t = hex(toneColor(tone));
  const o = other === "transparent" ? null : hex(other);
  if (t && other === "transparent") return rgba(t, share);
  if (t && o) return rgba(blend(t, o, share));
  return `color-mix(in oklab, ${toneColor(tone)} ${Math.round(share * 100)}%, ${other})`;
}

/** Neutral surfaces shared by charts and timeline panels. */
export function lacquer(_tone: LacquerTone | (string & {})): React.CSSProperties {
  return {
    backgroundColor: "var(--card)",
    border: "1px solid var(--border)",
    color: "var(--foreground)",
  };
}
