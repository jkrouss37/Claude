import { add, dec, type Dec, decStr, neg, sign, sub } from "../engine/decimal.ts";
import { neededFor, tally } from "./challenge.ts";
import { nameKey } from "./roster.ts";
import { type Component, getStat } from "./stats.ts";
import type { Challenge, FinalLine } from "./types.ts";

/** Bump when a change here could alter a settled result. Stored with every ledger entry. */
export const SCORING_VERSION = 1;

/**
 * One game in the shape every stats provider is turned into. Times are UTC.
 * `complete` means the full player stats are in, which can be well after the score is.
 */
export interface FeedPlayer { n: string; p: string; t: string; s: Partial<Record<Component, number>> }
export interface FeedGame {
  id: string; season: number; type: "REG" | "POST"; week: number; kickoff: string; home: string; away: string;
  status: "scheduled" | "live" | "final" | "postponed" | "suspended" | "cancelled" | "unlisted"; period?: string; clock?: string; score?: [away: number, home: number];
  complete: boolean; asOf: string; players: Record<string, FeedPlayer>;
  /** Everyone on either roster, by league id: name key, position, team. This is how the server knows who plays where. */
  who?: Record<string, [name: string, position: string, team: string]>;
}
/** Fixed when a challenge is sent: which league player and which game settle it. */
export interface Auto { v: 1; players: Record<string, { nfl: string; game: string }> }

/** Stats the postgame feed reports for every player. Others are settled by hand. */
export const AUTO_COMPONENTS: readonly Component[] = ["passYds", "passTD", "comp", "att", "int", "rushYds", "rushTD", "car", "recYds", "recTD", "rec", "tgt", "fumLost", "fg", "xp"];
export function autoReason(c: Pick<Challenge, "statId" | "sideA" | "sideB" | "scoring" | "demo">): string {
  if (c.demo) return "Demo players are made up.";
  for (const p of [...c.sideA, ...c.sideB]) {
    const need = neededFor(c as Challenge, p);
    if (!need.length) return `${p.name} has no stats this can score.`;
    if (need.some((x) => !AUTO_COMPONENTS.includes(x))) return `${getStat(c.statId).label} isn't in the automatic stats.`;
  }
  return "";
}

export interface TrackGame { id: string; home: string; away: string; kickoff: string; status: FeedGame["status"]; period: string; clock: string; complete: boolean }
export interface Track {
  state: "scheduled" | "live" | "awaiting" | "ready" | "review"; reason: string; games: TrackGame[];
  /** Totals so far, before the line. Missing players count as nothing yet, and are named. */
  a: string; b: string; margin: string; missing: string[]; lines: Record<string, FinalLine>; updated: string | null;
}

/**
 * Work out where a challenge stands from the games it depends on.
 * "ready" is the only state that may settle, and it needs every game final,
 * every stat file complete and a real stat line for every player.
 */
export function track(c: Challenge, auto: Auto, games: Record<string, FeedGame | undefined>, now: number): Track {
  const all = [...c.sideA, ...c.sideB];
  const ids = [...new Set(all.map((p) => auto.players[p.id]?.game).filter(Boolean))];
  const gs = ids.map((i) => games[i]).filter((g): g is FeedGame => !!g);
  const show: TrackGame[] = gs.map((g) => ({ id: g.id, home: g.home, away: g.away, kickoff: g.kickoff, status: g.status, period: g.period ?? "", clock: g.clock ?? "", complete: g.complete }));
  const lines: Record<string, FinalLine> = {};
  const missing: string[] = [];
  const wrong: string[] = [];
  for (const p of all) {
    const a = auto.players[p.id];
    const g = a && games[a.game];
    const row = g?.players[a.nfl];
    if (row && (nameKey(row.n) !== nameKey(p.name) || row.p !== p.position)) { wrong.push(p.name); continue; }
    const need = neededFor(c, p);
    if (!row || need.some((k) => row.s[k] === undefined)) { missing.push(p.name); continue; }
    lines[p.id] = { total: null, comps: Object.fromEntries(need.map((k) => [k, String(row.s[k])])) };
  }
  // Same scorer as settlement, with zeros only for the running display.
  const filled = Object.fromEntries(all.map((p) => [p.id, lines[p.id] ?? { total: null, comps: Object.fromEntries(neededFor(c, p).map((k) => [k, "0"])) }]));
  const t = tally(c, filled);
  const totals = t.ok ? { a: decStr(t.A), b: decStr(t.B), margin: decStr(t.margin) } : { a: "0", b: "0", margin: decStr(dec(c.line)) };
  const updated = gs.map((g) => g.asOf).sort().at(-1) ?? null;
  const out = (state: Track["state"], reason = ""): Track => ({ state, reason, games: show, ...totals, missing, lines, updated });

  if (gs.length < ids.length || all.some((p) => !auto.players[p.id])) return out("review", "A game or player in this challenge couldn't be matched to the stats.");
  const off = gs.find((g) => g.status === "postponed" || g.status === "cancelled" || g.status === "suspended");
  const gone = gs.find((g) => g.status === "unlisted");
  if (gone) return out("review", `${gone.away} at ${gone.home} isn't on the NFL schedule anymore. It may have been moved or cancelled. Agree on what happens next, or void it.`);
  if (off) return out("review", `${off.away} at ${off.home} was ${off.status}. Agree on what happens next, or void it.`);
  if (wrong.length) return out("review", `The stats for ${wrong.join(" and ")} don't match the player in this challenge.`);
  if (gs.every((g) => g.status === "final" && g.complete)) return missing.length ? out("review", `There's no stat line for ${missing.join(" and ")}. ${missing.length > 1 ? "They" : "He"} may not have played. A missing line never counts as zero.`) : out("ready");
  if (gs.every((g) => g.status === "scheduled") && gs.every((g) => Date.parse(g.kickoff) > now)) return out("scheduled");
  // A kickoff time passing says nothing about whether a game has ended.
  const ahead = (g: FeedGame) => g.status === "scheduled" && Date.parse(g.kickoff) > now;
  if (gs.some((g) => g.status === "live") || (gs.some((g) => g.status === "final") && gs.some(ahead))) return out("live");
  return out("awaiting");
}

export const lockTime = (auto: Auto, games: Record<string, FeedGame | undefined>): number => Math.min(...Object.values(auto.players).map((p) => Date.parse(games[p.game]?.kickoff ?? "") || Infinity));

/** Seven days after the last kickoff, or the Thursday noon (UTC) after it, whichever is later. */
export function finalTime(kickoffs: string[], days = 7): number {
  const end = Math.max(...kickoffs.map((k) => Date.parse(k)));
  const d = new Date(end);
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (((4 - d.getUTCDay() + 7) % 7) || 7), 12);
  return Math.max(end + days * 864e5, thursday);
}

/** "You lead by 18.5 adjusted yards." The line is already inside the margin, once. */
export function standingText(c: Challenge, margin: string, mine: "A" | "B" | null): string {
  const m = dec(margin);
  const s = sign(m);
  const u = getStat(c.statId).unit;
  if (s === 0) return "All square after the line.";
  const abs: Dec = s < 0 ? neg(m) : m;
  const lead = s > 0 ? "A" : "B";
  const unit = u === "yds" ? "yards" : u === "pts" ? "points" : u;
  return `${mine ? (lead === mine ? "You lead" : `${lead === "A" ? c.nameA : c.nameB} leads`) : `${lead === "A" ? c.nameA : c.nameB} leads`} by ${decStr(abs)} adjusted ${unit}.`;
}
/** What the trailing side still has to add to move ahead. */
export function stillNeeds(c: Challenge, a: string, b: string): string {
  const adj = add(dec(a), dec(c.line));
  const gap = sub(adj, dec(b));
  if (sign(gap) === 0) return "";
  const behind = sign(gap) > 0 ? c.nameB : c.nameA;
  return `${behind} needs more than ${decStr(sign(gap) > 0 ? gap : neg(gap))} more to move ahead.`;
}
export const adjusted = (c: { line: string }, a: string): string => decStr(add(dec(a), dec(c.line)));
