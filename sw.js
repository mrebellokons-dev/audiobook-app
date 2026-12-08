const CACHE_NAME = "audiobook-pwa-v8";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./livros.json",
  "./manifest.webmanifest",
  "./app-icon.png",
  "./app-icon-192.png",
  "./splash-kisses.mp4"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // APIs e áudios vão direto para a rede
  if (url.pathname.startsWith("/api/") || url.pathname.endsWith(".mp3")) return;

  // App Shell (Cache-First com atualização em segundo plano):
  // Abre instantaneamente com a tela rosinha do beijo mesmo se o Render estiver acordando
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const netFetch = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || netFetch;
    })
  );
});
