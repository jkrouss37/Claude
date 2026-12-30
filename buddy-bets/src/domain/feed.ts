import { type FeedGame } from "./grade.ts";
import { COLS, etToUtc, fixTeam, POS, table } from "./nfl.ts";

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
