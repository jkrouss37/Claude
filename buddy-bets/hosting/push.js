// Web Push: message encryption (RFC 8291, aes128gcm) and sender identity (VAPID, RFC 8292), on WebCrypto.
// No push library could be installed here; tests/push.test.ts checks this against the worked example in RFC 8291.
import { prefsOf } from "./events.js";
import { no, tally, text } from "./lib.js";

const enc = new TextEncoder();
export const b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const un64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
const EC = { name: "ECDH", namedCurve: "P-256" };
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
/** `fixed` is only for the published test example. */
export async function encrypt(message, p256dh, auth, fixed) {
  const theirs = un64(p256dh);
  const pub = await crypto.subtle.importKey("raw", theirs, EC, false, []);
  const pair = fixed?.pair ?? (await crypto.subtle.generateKey(EC, true, ["deriveBits"]));
  const mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, pair.privateKey, 256));
  const ikm = await hkdf(un64(auth), secret, join(enc.encode("WebPush: info\0"), theirs, mine), 32);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(enc.encode(message), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}
export async function vapid(endpoint, jwk, contact, now = Date.now()) {
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (o) => b64(enc.encode(JSON.stringify(o)));
  const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head));
  return `vapid t=${head}.${b64(sig)}, k=${publicKey(jwk)}`;
}
export const publicKey = (jwk) => b64(join(new Uint8Array([4]), un64(jwk.x), un64(jwk.y)));

/** Only real browser push services, so this can't be pointed at anything else. */
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
const allowed = (u, env) => { try { const x = new URL(u); return (x.protocol === "https:" && HOSTS.test(x.hostname)) || (!!env.pushTestOrigin && x.origin === env.pushTestOrigin); } catch { return false; } };

export const pushCalls = {
  async push_on(db, me, body, env) {
    if (!env.vapid) no(503, "Alerts aren't set up yet.");
    const endpoint = text(body.endpoint, 600, "The device");
    if (!allowed(endpoint, env)) no(400, "This browser's alert service isn't supported.");
    const p = text(body.p256dh, 100, "The device"); const a = text(body.auth, 40, "The device");
    try { if (un64(p).length !== 65 || un64(a).length !== 16) no(400, "This browser's alert details weren't readable."); } catch { no(400, "This browser's alert details weren't readable."); }
    // One browser belongs to whoever signed in on it last.
    await db.prepare("INSERT INTO subs (endpoint, user, session, p256dh, auth, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (endpoint) DO UPDATE SET user = ?2, session = ?3, p256dh = ?4, auth = ?5, fails = 0").bind(endpoint, me.id, me.session, p, a, Date.now()).run();
    await db.prepare("DELETE FROM subs WHERE user = ?1 AND endpoint NOT IN (SELECT endpoint FROM subs WHERE user = ?1 ORDER BY created DESC LIMIT 10)").bind(me.id).run();
    return {};
  },
  async push_off(db, me, body) { await db.prepare("DELETE FROM subs WHERE user = ?1 AND endpoint = ?2").bind(me.id, text(body.endpoint, 600, "The device")).run(); return {}; },
};

/** When quiet hours end, in ms from now, or 0 if it isn't quiet. */
export function quietFor(q, now) {
  if (!q || q.from === q.to) return 0;
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: q.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number);
  const at = h * 60 + m;
  const [f, t] = [q.from, q.to].map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)));
  const inside = f < t ? at >= f && at < t : at >= f || at < t;
  return inside ? (((t - at + 1440) % 1440) || 1440) * 60000 : 0;
}
const MAX_TRIES = 5;

/** Send what's waiting. Small bites, so one run stays inside free limits. */
export async function deliver(db, env, now = Date.now(), limit = 6) {
  if (!env.vapid || !env.flags.has("push")) return 0;
  const due = (await db.prepare("SELECT i.*, b.state AS betState, b.id AS live FROM inbox i LEFT JOIN bets b ON b.id = i.bet WHERE i.push = 'new' AND i.next <= ?1 ORDER BY i.next, i.at LIMIT ?2").bind(now, limit).all()).results;
  let done = 0;
  for (const x of due) {
    // Claim it first. Two overlapping runs can't both send.
    const claim = await db.prepare("UPDATE inbox SET tries = tries + 1, next = ?3 WHERE id = ?1 AND push = 'new' AND next = ?2").bind(x.id, x.next, now + 120000).run();
    if (!claim.meta.changes) continue;
    const end = (state, next = 0) => db.prepare("UPDATE inbox SET push = ?2, next = ?3 WHERE id = ?1").bind(x.id, state, next).run();
    const p = await prefsOf(db, x.user);
    const stale = !x.live || x.seen || (x.kind === "sent" && x.betState !== "sent") || now - x.at > 864e5;
    if (stale || !p.on[x.kind]) { await end("skipped"); continue; }
    const wait = quietFor(p.quiet, now);
    if (wait) { await db.prepare("UPDATE inbox SET tries = tries - 1, next = ?2 WHERE id = ?1").bind(x.id, now + wait).run(); continue; }
    const subs = (await db.prepare("SELECT s.* FROM subs s JOIN sessions k ON k.hash = s.session AND k.user = s.user WHERE s.user = ?1 AND s.endpoint NOT IN (SELECT endpoint FROM deliveries WHERE inbox = ?2 AND state = 'sent')").bind(x.user, x.id).all()).results;
    if (!subs.length) { await end("none"); continue; }
    let retry = false;
    const text = JSON.stringify({ id: x.id, bet: x.bet, title: "Buddy Bets", body: p.hidden ? "You have a challenge update." : x.title });
    for (const s of subs) {
      let status = 0;
      try {
        const r = await env.fetch(s.endpoint, { method: "POST", headers: { authorization: await vapid(s.endpoint, env.vapid, env.contact, now), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "43200", urgency: "normal", topic: x.bet.slice(0, 32) }, body: await encrypt(text, s.p256dh, s.auth) });
        status = r.status;
      } catch { status = 0; }
      const ok = status >= 200 && status < 300;
      const gone = status === 404 || status === 410;
      if (!ok && !gone) retry = true;
      const q = [db.prepare("INSERT INTO deliveries (inbox, endpoint, state, status, at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (inbox, endpoint) DO UPDATE SET state = ?3, status = ?4, at = ?5").bind(x.id, s.endpoint, ok ? "sent" : gone ? "gone" : "failed", status, now), tally(db, ok ? "push-sent" : "push-failed")];
      if (gone) q.push(db.prepare("DELETE FROM subs WHERE endpoint = ?1").bind(s.endpoint));
      await db.batch(q);
      done += ok ? 1 : 0;
    }
    if (!retry) await end("done");
    else if (x.tries + 1 >= MAX_TRIES) await end("failed");
    else await db.prepare("UPDATE inbox SET next = ?2 WHERE id = ?1").bind(x.id, now + 60000 * 4 ** x.tries).run();
  }
  return done;
}
