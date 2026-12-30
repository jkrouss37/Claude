// Inbox entries, one per person per change. The row is also the queue for push alerts.
import { no, parse, text } from "./lib.js";
export const KINDS = ["sent", "accepted", "completed", "corrected"];
const DEFAULTS = { on: { sent: true, accepted: true, completed: true, corrected: true }, quiet: null, hidden: false };
export const prefsOf = async (db, user) => { const p = parse((await db.prepare("SELECT body FROM prefs WHERE user = ?1").bind(user).first())?.body, {}); return { ...DEFAULTS, ...p, on: { ...DEFAULTS.on, ...p.on } }; };

/**
 * A statement for the same batch as the change it reports. It only writes if
 * that exact change went through, so neither can happen without the other.
 */
export const event = (db, bet, rev, log, user, kind, title) => db.prepare("INSERT OR IGNORE INTO inbox (id, user, bet, rev, kind, title, at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM bets WHERE id = ?3 AND rev = ?4 AND log = ?8)").bind(`${bet}:${rev}:${kind}:${user}`, user, bet, rev, kind, title.slice(0, 160), Date.now(), log);

export async function inboxNews(db, me) {
  const [list, unread, prefs] = await Promise.all([
    db.prepare("SELECT id, bet, kind, title, at, seen FROM inbox WHERE user = ?1 ORDER BY at DESC LIMIT 40").bind(me).all(),
    db.prepare("SELECT COUNT(*) AS n FROM inbox WHERE user = ?1 AND seen = 0").bind(me).first(),
    prefsOf(db, me),
  ]);
  return { inbox: list.results.map((x) => ({ ...x, seen: !!x.seen })), unread: unread.n, prefs };
}
const time = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : no(400, "Use a time like 22:00."));
export const inboxCalls = {
  async inbox_seen(db, me, body) {
    if (typeof body.id === "string") await db.prepare("UPDATE inbox SET seen = 1, opened = COALESCE(opened, CASE WHEN ?3 THEN ?4 END) WHERE id = ?1 AND user = ?2").bind(body.id, me.id, body.push === true ? 1 : 0, Date.now()).run();
    else await db.prepare("UPDATE inbox SET seen = 1 WHERE user = ?1 AND seen = 0").bind(me.id).run();
    return {};
  },
  async prefs_set(db, me, body) {
    const on = Object.fromEntries(KINDS.map((k) => [k, body.on?.[k] !== false]));
    let quiet = null;
    if (body.quiet) {
      const tz = text(body.quiet.tz, 60, "The time zone");
      try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { no(400, "That time zone isn't known."); }
      quiet = { from: time(body.quiet.from), to: time(body.quiet.to), tz };
    }
    await db.prepare("INSERT INTO prefs (user, body) VALUES (?1, ?2) ON CONFLICT (user) DO UPDATE SET body = ?2").bind(me.id, JSON.stringify({ on, quiet, hidden: body.hidden === true })).run();
    return {};
  },
};
