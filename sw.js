// Service Worker: hält die App-Dateien offline bereit.
// Bei Änderungen an App-Dateien CACHE erhöhen, sonst sehen Nutzer die alte Version.
const CACHE = "wetter-v2";
const FILES = [
  "./", "./index.html", "./style.css", "./app.js", "./manifest.json",
  "./icon.svg", "./icon-192.png", "./icon-512.png",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
  self.skipWaiting();
});

// Alte Cache-Versionen aufräumen
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// Eigene Dateien: erst Cache, dann Netz. API-Anfragen (anderer Server) gehen direkt ins Netz.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // ignoreSearch: auch index.html?datum=… kommt aus dem Cache
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
