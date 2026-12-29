// Caches only the app's own files. Rosters, challenges and screenshots never pass through here.
const NAME = "buddy-bets-be3c252fde7c";
const SHELL = ["./","./app-YMR5OQ3P.js","./fonts/archivo-black-NFBPD2JW.woff","./fonts/inter-400-2TICDNDI.woff","./fonts/inter-600-VBRIV3TF.woff","./app-LX7V2Q4Z.css","./manifest.webmanifest","./icon.svg","./icon-192.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith("buddy-bets-") && n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.includes("/api/") || u.pathname.includes("/ocr/")) return;
  if (e.request.mode === "navigate") { e.respondWith(fetch(e.request).catch(() => caches.match("./"))); return; }
  e.respondWith(caches.match(e.request).then((r) => r ?? fetch(e.request)));
});
