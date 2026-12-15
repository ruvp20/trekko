import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  THEME_COLORS,
  THEME_STORAGE_KEY,
  applyThemeToDocument,
  getNextToggledTheme,
  initializeTheme,
  normalizeThemePreference,
  resolveThemePreference,
  setThemePreference,
  toggleThemePreference,
  type ThemeDocumentLike,
  type ThemeMetaLike,
} from "../src/lib/theme.ts";

function createMockDocument(initialMetas: Array<{ media?: string; content: string }> = []): {
  doc: ThemeDocumentLike;
  classes: Set<string>;
  attrs: Map<string, string>;
  metas: Array<{ attrs: Map<string, string> }>;
} {
  const classes = new Set<string>();
  const rootAttrs = new Map<string, string>();
  const makeMeta = (attrsInit: Record<string, string>): { attrs: Map<string, string> } & ThemeMetaLike => {
    const attrs = new Map<string, string>(Object.entries(attrsInit));
    return {
      attrs,
      getAttribute(name: string) {
        return attrs.get(name) ?? null;
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
      },
    };
  };

  const metas = initialMetas.map((m) =>
    makeMeta({
      name: "theme-color",
      content: m.content,
      ...(m.media ? { media: m.media } : {}),
    })
  );

  const doc: ThemeDocumentLike = {
    documentElement: {
      classList: {
        toggle(token: string, force?: boolean) {
          if (force === undefined) {
            if (classes.has(token)) {
              classes.delete(token);
              return false;
            }
            classes.add(token);
            return true;
          }
          if (force) classes.add(token);
          else classes.delete(token);
          return force;
        },
      },
      setAttribute(name: string, value: string) {
        rootAttrs.set(name, value);
      },
      removeAttribute(name: string) {
        rootAttrs.delete(name);
      },
    },
    head: {
      appendChild(node) {
        metas.push(node as unknown as { attrs: Map<string, string> });
        return node;
      },
    },
    querySelectorAll() {
      return metas;
    },
    createElement() {
      return makeMeta({});
    },
  };

  return { doc, classes, attrs: rootAttrs, metas };
}

describe("Theme Preference & Document Sync", () => {
  it("normalizes and resolves theme preferences accurately", () => {
    assert.equal(normalizeThemePreference("light"), "light");
    assert.equal(normalizeThemePreference("dark"), "dark");
    assert.equal(normalizeThemePreference("system"), "system");
    assert.equal(normalizeThemePreference("sepia"), "system");
    assert.equal(normalizeThemePreference(null), "system");
    assert.equal(normalizeThemePreference(undefined), "system");

    assert.equal(resolveThemePreference("light", true), "light");
    assert.equal(resolveThemePreference("dark", false), "dark");
    assert.equal(resolveThemePreference("system", true), "dark");
    assert.equal(resolveThemePreference("system", false), "light");

    assert.equal(getNextToggledTheme("light"), "dark");
    assert.equal(getNextToggledTheme("dark"), "light");
  });

  it("toggles root classes and theme-color meta tags consistently", () => {
    const { doc, classes, metas } = createMockDocument([
      { media: "(prefers-color-scheme: light)", content: THEME_COLORS.light },
      { media: "(prefers-color-scheme: dark)", content: THEME_COLORS.dark },
    ]);

    applyThemeToDocument("dark", doc, false);
    assert.equal(classes.has("dark"), true);
    assert.equal(classes.has("light"), false);
    assert.equal(metas[0].attrs.get("content"), THEME_COLORS.dark);
    assert.equal(metas[1].attrs.get("content"), THEME_COLORS.dark);

    applyThemeToDocument("light", doc, true);
    assert.equal(classes.has("light"), true);
    assert.equal(classes.has("dark"), false);
    assert.equal(metas[0].attrs.get("content"), THEME_COLORS.light);
    assert.equal(metas[1].attrs.get("content"), THEME_COLORS.light);

    applyThemeToDocument("system", doc, true);
    assert.equal(classes.has("light"), false);
    assert.equal(classes.has("dark"), false);
    assert.equal(metas[0].attrs.get("content"), THEME_COLORS.light);
    assert.equal(metas[1].attrs.get("content"), THEME_COLORS.dark);

    const empty = createMockDocument();
    applyThemeToDocument("dark", empty.doc, false);
    assert.equal(empty.metas.length, 1);
    assert.equal(empty.metas[0].attrs.get("name"), "theme-color");
    assert.equal(empty.metas[0].attrs.get("content"), THEME_COLORS.dark);
  });

  it("persists and toggles theme preference across window storage and OS settings", () => {
    const hadWindow = "window" in globalThis;
    const hadDocument = "document" in globalThis;
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    const store = new Map<string, string>();
    const { doc, classes } = createMockDocument([
      { media: "(prefers-color-scheme: light)", content: THEME_COLORS.light },
      { media: "(prefers-color-scheme: dark)", content: THEME_COLORS.dark },
    ]);
    let systemDark = true;

    try {
      Object.defineProperty(globalThis, "document", {
        value: doc,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "window", {
        value: {
          localStorage: {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, val: string) => {
              store.set(key, val);
            },
            removeItem: (key: string) => {
              store.delete(key);
            },
          },
          matchMedia: () => ({
            get matches() {
              return systemDark;
            },
            addEventListener: () => {},
            removeEventListener: () => {},
          }),
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        configurable: true,
        writable: true,
      });

      assert.equal(initializeTheme(), "system");
      assert.equal(classes.has("dark"), false);
      assert.equal(classes.has("light"), false);

      // System is dark -> first toggle flips immediately to explicit light
      const firstToggle = toggleThemePreference();
      assert.equal(firstToggle, "light");
      assert.equal(store.get(THEME_STORAGE_KEY), "light");
      assert.equal(classes.has("light"), true);
      assert.equal(classes.has("dark"), false);

      // Second toggle flips to explicit dark
      const secondToggle = toggleThemePreference();
      assert.equal(secondToggle, "dark");
      assert.equal(store.get(THEME_STORAGE_KEY), "dark");
      assert.equal(classes.has("dark"), true);
      assert.equal(classes.has("light"), false);

      // Resetting back to system clears storage key and root override classes
      systemDark = false;
      setThemePreference("system");
      assert.equal(store.has(THEME_STORAGE_KEY), false);
      assert.equal(classes.has("dark"), false);
      assert.equal(classes.has("light"), false);
    } finally {
      if (hadWindow) {
        Object.defineProperty(globalThis, "window", {
          value: origWindow,
          configurable: true,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
      if (hadDocument) {
        Object.defineProperty(globalThis, "document", {
          value: origDocument,
          configurable: true,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(globalThis, "document");
      }
    }
  });

  it("wraps visual theme switches in startViewTransition and cleans up data-theme-vt", async () => {
    const hadWindow = "window" in globalThis;
    const hadDocument = "document" in globalThis;
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    const store = new Map<string, string>();
    const { doc, classes, attrs } = createMockDocument([
      { media: "(prefers-color-scheme: light)", content: THEME_COLORS.light },
      { media: "(prefers-color-scheme: dark)", content: THEME_COLORS.dark },
    ]);

    let resolveFinished!: () => void;
    let transitionCalls = 0;
    doc.startViewTransition = (update) => {
      transitionCalls += 1;
      assert.equal(attrs.has("data-theme-vt"), true);
      const finished = new Promise<void>((resolve) => {
        resolveFinished = resolve;
      });
      void Promise.resolve(update());
      return { finished };
    };

    try {
      Object.defineProperty(globalThis, "document", {
        value: doc,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "window", {
        value: {
          localStorage: {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, val: string) => {
              store.set(key, val);
            },
            removeItem: (key: string) => {
              store.delete(key);
            },
          },
          matchMedia: () => ({
            matches: false,
            addEventListener: () => {},
            removeEventListener: () => {},
          }),
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        configurable: true,
        writable: true,
      });

      setThemePreference("light");
      assert.equal(transitionCalls, 0);
      assert.equal(attrs.has("data-theme-vt"), false);

      const next = toggleThemePreference();
      assert.equal(next, "dark");
      assert.equal(transitionCalls, 1);
      assert.equal(attrs.has("data-theme-vt"), true);

      await Promise.resolve();
      assert.equal(classes.has("dark"), true);
      assert.equal(attrs.has("data-theme-vt"), true);

      resolveFinished();
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(attrs.has("data-theme-vt"), false);
    } finally {
      if (hadWindow) {
        Object.defineProperty(globalThis, "window", {
          value: origWindow,
          configurable: true,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
      if (hadDocument) {
        Object.defineProperty(globalThis, "document", {
          value: origDocument,
          configurable: true,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(globalThis, "document");
      }
    }
  });
});
