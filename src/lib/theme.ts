import * as React from "react";
import { flushSync } from "react-dom";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "trekko-theme-v1";
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#F5F5F5",
  dark: "#191C1D",
};

const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

const listeners = new Set<() => void>();
let cachedPreference: ThemePreference | null = null;
let listenersBound = false;
let transitionEpoch = 0;

/** Normalizes any persisted or user-supplied theme string into a valid ThemePreference. */
export function normalizeThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return "system";
}

/** Resolves the effective light/dark theme given a preference and OS dark-mode flag. */
export function resolveThemePreference(
  preference: ThemePreference,
  systemDark: boolean
): ResolvedTheme {
  if (preference === "light" || preference === "dark") return preference;
  return systemDark ? "dark" : "light";
}

/** Returns the opposite explicit theme when toggling from a resolved appearance. */
export function getNextToggledTheme(resolved: ResolvedTheme): ResolvedTheme {
  return resolved === "dark" ? "light" : "dark";
}

function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(DARK_MEDIA_QUERY).matches;
}

function readStoredPreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    return normalizeThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

function writeStoredPreference(preference: ThemePreference): void {
  if (typeof window === "undefined") return;
  try {
    if (preference === "system") {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    }
  } catch {
    // Ignore storage failures (e.g. private browsing restrictions)
  }
}

export interface ThemeMetaLike {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

export interface ThemeDocumentLike {
  documentElement: {
    classList: {
      toggle(token: string, force?: boolean): boolean | void;
    };
    setAttribute?(name: string, value: string): void;
    removeAttribute?(name: string): void;
  };
  head?: {
    appendChild(node: ThemeMetaLike): unknown;
  } | null;
  querySelectorAll(selector: string): Iterable<ThemeMetaLike>;
  createElement(tagName: "meta"): ThemeMetaLike;
  startViewTransition?: (update: () => void | Promise<void>) => { finished: Promise<unknown> };
}

/** Applies the active theme class and syncs `<meta name="theme-color">` on the document. */
export function applyThemeToDocument(
  preference: ThemePreference,
  doc: Document | ThemeDocumentLike | undefined = typeof document !== "undefined" ? document : undefined,
  systemDark = getSystemPrefersDark()
): void {
  if (!doc) return;
  const root = doc.documentElement;
  root.classList.toggle("dark", preference === "dark");
  root.classList.toggle("light", preference === "light");

  const resolved = resolveThemePreference(preference, systemDark);
  const metas = Array.from(doc.querySelectorAll('meta[name="theme-color"]'));

  if (metas.length === 0 && doc.head) {
    if ("nodeType" in doc) {
      const meta = doc.createElement("meta");
      meta.name = "theme-color";
      meta.content = THEME_COLORS[resolved];
      doc.head.appendChild(meta);
    } else {
      const meta = doc.createElement("meta");
      meta.setAttribute("name", "theme-color");
      meta.setAttribute("content", THEME_COLORS[resolved]);
      doc.head.appendChild(meta);
    }
    return;
  }

  for (const meta of metas) {
    if (preference === "system") {
      const media = meta.getAttribute("media") ?? "";
      if (media.includes("light")) {
        meta.setAttribute("content", THEME_COLORS.light);
      } else if (media.includes("dark")) {
        meta.setAttribute("content", THEME_COLORS.dark);
      } else {
        meta.setAttribute("content", THEME_COLORS[resolved]);
      }
    } else {
      meta.setAttribute("content", THEME_COLORS[preference]);
    }
  }
}

function getCurrentPreference(): ThemePreference {
  if (cachedPreference === null) {
    cachedPreference = readStoredPreference();
  }
  return cachedPreference;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function bindGlobalListeners(): void {
  if (listenersBound || typeof window === "undefined") return;
  listenersBound = true;

  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    const next = normalizeThemePreference(event.newValue);
    if (next === cachedPreference) return;
    cachedPreference = next;
    applyThemeToDocument(next);
    notifyListeners();
  });

  if (typeof window.matchMedia === "function") {
    const media = window.matchMedia(DARK_MEDIA_QUERY);
    media.addEventListener("change", () => {
      if (getCurrentPreference() === "system") {
        applyThemeToDocument("system");
      }
    });
  }
}

/** Initializes the document theme class, meta tags, and cross-tab/OS listeners. */
export function initializeTheme(): ThemePreference {
  const pref = getCurrentPreference();
  applyThemeToDocument(pref);
  bindGlobalListeners();
  return pref;
}

function commitPreferenceUpdate(normalized: ThemePreference): void {
  cachedPreference = normalized;
  writeStoredPreference(normalized);
  applyThemeToDocument(normalized);
  bindGlobalListeners();
  notifyListeners();
}

/** Updates and persists the user's theme preference with a reveal from the active control when supported. */
export function setThemePreference(next: ThemePreference, origin?: Element): void {
  const previous = getCurrentPreference();
  const normalized = normalizeThemePreference(next);
  const systemDark = getSystemPrefersDark();
  const resolvedBefore = resolveThemePreference(previous, systemDark);
  const resolvedAfter = resolveThemePreference(normalized, systemDark);

  const doc = typeof document !== "undefined" ? (document as Document & Partial<ThemeDocumentLike>) : undefined;
  const startTransition = doc?.startViewTransition;

  if (resolvedBefore === resolvedAfter || typeof startTransition !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    commitPreferenceUpdate(normalized);
    return;
  }

  const epoch = ++transitionEpoch;
  const root = doc?.documentElement;
  const source = origin ?? doc?.activeElement;
  const rect = source?.getBoundingClientRect?.();
  if (root?.style) {
    const x = rect?.width ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect?.height ? rect.top + rect.height / 2 : window.innerHeight / 2;
    // Size the irregular mask to the farthest corner, so a small screen
    // gets the same reveal duration as a laptop.
    const distance = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    root.style.setProperty("--splash-x", `${x}px`);
    root.style.setProperty("--splash-y", `${y}px`);
    root.style.setProperty("--splash-size", `${Math.ceil(distance * 3.2)}px`);
  }
  root?.setAttribute?.("data-theme-vt", "");

  try {
    const transition = startTransition.call(doc, async () => {
      flushSync(() => {
        commitPreferenceUpdate(normalized);
      });
      await Promise.resolve();
    });
    void Promise.resolve(transition.finished)
      .catch(() => {})
      .finally(() => {
        if (epoch === transitionEpoch) {
          root?.removeAttribute?.("data-theme-vt");
        }
      });
  } catch {
    if (epoch === transitionEpoch) {
      root?.removeAttribute?.("data-theme-vt");
    }
    commitPreferenceUpdate(normalized);
  }
}

/** Flips between explicit light and dark based on the currently visible appearance. */
export function toggleThemePreference(origin?: Element): ResolvedTheme {
  const current = getCurrentPreference();
  const resolved = resolveThemePreference(current, getSystemPrefersDark());
  const next = getNextToggledTheme(resolved);
  setThemePreference(next, origin);
  return next;
}

function subscribeTheme(listener: () => void): () => void {
  bindGlobalListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function subscribeSystemTheme(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const media = window.matchMedia(DARK_MEDIA_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function getSystemThemeSnapshot(): ResolvedTheme {
  return getSystemPrefersDark() ? "dark" : "light";
}

/** React hook returning the active theme preference, resolved light/dark mode, and setters. */
export function useTheme() {
  const theme = React.useSyncExternalStore(
    subscribeTheme,
    getCurrentPreference,
    () => "system" as const
  );
  const systemTheme = React.useSyncExternalStore(
    subscribeSystemTheme,
    getSystemThemeSnapshot,
    () => "light" as const
  );
  const resolvedTheme: ResolvedTheme = theme === "system" ? systemTheme : theme;

  return {
    theme,
    resolvedTheme,
    isDark: resolvedTheme === "dark",
    setTheme: setThemePreference,
    toggleTheme: toggleThemePreference,
  };
}
