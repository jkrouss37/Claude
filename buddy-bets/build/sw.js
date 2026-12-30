// Caches only the app's own files. Rosters, challenges and screenshots never pass through here.
// Season stats keep their own cache, and the screenshot reader relies on the browser's.
const NAME = "buddy-bets-c6889491aa50";
const SHELL = ["./","./app-QC63LIKL.js","./fonts/barlow-condensed-700-7SZKAEMW.woff","./fonts/inter-400-YJ2A2QY5.woff","./fonts/inter-700-ILYSFKWW.woff","./app-CHT2MCQE.css","./manifest.webmanifest","./icon.svg","./icon-192.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith("buddy-bets-") && n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.includes("/data/") || u.pathname.includes("/ocr/")) return;
  if (e.request.mode === "navigate") { e.respondWith(fetch(e.request).catch(() => caches.match("./"))); return; }
  e.respondWith(caches.match(e.request).then((r) => r ?? fetch(e.request)));
});

// Alerts. The message only names a challenge. Opening it checks with the server first.
self.addEventListener("push", (e) => {
  let d;
  try { d = e.data.json(); } catch { return; }
  if (typeof d?.body !== "string" || !/^[a-z0-9]{16}$/.test(d.bet)) return;
  e.waitUntil(self.registration.showNotification("Buddy Bets", { body: d.body.slice(0, 160), tag: d.bet, icon: "./icon-192.png", badge: "./icon-192.png", data: { bet: d.bet } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const bet = e.notification.data?.bet;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
    const open = list.find((c) => c.url.startsWith(self.registration.scope));
    if (!open) return self.clients.openWindow(`./#challenge-${bet}`);
    open.postMessage({ bet });
    return open.focus();
  }));
});
