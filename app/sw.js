// Offline app shell for the installed PWA. All URLs are relative to the
// service worker scope, so the app can live under a subpath (e.g. /app/).
const VERSION = "fp-v3";
const CACHE = VERSION;
const ROOT = self.registration.scope;
const url = (p) => new URL(p, ROOT).href;
const SHELL = [
  "",
  "index.html",
  "manifest.webmanifest",
  "fp_engine.wasm",
  "patches.py",
  "icon-192.png",
  "icon-512.png",
  "pyodide/pyodide.mjs",
  "pyodide/pyodide.asm.mjs",
  "pyodide/pyodide.asm.wasm",
  "pyodide/python_stdlib.zip",
  "pyodide/pyodide-lock.json",
  "module-template/module.prop",
  "module-template/customize.sh",
  "module-template/service.sh",
  "module-template/system.prop",
  "module-template/uninstall.sh",
  "module-template/common/functions.sh",
  "module-template/META-INF/com/google/android/update-binary",
  "module-template/META-INF/com/google/android/updater-script",
].map(url);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // best effort: one missing optional asset must not block installation
      .then((cache) => Promise.allSettled(SHELL.map((u) => cache.add(u))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const u = new URL(request.url);
  if (u.origin !== self.location.origin) return;
  // navigations go network-first so a new deploy is picked up on the next load;
  // everything else is cache-first so the installed app works offline
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(url("index.html"), copy));
          return res;
        })
        .catch(() => caches.match(url("index.html"))),
    );
    return;
  }
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ||
        fetch(request)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return res;
          })
          .catch(() => caches.match(url("index.html"))),
    ),
  );
});
