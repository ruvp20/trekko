const CACHE_NAME = "trekko-v5";
const SHELL_URL = "/index.html";
const CORE_ASSETS = [
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

async function cacheShell(cache, response) {
  if (!response.ok) return;
  const html = await response.clone().text();
  // Cache the current Vite entry points together with the HTML. Otherwise the
  // first offline launch can have HTML but no JavaScript or styles.
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
    .map((match) => match[1]);
  const entryChanged = (await Promise.all(assets.map((asset) => cache.match(asset)))).some((asset) => !asset);
  if (entryChanged) {
    const manifest = await fetch("/app-assets.json", { cache: "no-store" });
    if (manifest.ok) {
      for (const chunk of Object.values(await manifest.json())) {
        for (const asset of [chunk.file, ...(chunk.css || []), ...(chunk.assets || [])]) {
          if (asset?.startsWith("assets/")) assets.push(`/${asset}`);
        }
      }
    }
    const missing = await Promise.all([...new Set(assets)].map(async (asset) => (await cache.match(asset)) ? null : asset));
    await cache.addAll(missing.filter(Boolean));
  }
  await cache.put(SHELL_URL, response);
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE_ASSETS);
    const response = await fetch(SHELL_URL, { cache: "reload" });
    if (!response.ok) throw new Error("Could not cache Trekko");
    await cacheShell(cache, response);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Leave the immediately previous shell available for tabs still running it.
    const names = (await caches.keys()).filter((name) => name.startsWith("trekko-v"));
    await Promise.all(names.filter((name) => name !== CACHE_NAME && name !== "trekko-v4")
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: "no-store" });
        if (!url.search && (url.pathname === "/" || url.pathname === SHELL_URL) && response.ok && response.headers.get("content-type")?.includes("text/html")) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cacheShell(cache, copy)).catch(() => {}));
        }
        return response;
      } catch {
        // Only the neutral app shell is cached. OAuth result URLs and invite
        // parameters never become a saved navigation response.
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(SHELL_URL)) || Response.error();
      }
    })());
    return;
  }

  // Only versioned static assets should use cache-first behavior.
  if (!url.pathname.startsWith("/assets/") && !CORE_ASSETS.includes(url.pathname)) return;
  if (url.pathname === "/manifest.webmanifest") return;
  event.respondWith((async () => {
    const existing = await caches.match(request);
    if (existing) return existing;
    const response = await fetch(request);
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {}));
    }
    return response;
  })());
});
