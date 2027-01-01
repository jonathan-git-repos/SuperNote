/* SuperNote PWA Service Worker — network-first so updates always arrive promptly, with offline cache fallback. */

const CACHE_NAME = "supernote-pwa-shell-v10";
const PRECACHE_URLS = ["./", "./index.html", "./manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never intercept cross-origin requests or Sync API endpoints.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Network-first for navigation and static assets so iPhone PWA never gets stuck on stale JS/CSS when online.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === "basic") {
          const clone = res.clone();
          const cacheKey = req.mode === "navigate" ? "./index.html" : req;
          void caches.open(CACHE_NAME).then((cache) => cache.put(cacheKey, clone));
        }
        return res;
      })
      .catch(() => caches.match(req.mode === "navigate" ? "./index.html" : req)),
  );
});
