// Serves the built site from one pinned commit, season stats through /data, and buddy linking through /api.
// env.SITE is JSON: { "ref": commit, "files": [...] }. env.DB is the D1 database in schema.sql.
import { api, FEATURES, tick } from "./api.js";
const T = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", svg: "image/svg+xml", png: "image/png", woff: "font/woff", webmanifest: "application/manifest+json", json: "application/json", csv: "text/csv; charset=utf-8", txt: "text/plain; charset=utf-8", gz: "application/gzip" };
const SAFE = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "strict-transport-security": "max-age=31536000" };
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const NFL = "https://github.com/nflverse/nflverse-data/releases/download/";
function stats(f) {
  if (f === "games.csv.gz") return NFL + "schedules/games.csv.gz";
  const m = /^(stats|rosters|injuries)-(20\d\d)\.csv\.gz$/.exec(f);
  return m ? NFL + { stats: "stats_player/stats_player_week_" + m[2], rosters: "rosters/roster_" + m[2], injuries: "injuries/injuries_" + m[2] }[m[1]] + ".csv.gz" : null;
}
const plain = (status, text, more) => new Response(text, { status, headers: { ...SAFE, "content-type": "text/plain", ...more } });
let site;
let held;
/** Settings the new parts read. FLAGS is a comma list, and anything not named in it is off. */
function setup(env) {
  if (held) return held;
  const flags = new Set(String(env.FLAGS ?? "").split(",").map((x) => x.trim()).filter((x) => FEATURES.includes(x)));
  let vapid = null;
  try { vapid = env.VAPID ? JSON.parse(env.VAPID) : null; } catch { vapid = null; }
  if (!vapid) flags.delete("push");
  if (!env.INGEST_SECRET && !env.STATS_URL) flags.delete("scoring");
  held = { flags, vapid, contact: env.CONTACT || "https://buddy-bets.jkrouss37-ai-tools.workers.dev/", ingestSecret: env.INGEST_SECRET, statsUrl: env.STATS_URL, correctionDays: Number(env.CORRECTION_DAYS) || 7, fetch: (...a) => fetch(...a) };
  return held;
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.protocol === "http:") { url.protocol = "https:"; return Response.redirect(url.href, 301); }
    if (url.pathname.startsWith("/api/")) {
      const e = setup(env);
      const name = url.pathname.slice(5);
      const r = await api(req, env.DB, name, e);
      if (e.flags.size && (name === "send" || name === "act")) ctx.waitUntil(tick(env.DB, e, Date.now(), false).catch(() => {}));
      return r;
    }
    if (req.method !== "GET" && req.method !== "HEAD") return plain(405, "Method not allowed");
    site ??= JSON.parse(env.SITE);
    const f = url.pathname.slice(1) || "index.html";
    if (f === "buddy-bets.html") return Response.redirect(url.origin + "/", 302);
    const isData = f.startsWith("data/");
    const from = isData ? [stats(f.slice(5))].filter(Boolean) : site.files.includes(f) ? ["https://cdn.jsdelivr.net/gh/jkrouss37/claude@" + site.ref + "/" + f, "https://raw.githubusercontent.com/jkrouss37/claude/" + site.ref + "/" + f] : [];
    if (!from.length) return plain(404, "Not found");
    const key = new Request(url.origin + "/" + f + "?v=" + (isData ? "data" : site.ref));
    let hit = await caches.default.match(key);
    if (!hit) {
      let up;
      for (const s of from) { try { up = await fetch(s, { headers: { "user-agent": "buddy-bets" } }); if (up.ok || (isData && up.status === 404)) break; } catch { up = undefined; } }
      if (isData && up && up.status === 404) return plain(404, "No stats for that season");
      if (!up || !up.ok) return plain(503, "Buddy Bets is briefly unavailable. Try again in a minute.", { "retry-after": "60" });
      hit = new Response(up.body, { headers: { "cache-control": "public, max-age=" + (isData ? 3600 : 31536000) } });
      ctx.waitUntil(caches.default.put(key, hit.clone()));
    }
    const h = new Headers(SAFE);
    h.set("content-type", T[f.split(".").pop()] || "application/octet-stream");
    h.set("cache-control", isData ? "public, max-age=1800" : /-[A-Z0-9]{8}\./.test(f) ? "public, max-age=31536000, immutable" : /^ocr\/(tess|eng)/.test(f) ? "public, max-age=2592000" : "no-cache");
    h.set("content-security-policy", CSP);
    return new Response(req.method === "HEAD" ? null : hit.body, { headers: h });
  },
  /** Runs with every phone closed. Set to every five minutes in the Worker's cron triggers. */
  async scheduled(_event, env, ctx) { const e = setup(env); if (e.flags.size) ctx.waitUntil(tick(env.DB, e)); },
};
