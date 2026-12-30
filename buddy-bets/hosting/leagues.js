// Private leagues. Being in one gives nobody a buddy link or a look at anyone's roster.
import { leagueTable, RULES_VERSION, rotate } from "../src/domain/league.ts";
import { scoringRule } from "../src/domain/types.ts";
import { getStat, isStat } from "../src/domain/stats.ts";
import { count, DAY, no, parse, plain, random, tally, text } from "./lib.js";

const MAX = 24;
const league = async (db, me, id) => (await db.prepare("SELECT l.* FROM leagues l JOIN members m ON m.league = l.id AND m.user = ?2 AND m.state = 'in' WHERE l.id = ?1").bind(text(id, 40, "The league"), me.id).first()) ?? no(404, "That league isn't here.");
const bossOf = async (db, me, id) => { const l = await league(db, me, id); return l.boss === me.id ? l : no(403, "Only the commissioner can do that."); };
const people = async (db, id) => (await db.prepare("SELECT user, name, state, joined FROM members WHERE league = ?1 ORDER BY joined, user").bind(id).all()).results;
const byCode = async (db, code, now) => (await db.prepare("SELECT l.id, l.name, u.name AS boss FROM leagues l JOIN users u ON u.id = l.boss WHERE l.invite = ?1 AND l.invite_until > ?2").bind(plain(code), now).first()) ?? no(404, "That league invite has expired or been replaced. Ask for a new one.");
const year = (v) => (Number.isInteger(v) && v >= 2020 && v <= 2100 ? v : no(400, "Choose a season."));

const RESULTS = `SELECT p.*, b.state AS betState, b.sender, b.receiver, b.side, b.result, b.terms, x.state AS autoState, x.finalized,
  (SELECT outcome FROM ledger g WHERE g.bet = p.bet ORDER BY n DESC LIMIT 1) AS outcome, (SELECT a FROM ledger g WHERE g.bet = p.bet ORDER BY n DESC LIMIT 1) AS ta, (SELECT b FROM ledger g WHERE g.bet = p.bet ORDER BY n DESC LIMIT 1) AS tb
  FROM pairings p LEFT JOIN bets b ON b.id = p.bet LEFT JOIN autos x ON x.bet = p.bet`;
/** What a league member may see of a matchup: who, where it stands and the score. Never the rosters behind it. */
export function standing(p) {
  const base = { id: p.id, season: p.season, week: p.week, a: p.a, b: p.b };
  const f = parse(p.frozen);
  if (f) return { ...base, ...f };
  if (!p.b) return { ...base, state: "bye", winner: null, final: false };
  if (p.state === "passed" || p.state === "void") return { ...base, state: p.state, winner: null, final: false };
  if (!p.betState || p.betState === "cancelled") return { ...base, state: "open", winner: null, final: false };
  if (p.betState !== "settled") return { ...base, state: p.betState, bet: p.bet, winner: null, final: false };
  const sideA = p.side === "A" ? p.sender : p.receiver;
  const sideB = p.side === "A" ? p.receiver : p.sender;
  const winner = p.outcome === "push" ? "push" : p.outcome === "A" ? sideA : p.outcome === "B" ? sideB : null;
  const byHand = parse(p.result)?.by !== "auto";
  const mine = p.a === sideA;
  return { ...base, state: "settled", bet: p.bet, winner, final: byHand || p.autoState === "final" || (p.finalized ?? null) !== null, scoreA: mine ? p.ta : p.tb, scoreB: mine ? p.tb : p.ta, line: parse(p.terms)?.line ?? "0", lineOn: mine ? "a" : "b" };
}

export const openLeagueCalls = { async league_peek(db, body) { const l = await byCode(db, body.code, Date.now()); return { name: l.name, boss: l.boss }; } };
export const leagueCalls = {
  async league_new(db, me, body) {
    const name = text(body.name, 40, "A league name").trim() || no(400, "Give the league a name.");
    await count(db, `league|${me.id}`, 5, "That's enough new leagues for today.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM members WHERE user = ?1 AND state = 'in'").bind(me.id).first()).n >= 10) no(409, "You can be in up to 10 leagues.");
    const id = random(16); const now = Date.now();
    await db.batch([
      db.prepare("INSERT INTO leagues (id, name, season, boss, invite, invite_until, rules, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)").bind(id, name, year(body.season), me.id, random(12), now + 7 * DAY, RULES_VERSION, now),
      db.prepare("INSERT INTO members (league, user, name, state, joined) VALUES (?1, ?2, ?3, 'in', ?4)").bind(id, me.id, me.name, now), tally(db, "league-new"),
    ]);
    return { id };
  },
  async league_join(db, me, body) {
    const now = Date.now();
    const l = await byCode(db, body.code, now);
    if ((await db.prepare("SELECT COUNT(*) AS n FROM members WHERE user = ?1 AND state = 'in'").bind(me.id).first()).n >= 10) no(409, "You can be in up to 10 leagues.");
    const r = await db.prepare("INSERT INTO members (league, user, name, state, joined) SELECT ?1, ?2, ?3, 'in', ?4 WHERE (SELECT COUNT(*) FROM members WHERE league = ?1 AND state = 'in') < ?5 ON CONFLICT (league, user) DO UPDATE SET state = 'in', name = ?3, ended = NULL WHERE state <> 'removed'").bind(l.id, me.id, me.name, now, MAX).run();
    if (!r.meta.changes) { const m = await db.prepare("SELECT state FROM members WHERE league = ?1 AND user = ?2").bind(l.id, me.id).first(); if (m?.state !== "in") no(409, m ? "The commissioner removed you from this league." : `This league is full. It holds ${MAX}.`); }
    return { id: l.id, name: l.name };
  },
  async league_invite(db, me, body) {
    const l = await bossOf(db, me, body.id);
    const code = body.off === true ? null : random(12);
    await db.prepare("UPDATE leagues SET invite = ?2, invite_until = ?3 WHERE id = ?1").bind(l.id, code, code ? Date.now() + 7 * DAY : null).run();
    return { invite: code };
  },
  async league_leave(db, me, body) {
    const l = await league(db, me, body.id);
    const others = (await people(db, l.id)).filter((m) => m.state === "in" && m.user !== me.id);
    if (l.boss === me.id && others.length) no(409, "Hand the league to someone else first.");
    await out(db, l.id, me.id, "left");
    return {};
  },
  async league_remove(db, me, body) {
    const l = await bossOf(db, me, body.id);
    const user = text(body.user, 40, "The member");
    if (user === me.id) no(400, "Leave the league instead.");
    await out(db, l.id, user, "removed");
    return {};
  },
  async league_transfer(db, me, body) {
    const l = await bossOf(db, me, body.id);
    const r = await db.prepare("UPDATE leagues SET boss = ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM members WHERE league = ?1 AND user = ?2 AND state = 'in')").bind(l.id, text(body.user, 40, "The member")).run();
    return r.meta.changes ? {} : no(404, "They aren't in this league.");
  },
  async league_season(db, me, body) {
    const l = await bossOf(db, me, body.id);
    if (year(body.season) <= l.season) no(409, "Choose a later season. Earlier ones stay as they are.");
    await db.prepare("UPDATE leagues SET season = ?2, rules = ?3 WHERE id = ?1").bind(l.id, body.season, RULES_VERSION).run();
    return {};
  },
  async league_round(db, me, body) {
    const l = await bossOf(db, me, body.id);
    const now = Date.now();
    const week = Number.isInteger(body.week) && body.week >= 1 && body.week <= 22 ? body.week : no(400, "Choose a week.");
    if (!isStat(body.stat)) no(400, "Choose a stat.");
    const fantasy = getStat(body.stat).aggregate === "fantasy";
    let scoring = null;
    if (fantasy) { try { scoring = JSON.stringify(scoringRule(body.scoring)); } catch { no(400, "The scoring rules weren't readable."); } }
    if (!Number.isInteger(body.points) || body.points < 1 || body.points > 1e6) no(400, "Points must be a whole number above 0.");
    if (!Number.isFinite(body.lock) || body.lock <= now || body.lock > now + 60 * DAY) no(400, "Choose a lock time that hasn't passed.");
    const first = await db.prepare("SELECT points FROM rounds WHERE league = ?1 AND season = ?2 ORDER BY week LIMIT 1").bind(l.id, l.season).first();
    if (first && first.points !== body.points) no(409, `Every week this season is for ${first.points} points, so the standings stay fair.`);
    const ids = (await people(db, l.id)).filter((m) => m.state === "in").map((m) => m.user);
    if (ids.length < 2) no(409, "A league needs at least two people.");
    let pairs;
    if (Array.isArray(body.pairs)) {
      pairs = body.pairs.map((p) => [p?.[0], p?.[1] ?? null]);
      const flat = pairs.flat().filter(Boolean);
      if (new Set(flat).size !== flat.length || flat.length !== ids.length || flat.some((x) => !ids.includes(x)) || pairs.filter((p) => !p[1]).length > ids.length % 2) no(400, "Everyone needs exactly one matchup, with at most one bye.");
    } else pairs = rotate(ids, (await db.prepare("SELECT COUNT(*) AS n FROM rounds WHERE league = ?1 AND season = ?2 AND week <> ?3").bind(l.id, l.season, week).first()).n);
    if (await db.prepare("SELECT 1 AS x FROM pairings WHERE league = ?1 AND season = ?2 AND week = ?3 AND bet IS NOT NULL LIMIT 1").bind(l.id, l.season, week).first()) no(409, "Someone has already sent a challenge this week, so it can't be changed.");
    await db.batch([
      db.prepare("DELETE FROM pairings WHERE league = ?1 AND season = ?2 AND week = ?3 AND bet IS NULL").bind(l.id, l.season, week),
      db.prepare("INSERT INTO rounds (league, season, week, stat, scoring, points, lock, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (league, season, week) DO UPDATE SET stat = ?4, scoring = ?5, points = ?6, lock = ?7").bind(l.id, l.season, week, body.stat, scoring, body.points, body.lock, now),
      ...pairs.map(([a, b]) => db.prepare("INSERT INTO pairings (id, league, season, week, a, b, state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open')").bind(random(16), l.id, l.season, week, a, b)),
    ]);
    return {};
  },
  /** Sit a week out before it locks. */
  async league_pass(db, me, body) {
    const r = await db.prepare("UPDATE pairings SET state = 'passed' WHERE id = ?1 AND (a = ?2 OR b = ?2) AND state = 'open' AND (bet IS NULL OR bet IN (SELECT id FROM bets WHERE state IN ('declined', 'cancelled'))) AND EXISTS (SELECT 1 FROM rounds r WHERE r.league = pairings.league AND r.season = pairings.season AND r.week = pairings.week AND r.lock > ?3)").bind(text(body.pairing, 40, "The matchup"), me.id, Date.now()).run();
    return r.meta.changes ? {} : no(409, "That matchup can't be skipped now.");
  },
  async league_view(db, me, body) {
    const l = await league(db, me, body.id);
    const season = Number.isInteger(body.season) ? body.season : l.season;
    const [who, rounds, pairs, seasons] = await Promise.all([
      people(db, l.id), db.prepare("SELECT season, week, stat, scoring, points, lock FROM rounds WHERE league = ?1 AND season = ?2 ORDER BY week").bind(l.id, season).all(),
      db.prepare(`${RESULTS} WHERE p.league = ?1 AND p.season = ?2 ORDER BY p.week, p.id`).bind(l.id, season).all(), db.prepare("SELECT DISTINCT season FROM rounds WHERE league = ?1 ORDER BY season DESC").bind(l.id).all(),
    ]);
    const matches = pairs.results.map(standing).map((m) => (m.a === me.id || m.b === me.id ? m : { ...m, bet: undefined }));
    return {
      id: l.id, name: l.name, boss: l.boss, season, current: l.season, rules: l.rules, seasons: [...new Set([l.season, ...seasons.results.map((s) => s.season)])].sort((x, y) => y - x),
      invite: l.boss === me.id && l.invite && l.invite_until > Date.now() ? l.invite : null, inviteUntil: l.boss === me.id ? l.invite_until : null,
      members: who.map((m) => ({ id: m.user, name: m.name, in: m.state === "in" })), rounds: rounds.results.map((r) => ({ ...r, scoring: parse(r.scoring) })), matches,
      table: leagueTable(matches, who.filter((m) => m.state === "in" || matches.some((x) => x.a === m.user || x.b === m.user)).map((m) => m.user)),
    };
  },
};
/** Finished results stay. Matchups that hadn't been accepted become void. */
async function out(db, id, user, state) {
  await db.batch([
    db.prepare("UPDATE members SET state = ?3, ended = ?4 WHERE league = ?1 AND user = ?2 AND state = 'in'").bind(id, user, state, Date.now()),
    db.prepare("UPDATE bets SET state = 'cancelled', rev = rev + 1, updated = ?3 WHERE state = 'sent' AND id IN (SELECT bet FROM pairings WHERE league = ?1 AND (a = ?2 OR b = ?2))").bind(id, user, Date.now()),
    db.prepare("UPDATE pairings SET state = 'void' WHERE league = ?1 AND (a = ?2 OR b = ?2) AND b IS NOT NULL AND state = 'open' AND (bet IS NULL OR bet IN (SELECT id FROM bets WHERE state IN ('declined', 'cancelled')))").bind(id, user),
  ]);
}

/** Check a challenge against the matchup it claims to settle. */
export async function pairingFor(db, me, body, now) {
  const p = (await db.prepare("SELECT p.*, r.stat, r.scoring, r.points, r.lock, b.state AS betState FROM pairings p JOIN rounds r ON r.league = p.league AND r.season = p.season AND r.week = p.week LEFT JOIN bets b ON b.id = p.bet WHERE p.id = ?1").bind(text(body.pairing, 40, "The matchup")).first()) ?? no(404, "That league matchup isn't here.");
  if (!p.b || ![p.a, p.b].includes(me.id) || body.to !== (p.a === me.id ? p.b : p.a)) no(403, "That league matchup is between two other people.");
  if (now >= p.lock) no(409, "This week's league matchups have locked.");
  if (p.state !== "open" || (p.bet && !["declined", "cancelled"].includes(p.betState))) no(409, "There's already a challenge for this league matchup.");
  const t = body.terms ?? {};
  if (t.statId !== p.stat || t.points !== p.points || t.week !== p.week || t.season !== p.season || JSON.stringify(t.scoring?.weights ?? null) !== JSON.stringify(parse(p.scoring)?.weights ?? null) || JSON.stringify(t.scoring?.bonuses ?? null) !== JSON.stringify(parse(p.scoring)?.bonuses ?? null)) no(409, "This doesn't match the week's league rules. Start it from the league page.");
  return p;
}
export const leagueList = async (db, me) => (await db.prepare("SELECT l.id, l.name, l.season, l.boss = ?1 AS mine, (SELECT COUNT(*) FROM pairings p JOIN rounds r ON r.league = p.league AND r.season = p.season AND r.week = p.week LEFT JOIN bets b ON b.id = p.bet WHERE p.league = l.id AND p.season = l.season AND p.state = 'open' AND p.b IS NOT NULL AND (p.a = ?1 OR p.b = ?1) AND r.lock > ?2 AND (p.bet IS NULL OR b.state IN ('declined', 'cancelled'))) AS todo FROM leagues l JOIN members m ON m.league = l.id WHERE m.user = ?1 AND m.state = 'in' ORDER BY l.created").bind(me, Date.now()).all()).results.map((l) => ({ ...l, mine: !!l.mine }));

/** Before an account is erased: keep league scores, lose the person. */
export async function forgetMember(db, user) {
  const rows = (await db.prepare(`${RESULTS} WHERE p.a = ?1 OR p.b = ?1`).bind(user).all()).results;
  const ghost = `gone-${random(10)}`;
  const q = [];
  const kept = [];
  for (const p of rows) {
    const s = standing(p);
    const swap = (x) => (x === user ? ghost : x);
    const keep = s.state === "settled" ? { state: "settled", winner: swap(s.winner), final: true, scoreA: s.scoreA, scoreB: s.scoreB, line: s.line, lineOn: s.lineOn } : s.b ? { state: "void", winner: null, final: false } : null;
    kept.push({ id: p.id, a: swap(p.a), b: swap(p.b), frozen: keep && JSON.stringify(keep) });
  }
  // A few statements however long the history is: the free plan allows 50 queries a request.
  for (let i = 0; i < kept.length; i += 200) q.push(db.prepare("UPDATE pairings SET (a, b, bet, frozen) = (SELECT json_extract(j.value, '$.a'), json_extract(j.value, '$.b'), NULL, json_extract(j.value, '$.frozen') FROM json_each(?1) j WHERE json_extract(j.value, '$.id') = pairings.id) WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))").bind(JSON.stringify(kept.slice(i, i + 200))));
  q.push(
    db.prepare("UPDATE leagues SET boss = COALESCE((SELECT m.user FROM members m WHERE m.league = leagues.id AND m.state = 'in' AND m.user <> ?1 ORDER BY m.joined LIMIT 1), boss) WHERE boss = ?1").bind(user),
    db.prepare("UPDATE members SET user = ?2, name = 'Former member', state = 'left' WHERE user = ?1").bind(user, ghost),
  );
  for (const t of ["pairings", "rounds"]) q.push(db.prepare(`DELETE FROM ${t} WHERE league IN (SELECT id FROM leagues WHERE boss = ?1)`).bind(user));
  q.push(db.prepare("DELETE FROM members WHERE league IN (SELECT id FROM leagues WHERE boss = ?1)").bind(user), db.prepare("DELETE FROM leagues WHERE boss = ?1").bind(user));
  return q;
}
