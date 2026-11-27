// Service worker : met l'application en cache pour un usage hors ligne.
// Aucune donnée personnelle ne transite ici : seules les ressources de l'application sont mises en cache.
const VERSION = "silo-1.3.0";
const FICHIERS = ["./", "index.html", "styles.css", "app.js", "docs.js", "engine/engine.js", "engine/rules.js", "engine/bulletin.js", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  // Réseau d'abord (pour recevoir les mises à jour des règles), cache si hors ligne.
  e.respondWith(fetch(e.request).then((r) => { const copie = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copie)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match("index.html"))));
});
