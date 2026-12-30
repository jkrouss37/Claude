import type { Component, Position } from "../domain/stats.ts";
import { makePlayerId } from "../domain/roster.ts";
import type { AppState, Player, Projection, Roster } from "../domain/types.ts";
import { projKey } from "../domain/types.ts";
import type { MarketQuote } from "../engine/market.ts";

/** Everyone and every team here is invented. Projections are artificial. */
type P = Partial<Record<Component, [number, number?]>>;
type Row = [name: string, pos: Position, team: string, opp: string, slot: string, comps: P, status?: Projection["status"]];

const RED: Row[] = [
  ["Dax Hollenbeck", "QB", "NVA", "IRN", "QB", { passYds: [262, 66], passTD: [1.8], comp: [23.1, 4.6], att: [34.8, 5.9], int: [0.7], rushYds: [22, 17], rushTD: [0.2], car: [4.3], longRush: [11, 6], fumLost: [0.2] }],
  ["Tobin Vale", "RB", "CST", "MSA", "RB", { rushYds: [78, 31], rushTD: [0.62], car: [17.4, 4.1], recYds: [21, 16], recTD: [0.1], rec: [2.8], tgt: [3.6], longRush: [19, 11], longRec: [12, 8], fumLost: [0.1] }],
  ["Marcus Oyelle", "RB", "PIK", "HRB", "RB", { rushYds: [54, 27], rushTD: [0.4], car: [12.6, 3.9], recYds: [34, 20], recTD: [0.2], rec: [4.4], tgt: [5.5], longRush: [15, 9], longRec: [15, 9], fumLost: [0.1] }],
  ["Kez Arrowood", "WR", "NVA", "IRN", "WR", { recYds: [58, 30], recTD: [0.42], rec: [4.7], tgt: [7.3], longRec: [25, 12], fumLost: [0.03] }],
  ["Jalen Thistle", "WR", "MSA", "CST", "WR", { recYds: [74, 34], recTD: [0.5], rec: [6.1], tgt: [8.9], longRec: [27, 12], fumLost: [0.04] }],
  ["Rory Pemberline", "TE", "HRB", "PIK", "TE", { recYds: [47, 24], recTD: [0.38], rec: [4.5], tgt: [6.0], longRec: [19, 9], fumLost: [0.03] }],
  ["Silas Quarrant", "WR", "IRN", "NVA", "BN", { recYds: [51, 31], recTD: [0.33], rec: [3.6], tgt: [6.4], longRec: [26, 14], fumLost: [0.03] }, "questionable"],
  ["Owen Brakefield", "RB", "MSA", "CST", "BN", { rushYds: [41, 24], rushTD: [0.3], car: [9.8, 3.6], recYds: [14, 13], recTD: [0.06], rec: [1.9], tgt: [2.4], longRush: [13, 8], longRec: [9, 7], fumLost: [0.06] }, "inactive"],
];
const GOAL: Row[] = [
  ["Theo Marchbanks", "QB", "HRB", "PIK", "QB", { passYds: [241, 62], passTD: [1.6], comp: [21.7, 4.4], att: [32.5, 5.6], int: [0.8], rushYds: [36, 21], rushTD: [0.35], car: [6.7], longRush: [14, 8], fumLost: [0.2] }],
  ["Cyrus Penhallow", "RB", "IRN", "NVA", "RB", { rushYds: [71, 30], rushTD: [0.7], car: [16.2, 4.0], recYds: [16, 14], recTD: [0.08], rec: [2.1], tgt: [2.8], longRush: [17, 10], longRec: [10, 7], fumLost: [0.1] }],
  ["Dre Wexcombe", "RB", "MSA", "CST", "RB", { rushYds: [59, 28], rushTD: [0.45], car: [13.3, 3.9], recYds: [28, 18], recTD: [0.15], rec: [3.6], tgt: [4.5], longRush: [16, 9], longRec: [14, 9], fumLost: [0.1] }],
  ["Nico Farraday", "WR", "IRN", "NVA", "WR", { recYds: [88, 37], recTD: [0.63], rec: [6.6], tgt: [9.8], longRec: [32, 14], fumLost: [0.04] }],
  ["Bo Estermann", "WR", "CST", "MSA", "WR", { recYds: [67, 32], recTD: [0.45], rec: [5.4], tgt: [8.0], longRec: [26, 12], fumLost: [0.03] }],
  ["Luca Grieves", "TE", "PIK", "HRB", "TE", { recYds: [42, 23], recTD: [0.35], rec: [4.1], tgt: [5.6], longRec: [17, 9], fumLost: [0.03] }],
  ["Andre Solloway", "WR", "NVA", "IRN", "BN", { recYds: [49, 28], recTD: [0.3], rec: [4.2], tgt: [6.1], longRec: [21, 11], fumLost: [0.03] }],
  ["Pax Winterbourne", "RB", "HRB", "PIK", "BN", { rushYds: [46, 25], rushTD: [0.34], car: [10.9, 3.7], recYds: [18, 15], recTD: [0.09], rec: [2.3], tgt: [3.0], longRush: [14, 8], longRec: [11, 7], fumLost: [0.07] }],
];

export const DEMO_A = "demo-red-zone";
export const DEMO_B = "demo-goal-line";

export function demoData(season: number, week: number, me: string): { players: Player[]; projections: Projection[]; rosters: Roster[]; quotes: MarketQuote[] } {
  const at = new Date().toISOString();
  const players: Player[] = [];
  const projections: Projection[] = [];
  const team = (id: string, name: string, owner: string, rows: Row[]): Roster => ({
    id, name, owner, league: "Demo league", season, week, scoring: "ppr", link: null, importedAt: at, source: "demo", demo: true,
    slots: rows.map(([n, pos, t, opp, slot, comps, status]) => {
      const pid = `demo-${makePlayerId(n, pos)}`;
      players.push({ id: pid, name: n, position: pos, team: t, demo: true });
      projections.push({
        playerId: pid, season, week, opp, status: status ?? "active", origin: "demo", updatedAt: at,
        comps: Object.fromEntries(Object.entries(comps).map(([c, [mean, sd]]) => [c, { mean, sd: sd ?? null, sdAssumed: false }])),
      });
      return { playerId: pid, slot };
    }),
  });
  const rosters = [team(DEMO_A, "Red Zone", me, RED), team(DEMO_B, "Goal Line", "Demo friend", GOAL)];
  const quotes: MarketQuote[] = [{
    id: "demo-quote", season, week, statId: "recYds", sideA: [`demo-${makePlayerId("Kez Arrowood", "WR")}`], sideB: [`demo-${makePlayerId("Nico Farraday", "WR")}`],
    lineA: "29.5", priceA: -110, priceB: -110, source: "Buddy Bets demo", kind: "hypothetical", scoringKey: "", timestamp: at,
  }];
  return { players, projections, rosters, quotes };
}

/** Add the demo, or bring it to the given week, without touching real data. */
export function withDemo(s: AppState): AppState {
  const d = demoData(s.season, s.week, s.settings.name);
  const base = withoutDemo(s, true);
  return {
    ...base, rosterA: DEMO_A, rosterB: DEMO_B,
    players: { ...base.players, ...Object.fromEntries(d.players.map((p) => [p.id, p])) },
    projections: { ...base.projections, ...Object.fromEntries(d.projections.map((p) => [projKey(p.playerId, p.season, p.week), p])) },
    rosters: [...base.rosters, ...d.rosters], quotes: [...base.quotes, ...d.quotes],
  };
}

export function withoutDemo(s: AppState, keepChallenges = false): AppState {
  const gone = new Set(Object.values(s.players).filter((p) => p.demo).map((p) => p.id));
  const rosters = s.rosters.filter((r) => !r.demo);
  const keep = (id: string | null) => (id && rosters.some((r) => r.id === id) ? id : null);
  const clean = (ids: string[]) => ids.filter((i) => !gone.has(i));
  return {
    ...s, rosters, rosterA: keep(s.rosterA) ?? rosters[0]?.id ?? null, rosterB: keep(s.rosterB) ?? rosters[1]?.id ?? null,
    players: Object.fromEntries(Object.entries(s.players).filter(([, p]) => !p.demo)),
    projections: Object.fromEntries(Object.entries(s.projections).filter(([, p]) => !gone.has(p.playerId))),
    quotes: s.quotes.filter((q) => !q.sideA.concat(q.sideB).some((i) => gone.has(i))),
    challenges: keepChallenges ? s.challenges : s.challenges.filter((c) => !c.demo),
    builder: { ...s.builder, sideA: clean(s.builder.sideA), sideB: clean(s.builder.sideB), editing: null },
  };
}
