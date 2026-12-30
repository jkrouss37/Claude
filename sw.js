// Caches only the app's own files. Rosters, challenges and screenshots never pass through here.
// Season stats keep their own cache, and the screenshot reader relies on the browser's.
const NAME = "buddy-bets-fdf075c954c3";
const SHELL = ["./","./app-7MECT5OY.js","./fonts/barlow-condensed-700-7SZKAEMW.woff","./fonts/inter-400-YJ2A2QY5.woff","./fonts/inter-700-ILYSFKWW.woff","./app-Q33BLPIM.css","./manifest.webmanifest","./icon.svg","./icon-192.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith("buddy-bets-") && n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.includes("/data/") || u.pathname.includes("/ocr/")) return;
  if (e.request.mode === "navigate") { e.respondWith(fetch(e.request).catch(() => caches.match("./"))); return; }
  e.respondWith(caches.match(e.request).then((r) => r ?? fetch(e.request)));
});
