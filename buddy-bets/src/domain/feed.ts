import { type FeedGame } from "./grade.ts";
import { COLS, etToUtc, fixTeam, POS, table } from "./nfl.ts";
import { nameKey } from "./roster.ts";

/** Skill players a full box score has at least this many of, per team. */
const FULL = 6;
/**
 * Turn nflverse's schedule and weekly stats into game files. A final score
 * arrives before the player stats do, so `complete` waits for both teams' stats.
 */
export function buildFeed(raw: { games: string; stats: string | null }, season: number, weeks: number[], asOf: string): FeedGame[] {
  const out = new Map<string, FeedGame>();
  table(raw.games, ["game_id", "season", "week", "game_type", "gameday", "gametime", "away_team", "home_team", "away_score", "home_score"])((g) => {
    const week = Number(g("week"));
    const kickoff = etToUtc(g("gameday"), g("gametime") || "13:00");
    if (Number(g("season")) !== season || !weeks.includes(week) || !kickoff) return;
    const done = g("away_score") !== "" && g("home_score") !== "" && g("away_score") !== "NA" && g("home_score") !== "NA";
    out.set(g("game_id"), { id: g("game_id"), season, week, type: g("game_type") === "REG" ? "REG" : "POST", kickoff, home: fixTeam(g("home_team")), away: fixTeam(g("away_team")), status: done ? "final" : "scheduled", ...(done ? { score: [Number(g("away_score")), Number(g("home_score"))] as [number, number] } : {}), complete: false, asOf, players: {} });
  });
  if (raw.stats) table(raw.stats, ["player_id", "player_display_name", "position", "team", "week", "game_id", ...COLS.flatMap(([, c]) => c)])((g) => {
    const game = out.get(g("game_id"));
    const position = POS[g("position")];
    if (!game || !position) return;
    game.players[g("player_id")] = { n: g("player_display_name"), p: position, t: fixTeam(g("team")), s: Object.fromEntries(COLS.map(([c, cols]) => [c, cols.reduce((t, k) => t + (Number(g(k)) || 0), 0)])) };
  });
  for (const g of out.values()) {
    const n = (t: string) => Object.values(g.players).filter((p) => p.t === t).length;
    // Stats can appear while a game is still being charted. Without a final score they aren't used.
    if (g.status !== "final") g.players = {}; else g.complete = n(g.home) >= FULL && n(g.away) >= FULL;
  }
  return [...out.values()];
}

/** Not on a team's roster anymore, whatever team their last row names. */
const LEFT = ["CUT", "RET", "TRC", "TRD", "TRT"];
/**
 * Put both rosters on every game from `from` on, so the server can tell for itself who plays where.
 * Earlier weeks are left alone: this is today's roster, not theirs.
 */
export function addRosters(games: FeedGame[], rosters: string, from: number): void {
  const latest = new Map<string, { week: number; team: string; status: string; row: [string, string, string] }>();
  table(rosters, ["gsis_id", "full_name", "position", "team", "status", "week"])((g) => {
    const position = POS[g("position")];
    const week = Number(g("week")) || 0;
    if (!position || !/^\d\d-\d{7}$/.test(g("gsis_id")) || (latest.get(g("gsis_id"))?.week ?? -1) > week) return;
    const team = fixTeam(g("team"));
    latest.set(g("gsis_id"), { week, team, status: g("status"), row: [nameKey(g("full_name")), position, team] });
  });
  const by = new Map<string, [string, [string, string, string]][]>();
  for (const [id, p] of latest) if (!LEFT.includes(p.status)) by.set(p.team, [...(by.get(p.team) ?? []), [id, p.row]]);
  if (by.size < 32) throw new Error(`The roster file only covers ${by.size} teams. Nothing was changed.`);
  for (const g of games) if (g.week >= from) g.who = Object.fromEntries([...by.get(g.away) ?? [], ...by.get(g.home) ?? []].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * A game missing from the list closes offers on it, so a schedule that's only partly there must not be published.
 * A full season is 272 games. A few can really be cancelled.
 */
export function checkSchedule(games: FeedGame[]): void {
  const n = games.filter((g) => g.type === "REG").length;
  if (n < 260) throw new Error(`The schedule only has ${n} of 272 games. Nothing was changed.`);
}

/** nflverse has no status column, so these come from the site's owner. See hosting/game-status.json. */
export interface Mark { status: "postponed" | "suspended" | "cancelled"; kickoff?: string; source: string }
const MARKS = ["postponed", "suspended", "cancelled"];
/** Reads the owner's list. Anything wrong stops the run, because a mistake here could open or close real offers. */
export function readMarks(raw: string): Record<string, Mark> {
  let v: { v?: unknown; games?: Record<string, Partial<Mark>> };
  try { v = JSON.parse(raw); } catch { throw new Error("game-status.json isn't readable. Nothing was changed."); }
  if (v?.v !== 1 || typeof v.games !== "object" || v.games === null || Array.isArray(v.games)) throw new Error("game-status.json needs v: 1 and a list of games. Nothing was changed.");
  for (const [id, m] of Object.entries(v.games)) {
    const bad = !/^20\d\d_\d\d_[A-Z]{2,3}_[A-Z]{2,3}$/.test(id) ? "isn't a game id" : !MARKS.includes(m?.status as string) ? `needs a status of ${MARKS.join(", ")}`
      : typeof m.source !== "string" || !m.source.trim() ? "needs a source" : m.kickoff !== undefined && !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/.test(m.kickoff) ? "needs its kickoff in UTC, like 2027-01-04T18:00:00Z" : "";
    if (bad) throw new Error(`game-status.json: ${id} ${bad}. Nothing was changed.`);
  }
  return v.games as Record<string, Mark>;
}
/**
 * The owner's word wins until it's removed, even over a score, since a suspended game can show one.
 * Returns what's worth telling the owner about.
 */
export function applyMarks(games: FeedGame[], marks: Record<string, Mark>, season: number, asOf: string): string[] {
  const say: string[] = [];
  for (const [id, m] of Object.entries(marks)) {
    const [year, week, away, home] = id.split("_");
    if (Number(year) !== season) { say.push(`${id} is from another season, so it was skipped. Remove it.`); continue; }
    let g = games.find((x) => x.id === id);
    if (!g) {
      if (!m.kickoff) throw new Error(`game-status.json: ${id} isn't on nflverse's schedule, so it needs its kickoff. Nothing was changed.`);
      g = { id, season, week: Number(week), type: Number(week) > 18 ? "POST" : "REG", kickoff: "", home: fixTeam(home), away: fixTeam(away), status: "scheduled", complete: false, asOf, players: {} };
      games.push(g);
    }
    if (g.status === "final") say.push(`${id} is marked ${m.status}, but nflverse has a final score. Remove it once the game is really over.`);
    g.status = m.status; g.complete = false; g.players = {}; delete g.score;
    if (m.kickoff) g.kickoff = new Date(m.kickoff).toISOString();
  }
  return say;
}
