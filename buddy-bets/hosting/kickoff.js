// Is it still too early for anyone to know the result? Answered from the server's own schedule, rosters and stats,
// whether or not a challenge can settle itself. Send, counter, accept and sync all get their answer here.
import { fixTeam } from "../src/domain/nfl.ts";
import { seasonOf, weekOf } from "../src/domain/rivalry.ts";
import { nameKey } from "../src/domain/roster.ts";
import { parse } from "./lib.js";

const ALIAS = { JAC: "JAX", WSH: "WAS", GNB: "GB", KAN: "KC", SFO: "SF", NWE: "NE", NOR: "NO", TAM: "TB", LVR: "LV" };
const team = (t) => { const u = String(t ?? "").trim().toUpperCase(); return ALIAS[u] ?? fixTeam(u); };
/** Statuses that mean play has started. */
export const BEGUN = ["live", "final", "suspended"];
const OFF = ["cancelled", "unlisted"];
/** The kickoff that counts. A postponed game has none until its time really changes. */
const time = (g) => (g.status === "scheduled" || (g.status === "postponed" && g.orig !== null && g.kickoff !== g.orig) ? g.kickoff : null);
/** The one definition of "begun". Once play has started, a new status or a resume time never undoes it. */
export const begun = (g, now) => !!g.began || BEGUN.includes(g.status) || (time(g) !== null && time(g) <= now);
const name = (g) => `${g.away} at ${g.home}`;
const all = async (q) => (await q.all()).results;
const wk = (c) => c.season * 100 + c.week;

/**
 * offers: [{ c, mapped?, kept? }]
 *   mapped  the app's own player-to-game list, at send. Never trusted: it adds games to check and proves nothing.
 *   kept    games checked when the offer was sent. They're checked again against how they stand now.
 * Returns for each { why } when it's too late, or { closes, note, ids }: the next kickoff that closes it if one is
 * known, anything both people should know, and the games to keep.
 *
 *  - A player is placed by the roster list the server got with the schedule. Only for a week with no such list
 *    do his latest stats place him, and failing those the team written on the challenge.
 *  - A player who can't be placed closes with the first game of that week, whatever game the app says he's in.
 *  - Postponed: open until there's a new time. Suspended: started. Cancelled or gone from the schedule: refused.
 *  - A week with no schedule is closed once it's the current week or a later one has begun.
 */
export async function gates(db, offers, now) {
  if (!offers.length) return [];
  const list = offers.map((o) => ({ ...o, players: [...o.c.sideA, ...o.c.sideB].filter((p) => !(o.c.demo && p.id.startsWith("demo-"))) }));
  const weeks = JSON.stringify([...new Set(list.map((o) => wk(o.c)))]);
  const games = await all(db.prepare("SELECT id, season, week, kickoff, status, orig, began, json_extract(body, '$.home') AS home, json_extract(body, '$.away') AS away, json_extract(body, '$.complete') AS done, json_type(body, '$.who') AS who FROM games WHERE season * 100 + week IN (SELECT value FROM json_each(?1)) OR id IN (SELECT value FROM json_each(?2))").bind(weeks, JSON.stringify([...new Set(list.flatMap((o) => o.kept ?? []))])));
  const by = new Map(games.map((g) => [g.id, g]));
  const inWeek = new Map();
  for (const g of games) { const k = wk(g); inWeek.set(k, [...(inWeek.get(k) ?? []), g]); }
  const people = list.flatMap((o) => o.players);
  const listed = new Set(games.filter((g) => g.who).map(wk));
  const roster = listed.size ? await all(db.prepare("SELECT g.id, g.season, g.week, w.key AS nfl, json_extract(w.value, '$[0]') AS name, json_extract(w.value, '$[1]') AS position, json_extract(w.value, '$[2]') AS team FROM games g, json_each(g.body, '$.who') w WHERE g.season * 100 + g.week IN (SELECT value FROM json_each(?1)) AND json_extract(w.value, '$[0]') IN (SELECT value FROM json_each(?2))").bind(weeks, JSON.stringify([...new Set(people.map((p) => nameKey(p.name)))]))) : [];
  // Where finished files say each named player was. Earlier weeks only matter when a week came without rosters.
  const bare = list.some((o) => inWeek.has(wk(o.c)) && !listed.has(wk(o.c)));
  const played = bare || games.some((g) => g.done) ? await all(db.prepare(`SELECT g.id, g.season, g.week, p.key AS nfl, lower(json_extract(p.value, '$.n')) AS name, json_extract(p.value, '$.p') AS position, json_extract(p.value, '$.t') AS team FROM games g, json_each(g.body, '$.players') p WHERE ${bare ? "g.season IN (SELECT value / 100 FROM json_each(?1))" : "g.season * 100 + g.week IN (SELECT value FROM json_each(?1))"} AND lower(json_extract(p.value, '$.n')) IN (SELECT lower(value) FROM json_each(?2)) ORDER BY g.week`).bind(weeks, JSON.stringify([...new Set(people.map((p) => p.name))]))) : [];
  // Every other week that's loaded, for offers about a week that isn't.
  const others = list.some((o) => !inWeek.has(wk(o.c))) ? await all(db.prepare("SELECT season, week, kickoff, status, orig, began FROM games")) : [];
  return list.map((o) => {
    const { c, players } = o;
    if (!players.length) return { closes: null, note: "", ids: [] };
    const over = `Week ${c.week} of ${c.season} is already over, so it's too late for this challenge.`;
    const slate = inWeek.get(wk(c)) ?? [];
    const used = new Map();
    let weekly = null;
    if (!slate.length) {
      if (seasonOf(now) > c.season) return { why: over };
      const later = others.filter((g) => wk(g) > wk(c));
      if (later.some((g) => begun(g, now))) return { why: over };
      if (others.some((g) => g.season === c.season) && seasonOf(now) === c.season && c.week <= weekOf(now, 22)) return { why: `The week ${c.week} schedule isn't loaded, so there's no telling whether games have started. Try again later, or pick another week.` };
      weekly = Math.min(...later.map(time).filter((t) => t !== null), Infinity);
    }
    for (const p of slate.length ? players : []) {
      const key = nameKey(p.name);
      const said = team(p.team);
      const at = (t) => slate.filter((g) => g.home === t || g.away === t);
      const rows = played.filter((x) => x.season === c.season && x.name === p.name.toLowerCase() && x.position === p.position);
      const pick = (xs) => { const same = xs.filter((x) => team(x.team) === said); return same.length ? same : xs; };
      let placed;
      if (listed.has(wk(c))) placed = pick(roster.filter((x) => wk(x) === wk(c) && x.name === key && x.position === p.position)).map((x) => by.get(x.id));
      else {
        const last = pick([...new Map(rows.filter((x) => x.week <= c.week).map((x) => [x.nfl, x])).values()]);
        placed = last.length ? last.flatMap((x) => at(team(x.team))) : at(said);
      }
      const own = [...placed, ...at(said), ...rows.filter((x) => x.week === c.week).map((x) => by.get(x.id)), by.get(o.mapped?.[p.id]?.game)].filter(Boolean);
      const off = own.find((g) => OFF.includes(g.status));
      if (off) return { why: off.status === "cancelled" ? `${p.name}'s game was cancelled, so this challenge can't go ahead.` : `${name(off)} isn't on the NFL schedule anymore. It may have been moved or cancelled, so this challenge can't go ahead.` };
      const susp = own.find((g) => g.status === "suspended");
      if (susp) return { why: `${name(susp)} started and was suspended, so it's too late for this challenge.` };
      if (own.some((g) => begun(g, now))) return { why: `${p.name}'s game has already started, so it's too late for this challenge.` };
      if (!placed.length) {
        if (slate.some((g) => begun(g, now))) return { why: `Week ${c.week} has started and ${p.name} couldn't be matched to a game. Check his name and team, then try again.` };
        weekly = Math.min(weekly ?? Infinity, ...slate.filter((g) => !OFF.includes(g.status)).map(time).filter((t) => t !== null));
      }
      for (const g of own) used.set(g.id, g);
    }
    for (const id of o.kept ?? []) {
      const g = by.get(id);
      if (!g || used.has(id)) continue;
      if (OFF.includes(g.status)) return { why: `${name(g)} was ${g.status === "cancelled" ? "cancelled" : "taken off the NFL schedule"}, so this challenge can't go ahead.` };
      if (begun(g, now)) return { why: `${name(g)} has already started, so it's too late for this challenge.` };
      used.set(id, g);
    }
    const closes = Math.min(weekly ?? Infinity, ...[...used.values()].map(time).filter((t) => t !== null));
    const waits = [...used.values()].filter((g) => g.status === "postponed");
    const note = waits.length ? `${waits.map(name).join(" and ")} ${waits.length > 1 ? "were" : "was"} postponed.${Number.isFinite(closes) ? "" : " There's no new kickoff time yet, so this offer is still open."}` : "";
    return { closes: Number.isFinite(closes) ? closes : null, note, ids: [...used.keys()] };
  });
}
/** A new offer, before it's sent. */
export const gate = async (db, c, mapped, now) => (await gates(db, [{ c, mapped }], now))[0];
/** An offer that's already out, against the schedule as it is now. */
export async function gateOffer(db, c, bet, now) {
  const kept = (await all(db.prepare("SELECT game FROM auto_games WHERE bet = ?1").bind(bet))).map((g) => g.game);
  return (await gates(db, [{ c, kept }], now))[0];
}
/** For sync: whether each open offer can still be accepted, in the same words accepting it would use. */
export async function gateRows(db, rows, now) {
  const sent = rows.filter((b) => b.state === "sent").flatMap((b) => { const c = parse(b.terms); return Array.isArray(c?.sideA) && Array.isArray(c?.sideB) ? [{ id: b.id, c, kept: b.kept ? b.kept.split(",") : [] }] : []; });
  const got = await gates(db, sent, now);
  return new Map(sent.map((o, i) => [o.id, got[i]]));
}
export const KEPT = "(SELECT group_concat(game) FROM auto_games WHERE bet = b.id)";
/**
 * What an app is told about an offer. Apps from before `gate` go only by `track.lock`, so it always matches `closes`:
 * a refused offer is already closed, and one waiting on a postponed game carries no kickoff. An offer settled by hand
 * has no track, so those apps keep showing Accept on a closed one. The server refuses it and says why.
 * `old` apps also can't read "unlisted", so they get the nearest status they know. The reason beside it stays exact.
 */
export function gateView(g, track, now, old = false) {
  const t = track && old ? { ...track, games: (track.games ?? []).map((x) => (x.status === "unlisted" ? { ...x, status: "cancelled" } : x)) } : track;
  if (!g) return t ? { track: t } : {};
  const closes = g.why ? Math.min(now, t?.lock || now) : g.closes;
  return { ...(t && closes ? { track: { ...t, lock: closes } } : {}), ...(closes ? { closes } : {}), gate: { open: !g.why, why: g.why ?? "", note: g.why ? "" : g.note } };
}
