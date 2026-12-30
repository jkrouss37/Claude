// Team sharing. Linking alone shares nothing: each owner grants one team to one buddy, one way.
import { count, linked, no, packed, parse, sha, tally, text } from "./lib.js";

const BENCH = /^(BN|BE|BENCH|IR|TAXI)/i;
const POS = ["QB", "RB", "WR", "TE", "K", "DST", "DL", "LB", "DB"];
const clean = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").trim().slice(0, max) : "");

/** Only these fields are ever stored. Anything else a client sends is dropped here. */
function team(v) {
  if (typeof v !== "object" || v === null || !Array.isArray(v.players) || !v.players.length || v.players.length > 60) no(400, "That team wasn't readable.");
  const players = v.players.map((p) => ({
    id: clean(p?.id, 120), nfl: /^\d\d-\d{7}$/.test(p?.nfl ?? "") ? p.nfl : null, name: clean(p?.name, 60), position: POS.includes(p?.position) ? p.position : no(400, "That team wasn't readable."), team: clean(p?.team, 5), slot: clean(p?.slot, 10),
  }));
  if (players.some((p) => !p.id || !p.name || !p.slot || p.id.startsWith("demo-")) || new Set(players.map((p) => p.id)).size !== players.length) no(400, "That team wasn't readable.");
  const whole = (n, a, b) => (Number.isInteger(n) && n >= a && n <= b ? n : no(400, "That team wasn't readable."));
  return { name: clean(v.name, 60) || no(400, "Give the team a name first."), season: whole(v.season, 2000, 2100), week: whole(v.week, 1, 22), scoring: ["standard", "half", "ppr"].includes(v.scoring) ? v.scoring : "ppr", players };
}
const rosterId = (v) => { const id = text(v, 120, "The team"); return id.startsWith("demo") || id.startsWith("buddy:") ? no(403, "Only your own team can be shared.") : id; };

/** Bench players are dropped here unless this buddy was given them. */
const seen = (body, scope) => ({ ...body, players: scope === "bench" ? body.players : body.players.filter((p) => !BENCH.test(p.slot)) });
/** What's stored never goes past what the widest live grant allows. */
const widest = async (db, owner, roster) => (await db.prepare("SELECT MAX(CASE scope WHEN 'bench' THEN 2 ELSE 1 END) AS n FROM shares WHERE owner = ?1 AND roster = ?2 AND active = 1").bind(owner, roster).first()).n ?? 0;

async function store(db, me, id, body, base) {
  const max = await widest(db, me, id);
  if (!max) no(403, "You're not sharing that team.");
  const keep = max === 2 ? body : seen(body, "starters");
  if (!keep.players.length) no(400, "That team has no starters to share.");
  const packedBody = packed(keep, 14000, "The team");
  const hash = (await sha(packedBody)).slice(0, 24);
  const old = await db.prepare("SELECT rev, hash FROM teams WHERE owner = ?1 AND id = ?2").bind(me, id).first();
  if (old?.hash === hash) return { rev: old.rev, changed: false };
  if (old && base !== old.rev) return { conflict: true, rev: old.rev };
  const rev = (old?.rev ?? 0) + 1;
  const r = old
    ? await db.prepare("UPDATE teams SET rev = ?3, hash = ?4, body = ?5, updated = ?6 WHERE owner = ?1 AND id = ?2 AND rev = ?7 AND EXISTS (SELECT 1 FROM shares WHERE owner = ?1 AND roster = ?2 AND active = 1)").bind(me, id, rev, hash, packedBody, Date.now(), old.rev).run()
    : await db.prepare("INSERT OR IGNORE INTO teams (owner, id, rev, hash, body, updated) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM shares WHERE owner = ?1 AND roster = ?2 AND active = 1)").bind(me, id, rev, hash, packedBody, Date.now()).run();
  if (!r.meta.changes) return { conflict: true, rev: old?.rev ?? 0 };
  await tally(db, "team-publish").run();
  return { rev, changed: true };
}
/** Forget a stored team once nobody may see it. Trim its bench once nobody may see that. */
async function tidy(db, owner, roster) {
  const max = await widest(db, owner, roster);
  if (!max) { await db.prepare("DELETE FROM teams WHERE owner = ?1 AND id = ?2 AND NOT EXISTS (SELECT 1 FROM shares WHERE owner = ?1 AND roster = ?2 AND active = 1)").bind(owner, roster).run(); return; }
  if (max === 2) return;
  const t = await db.prepare("SELECT rev, body FROM teams WHERE owner = ?1 AND id = ?2").bind(owner, roster).first();
  if (!t) return;
  const body = JSON.stringify(seen(JSON.parse(t.body), "starters"));
  if (body !== t.body) await db.prepare("UPDATE teams SET body = ?3, hash = ?4, rev = rev + 1, updated = ?5 WHERE owner = ?1 AND id = ?2 AND rev = ?6").bind(owner, roster, body, (await sha(body)).slice(0, 24), Date.now(), t.rev).run();
}

export const shareCalls = {
  async share_set(db, me, body) {
    const buddy = text(body.to, 40, "The buddy");
    const id = rosterId(body.roster);
    if (body.scope !== "starters" && body.scope !== "bench") no(400, "Choose what to share.");
    const t = team(body.team);
    if (!(await linked(db, me.id, buddy))) no(403, "You need to be buddies first.");
    await count(db, `share|${me.id}`, 60, "That's enough sharing changes for today.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM shares WHERE owner = ?1 AND active = 1").bind(me.id).first()).n >= 100) no(409, "You're sharing as much as this can hold.");
    const [a, b] = me.id < buddy ? [me.id, buddy] : [buddy, me.id];
    // The link is checked again inside the write, so an unlink at the same moment wins.
    const r = await db.prepare("INSERT INTO shares (owner, buddy, roster, scope, rev, active, updated) SELECT ?1, ?2, ?3, ?4, 1, 1, ?5 WHERE EXISTS (SELECT 1 FROM links WHERE a = ?6 AND b = ?7 AND state = 'linked') ON CONFLICT (owner, buddy, roster) DO UPDATE SET scope = ?4, active = 1, rev = rev + 1, updated = ?5").bind(me.id, buddy, id, body.scope, Date.now(), a, b).run();
    if (!r.meta.changes) no(403, "You need to be buddies first.");
    await db.batch([db.prepare("DELETE FROM wants WHERE asker = ?1 AND owner = ?2").bind(buddy, me.id), tally(db, "share-set")]);
    const kept = await db.prepare("SELECT rev FROM teams WHERE owner = ?1 AND id = ?2").bind(me.id, id).first();
    const out = await store(db, me.id, id, t, Number.isInteger(body.base) ? body.base : kept?.rev ?? 0);
    await tidy(db, me.id, id);
    return out;
  },
  async share_stop(db, me, body) {
    const id = text(body.roster, 120, "The team");
    const r = typeof body.to === "string"
      ? await db.prepare("DELETE FROM shares WHERE owner = ?1 AND roster = ?2 AND buddy = ?3").bind(me.id, id, body.to).run()
      : await db.prepare("DELETE FROM shares WHERE owner = ?1 AND roster = ?2").bind(me.id, id).run();
    await tidy(db, me.id, id);
    if (r.meta.changes) await tally(db, "share-stop").run();
    return {};
  },
  async team_publish(db, me, body) {
    const id = rosterId(body.roster);
    const t = team(body.team);
    if (!(await widest(db, me.id, id))) no(403, "You're not sharing that team.");
    await count(db, `publish|${me.id}`, 200, "That's enough team updates for today.");
    return store(db, me.id, id, t, Number.isInteger(body.base) ? body.base : -1);
  },
  /** Your own stored copy, for sorting out edits made on two devices. */
  async team_mine(db, me, body) {
    const t = (await db.prepare("SELECT rev, body, updated FROM teams WHERE owner = ?1 AND id = ?2").bind(me.id, text(body.roster, 120, "The team")).first()) ?? no(404, "That team isn't shared.");
    return { rev: t.rev, updated: t.updated, team: JSON.parse(t.body) };
  },
  async team_ask(db, me, body) {
    const owner = text(body.id, 40, "The buddy");
    if (!(await linked(db, me.id, owner))) no(403, "You need to be buddies first.");
    await count(db, `want|${me.id}`, 30, "That's enough requests for today.");
    // Asking again after being ignored stays ignored, so nobody can nag.
    await db.prepare("INSERT OR IGNORE INTO wants (asker, owner, state, created) VALUES (?1, ?2, 'open', ?3)").bind(me.id, owner, Date.now()).run();
    return {};
  },
  async team_ignore(db, me, body) { await db.prepare("UPDATE wants SET state = 'ignored' WHERE asker = ?1 AND owner = ?2").bind(text(body.id, 40, "The buddy"), me.id).run(); return {}; },
};

/** Added to every sync. `have` maps team keys to revisions already held, so unchanged teams aren't sent again. */
export async function shareNews(db, me, have) {
  const known = typeof have === "object" && have !== null ? have : {};
  const [mine, theirs, wants] = await Promise.all([
    db.prepare("SELECT s.buddy, s.roster, s.scope, s.rev, t.rev AS teamRev, t.updated FROM shares s LEFT JOIN teams t ON t.owner = s.owner AND t.id = s.roster WHERE s.owner = ?1 AND s.active = 1").bind(me).all(),
    db.prepare("SELECT s.owner, u.name AS ownerName, s.roster, s.scope, s.rev AS grantRev, t.rev, t.updated, t.body FROM shares s JOIN teams t ON t.owner = s.owner AND t.id = s.roster JOIN users u ON u.id = s.owner JOIN links l ON l.state = 'linked' AND ((l.a = s.owner AND l.b = s.buddy) OR (l.a = s.buddy AND l.b = s.owner)) WHERE s.buddy = ?1 AND s.active = 1").bind(me).all(),
    db.prepare("SELECT asker, owner, state FROM wants WHERE asker = ?1 OR (owner = ?1 AND state = 'open')").bind(me).all(),
  ]);
  return {
    shares: mine.results,
    shared: theirs.results.map((t) => {
      const key = `buddy:${t.owner}:${t.roster}`;
      const stamp = `${t.grantRev}.${t.rev}`;
      const base = { key, owner: t.owner, ownerName: t.ownerName, scope: t.scope, stamp, updated: t.updated };
      return known[key] === stamp ? { ...base, same: true } : { ...base, ...seen(parse(t.body), t.scope) };
    }),
    wants: wants.results.map((w) => (w.asker === me ? { id: w.owner, mine: true } : { id: w.asker, mine: false })),
  };
}
/** Unlinking or deleting an account ends access in both directions at once. */
export const cutShares = (db, x, y) => [
  db.prepare("DELETE FROM shares WHERE (owner = ?1 AND buddy = ?2) OR (owner = ?2 AND buddy = ?1)").bind(x, y),
  db.prepare("DELETE FROM wants WHERE (asker = ?1 AND owner = ?2) OR (asker = ?2 AND owner = ?1)").bind(x, y),
  db.prepare("DELETE FROM teams WHERE owner IN (?1, ?2) AND NOT EXISTS (SELECT 1 FROM shares s WHERE s.owner = teams.owner AND s.roster = teams.id AND s.active = 1)").bind(x, y),
];
