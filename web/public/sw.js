// Offline app shell for the installed PWA.
const VERSION = "fp-v2";
const CACHE = VERSION;
const SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/fp_engine.wasm",
  "/patches.py",
  "/icon-192.png",
  "/icon-512.png",
  "/pyodide/pyodide.mjs",
  "/pyodide/pyodide.asm.mjs",
  "/pyodide/pyodide.asm.wasm",
  "/pyodide/python_stdlib.zip",
  "/pyodide/pyodide-lock.json",
  "/module-template/module.prop",
  "/module-template/customize.sh",
  "/module-template/service.sh",
  "/module-template/system.prop",
  "/module-template/uninstall.sh",
  "/module-template/common/functions.sh",
  "/module-template/META-INF/com/google/android/update-binary",
  "/module-template/META-INF/com/google/android/updater-script",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // best effort: one missing optional asset must not block installation
      .then((cache) => Promise.allSettled(SHELL.map((url) => cache.add(url))))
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
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // navigations go network-first so a new deploy is picked up on the next load;
  // everything else is cache-first so the installed app works offline
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put("/index.html", copy));
          return res;
        })
        .catch(() => caches.match("/index.html")),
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
          .catch(() => caches.match("/index.html")),
    ),
  );
});
