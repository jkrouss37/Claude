// Is it still too early for anyone to know the result? Answered from the server's own schedule and stats,
// whether or not a challenge can settle itself, and whatever the app that sent it says.
import { fixTeam } from "../src/domain/nfl.ts";
import { seasonOf } from "../src/domain/rivalry.ts";
import { parse } from "./lib.js";

const ALIAS = { JAC: "JAX", WSH: "WAS", GNB: "GB", KAN: "KC", SFO: "SF", NWE: "NE", NOR: "NO", TAM: "TB", LVR: "LV" };
const team = (t) => { const u = String(t ?? "").trim().toUpperCase(); return ALIAS[u] ?? fixTeam(u); };
const BEGUN = ["live", "final", "suspended"];

/**
 * `mapped` is the app's own player-to-game list. It can only add games to check, never remove one.
 * Returns { why } when it's too late, or { lock, ids } with the earliest kickoff that's known.
 *  - A player's game is found from his team, the app's list and, once stats are in, his name.
 *  - A postponed game hasn't started. A suspended one has. A cancelled one can't be used.
 *  - A player who can't be placed closes with the first kickoff of that week.
 *  - With no schedule at all for the week it stays open, unless a later week has already begun.
 */
export async function gate(db, c, mapped, now) {
  const players = [...c.sideA, ...c.sideB].filter((p) => !(c.demo && p.id.startsWith("demo-")));
  if (!players.length) return { lock: null, ids: [] };
  const over = `Week ${c.week} of ${c.season} is already over, so it's too late for this challenge.`;
  const games = (await db.prepare("SELECT id, kickoff, status, json_extract(body, '$.home') AS home, json_extract(body, '$.away') AS away, json_extract(body, '$.complete') AS done FROM games WHERE season = ?1 AND week = ?2").bind(c.season, c.week).all()).results;
  if (!games.length) {
    if (seasonOf(now) > c.season) return { why: over };
    const later = await db.prepare("SELECT 1 AS x FROM games WHERE (season > ?1 OR (season = ?1 AND week > ?2)) AND (status IN ('live', 'final') OR (status = 'scheduled' AND kickoff <= ?3)) LIMIT 1").bind(c.season, c.week, now).first();
    return later ? { why: over } : { lock: null, ids: [] };
  }
  const by = new Map(games.map((g) => [g.id, g]));
  // Where the finished files say each named player really was.
  const played = games.some((g) => g.done) ? (await db.prepare("SELECT g.id, lower(json_extract(p.value, '$.n')) AS name, json_extract(p.value, '$.p') AS position FROM games g, json_each(g.body, '$.players') p WHERE g.season = ?1 AND g.week = ?2 AND lower(json_extract(p.value, '$.n')) IN (SELECT lower(value) FROM json_each(?3))").bind(c.season, c.week, JSON.stringify(players.map((p) => p.name))).all()).results : [];
  const begun = (g) => BEGUN.includes(g.status) || (g.status === "scheduled" && g.kickoff <= now);
  const first = games.filter((g) => g.status !== "postponed" && g.status !== "cancelled").sort((a, b) => a.kickoff - b.kickoff)[0];
  const used = new Map();
  for (const p of players) {
    const t = team(p.team);
    const own = [by.get(mapped?.[p.id]?.game), ...games.filter((g) => t && (g.home === t || g.away === t)), ...played.filter((x) => x.name === p.name.toLowerCase() && x.position === p.position).map((x) => by.get(x.id))].filter(Boolean);
    if (own.some((g) => g.status === "cancelled")) return { why: `${p.name}'s game was cancelled, so this challenge can't go ahead.` };
    if (own.some(begun)) return { why: `${p.name}'s game has already started, so it's too late for this challenge.` };
    if (!own.length && first) {
      if (begun(first)) return { why: `Week ${c.week} has started and ${p.name} couldn't be matched to a game. Check his team, then try again.` };
      own.push(first);
    }
    for (const g of own) used.set(g.id, g);
  }
  const locks = [...used.values()].filter((g) => g.status === "scheduled").map((g) => g.kickoff);
  return { lock: locks.length ? Math.min(...locks) : null, ids: [...used.keys()] };
}
/** The same question for an offer that's already out, against the schedule as it is now. */
export async function gateOffer(db, c, bet, now) {
  const auto = parse((await db.prepare("SELECT players FROM autos WHERE bet = ?1").bind(bet).first())?.players);
  return gate(db, c, auto?.players, now);
}
/** For sync: when an open offer closes. A postponed game holds nothing closed. */
export const LOCK = "(SELECT MIN(g.kickoff) FROM auto_games ag JOIN games g ON g.id = ag.game WHERE ag.bet = b.id AND g.status = 'scheduled')";
