import { findPlayer, type Finder, type NflPlayer } from "./nfl.ts";
import { makePlayerId } from "./roster.ts";
import type { Position } from "./stats.ts";
import { isBench, type Player, type Roster, type RosterSlot, type TeamLink } from "./types.ts";

/**
 * Sleeper's answers, turned into an ordinary Buddy Bets team. Nothing from
 * outside is trusted: every field is checked, and an odd answer is an error
 * rather than an empty team. Shapes follow Sleeper's API docs.
 */
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Raw) : {});
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const text = (v: unknown, n = 60): string => (typeof v === "string" ? v.trim().slice(0, n) : "");
export class SleeperError extends Error {}

export interface SleeperUser { id: string; name: string }
export interface SleeperLeague { id: string; name: string; season: number; teams: number }
export function readUser(v: unknown): SleeperUser | null { const o = obj(v); const id = text(o.user_id, 30); return /^\d+$/.test(id) ? { id, name: text(o.display_name) || text(o.username) || "Sleeper user" } : null; }
export function readLeagues(v: unknown): SleeperLeague[] {
  if (v === null) return [];
  if (!Array.isArray(v)) throw new SleeperError("Sleeper's league list wasn't readable.");
  return v.map(obj).filter((l) => /^\d+$/.test(text(l.league_id, 30)) && (l.sport === undefined || l.sport === "nfl")).map((l) => ({ id: text(l.league_id, 30), name: text(l.name) || "League", season: Number(l.season), teams: Number(l.total_rosters) || 0 }));
}
export interface SleeperTeam { rosterId: string; ownerId: string; owner: string; name: string; mine: boolean }
/** Teams in a league. A co-manager's team counts as theirs, and unowned teams say so. */
export function readTeams(rosters: unknown, users: unknown, me: string): SleeperTeam[] {
  if (!Array.isArray(rosters) || !rosters.length) throw new SleeperError("Sleeper didn't send this league's teams. Try again in a minute.");
  const who = new Map((Array.isArray(users) ? users : []).map(obj).map((u) => [text(u.user_id, 30), { name: text(u.display_name) || text(u.username), team: text(obj(u.metadata).team_name) }]));
  return rosters.map(obj).filter((r) => Number.isInteger(r.roster_id)).map((r) => {
    const ownerId = text(r.owner_id, 30);
    const u = who.get(ownerId);
    return { rosterId: String(r.roster_id), ownerId, owner: u?.name || "No manager", name: u?.team || (u?.name ? `Team ${u.name}` : `Team ${String(r.roster_id)}`), mine: ownerId === me || list(r.co_owners).includes(me) };
  });
}

const SLOTS: Record<string, string> = { QB: "QB", RB: "RB", WR: "WR", TE: "TE", K: "K", DEF: "DST", FLEX: "FLEX", WRRB_FLEX: "FLEX", REC_FLEX: "FLEX", SUPER_FLEX: "SF", DL: "DL", LB: "LB", DB: "DB", IDP_FLEX: "LB" };
export interface SleeperLineup {
  players: Player[]; slots: RosterSlot[]; empty: number;
  /** Sleeper ids with no certain match, with the slot they're in. */
  unknown: { id: string; slot: string }[]; scoring: Roster["scoring"]; differs: string[];
}
/** `named` holds the players someone picked by hand for ids that didn't match. */
export function readLineup(league: unknown, rosters: unknown, rosterId: string, f: Finder, named: Record<string, NflPlayer> = {}): SleeperLineup {
  const l = obj(league);
  const r = (Array.isArray(rosters) ? rosters : []).map(obj).find((x) => String(x.roster_id) === rosterId);
  if (!r) throw new SleeperError("That team isn't in the league anymore.");
  const all = list(r.players);
  if (!Array.isArray(r.players) || !all.length) throw new SleeperError("Sleeper sent this team with no players, so nothing was changed.");
  const places = list(l.roster_positions).filter((p) => !["BN", "IR", "TAXI"].includes(p));
  const starters = list(r.starters);
  const by = new Map(f.data.players.filter((p) => p.sleeper).map((p) => [p.sleeper!, p]));
  const out: SleeperLineup = { players: [], slots: [], empty: 0, unknown: [], scoring: "ppr", differs: [] };
  const seen = new Set<string>();
  const put = (id: string, slot: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const team = /^[A-Z]{2,3}$/.test(id) ? id : "";
    const p = team ? { name: `${team} defense`, position: "DST" as Position, team } : named[id] ?? by.get(id);
    if (!p) { out.unknown.push({ id, slot }); return; }
    const pid = makePlayerId(p.name, p.position);
    if (out.slots.some((x) => x.playerId === pid)) return;
    out.players.push({ id: pid, name: p.name, position: p.position, team: p.team, demo: false });
    out.slots.push({ playerId: pid, slot });
  };
  starters.forEach((id, i) => { if (id === "0" || !id) out.empty++; else put(id, SLOTS[places[i]] ?? "FLEX"); });
  const reserve = new Set(list(r.reserve));
  const taxi = new Set(list(r.taxi));
  for (const id of all) if (id !== "0") put(id, reserve.has(id) ? "IR" : taxi.has(id) ? "TAXI" : "BN");
  const s = obj(l.scoring_settings);
  const num = (k: string, d: number): number => (typeof s[k] === "number" ? (s[k] as number) : d);
  const rec = num("rec", 1);
  out.scoring = rec >= 0.75 ? "ppr" : rec >= 0.25 ? "half" : "standard";
  const base: [string, string, number][] = [["pass_td", "passing TD", 4], ["pass_yd", "passing yard", 0.04], ["pass_int", "interception", -2], ["rush_yd", "rushing yard", 0.1], ["rush_td", "rushing TD", 6], ["rec_yd", "receiving yard", 0.1], ["rec_td", "receiving TD", 6], ["fum_lost", "fumble lost", -2]];
  if (![0, 0.5, 1].includes(rec)) out.differs.push(`${rec} per catch`);
  for (const [k, label, d] of base) if (Math.abs(num(k, d) - d) > 1e-9) out.differs.push(`${num(k, d)} per ${label}`);
  if (num("bonus_rec_te", 0)) out.differs.push(`${num("bonus_rec_te", 0)} extra per tight end catch`);
  return out;
}

export interface Merged { slots: RosterSlot[]; changes: string[]; kept: string[] }
/**
 * Bring in the lineup as it is now, but leave alone anything changed here by
 * hand since the last time: moved slots, added players and removed players.
 */
export function mergeLineup(roster: Pick<Roster, "slots">, base: RosterSlot[], now: SleeperLineup, name: (id: string) => string): Merged {
  const was = new Map(base.map((x) => [x.playerId, x.slot]));
  const mine = new Map(roster.slots.map((x) => [x.playerId, x.slot]));
  const next = new Map(now.slots.map((x) => [x.playerId, x.slot]));
  const slots: RosterSlot[] = [];
  const kept: string[] = [];
  for (const [id, slot] of next) {
    const here = mine.get(id);
    const before = was.get(id);
    if (before !== undefined && here === undefined) { kept.push(id); continue; }
    if (before !== undefined && here !== undefined && here !== before && here !== slot) { slots.push({ playerId: id, slot: here }); kept.push(id); continue; }
    slots.push({ playerId: id, slot });
  }
  for (const [id, slot] of mine) if (!next.has(id) && !was.has(id)) { slots.push({ playerId: id, slot }); kept.push(id); }
  const label = new Map(now.players.map((p) => [p.id, p.name]));
  const say = (id: string) => label.get(id) ?? name(id);
  const changes = [
    ...[...next].filter(([id]) => !was.has(id)).map(([id]) => `Added ${say(id)}`), ...[...was].filter(([id]) => !next.has(id)).map(([id]) => `Dropped ${say(id)}`),
    ...[...next].filter(([id, s]) => was.has(id) && isBench(was.get(id)!) !== isBench(s)).map(([id, s]) => `${isBench(s) ? "Benched" : "Started"} ${say(id)}`),
  ].slice(0, 20);
  return { slots, changes, kept };
}
/** Reasons an update has to wait for a person. */
export function mustAsk(link: TeamLink, league: unknown, rosters: unknown): string {
  const l = obj(league);
  if (!text(l.league_id, 30)) return "Sleeper no longer has this league.";
  if (Number(l.season) !== link.season) return "This league has moved to a new season. Import the team again when it's ready.";
  const r = (Array.isArray(rosters) ? rosters : []).map(obj).find((x) => String(x.roster_id) === link.rosterId);
  if (!r) return "This team isn't in the league anymore.";
  if (text(r.owner_id, 30) !== link.ownerId) return "This team has a new manager on Sleeper. Import it again to confirm it's the right one.";
  return "";
}
/** Every 15 minutes from three hours before a kickoff to four hours after, otherwise every six hours. */
export const syncEvery = (kickoffs: string[], now: number): number => (kickoffs.some((k) => { const d = now - Date.parse(k); return d > -3 * 3600e3 && d < 4 * 3600e3; }) ? 15 * 60e3 : 6 * 3600e3);
export const searchPlayer = (f: Finder, name: string): NflPlayer | null => { const m = findPlayer(f, name); return m && "player" in m && !m.other ? m.player : null; };
