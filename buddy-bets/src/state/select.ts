import { PRESETS, ruleFor, type ScoringRule } from "../domain/scoring.ts";
import { type Component, getStat } from "../domain/stats.ts";
import { type AppState, isBench, projKey, type Roster } from "../domain/types.ts";
import { type ModelInput, type PricePlayer } from "../engine/price.ts";
import type { Estimate } from "../engine/simulate.ts";

/** Join a player with this week's projection, ready for the engine. */
export function pricePlayer(s: AppState, id: string): PricePlayer | null {
  const p = s.players[id];
  if (!p) return null;
  const j = s.projections[projKey(id, s.season, s.week)];
  const comps: Partial<Record<Component, Estimate>> = {};
  for (const [c, e] of Object.entries(j?.comps ?? {})) comps[c as Component] = { mean: e.mean, sd: e.sd ?? undefined, sdAssumed: e.sdAssumed };
  return { id, name: p.name, team: p.team, position: p.position, opp: j?.opp ?? "", status: j?.status ?? "active", comps, origin: j && Object.keys(comps).length ? j.origin : null, updatedAt: j?.updatedAt ?? null };
}
export const rosterPlayers = (s: AppState, rosterId: string | null, bench: boolean): PricePlayer[] =>
  (s.rosters.find((r) => r.id === rosterId)?.slots ?? []).filter((x) => bench || !isBench(x.slot)).map((x) => pricePlayer(s, x.playerId)).filter((p): p is PricePlayer => !!p);

/**
 * Projected fantasy points for this week under a roster's scoring, or null with no numbers yet.
 * Someone out or on bye is worth 0. Threshold bonuses aren't counted, since an average can't say how often they hit.
 */
export function fantasyPoints(s: AppState, id: string, scoring: Roster["scoring"]): number | null {
  const p = pricePlayer(s, id);
  if (!p) return null;
  if (p.status === "inactive" || p.status === "bye") return 0;
  const w = (scoring === "custom" ? s.settings.customScoring : PRESETS[scoring]).weights;
  const used = (Object.entries(p.comps) as [Component, Estimate][]).filter(([c]) => w[c] !== undefined);
  return used.length ? used.reduce((n, [c, e]) => n + w[c]! * e.mean, 0) : null;
}
/** Most projected points first. Players without numbers go last, and ties keep their order. */
export function byPoints<T extends { playerId: string }>(s: AppState, slots: readonly T[], scoring: Roster["scoring"]): T[] {
  const pts = new Map(slots.map((x) => [x.playerId, fantasyPoints(s, x.playerId, scoring) ?? -Infinity]));
  return [...slots].sort((a, b) => { const x = pts.get(a.playerId)!, y = pts.get(b.playerId)!; return x === y ? 0 : y - x; });
}

export const statRule = (s: AppState, statId: string): ScoringRule | null => ruleFor(getStat(statId), s.settings.customScoring);

export function modelInput(s: AppState, sideA: string[], sideB: string[], statId: string, assumedSd: number | null = null): ModelInput {
  const get = (ids: string[]) => ids.map((i) => pricePlayer(s, i)).filter((p): p is PricePlayer => !!p);
  return {
    sideA: get(sideA), sideB: get(sideB), stat: getStat(statId), scoring: statRule(s, statId), season: s.season, week: s.week, quotes: s.quotes,
    correlations: s.settings.correlations, draws: s.settings.draws, assumedSd, maxQuoteAgeHours: s.settings.quoteAgeHours, maxProjectionAgeDays: s.settings.projectionAgeDays, now: Date.now(),
  };
}
export const ownerOf = (s: AppState, id: string): string | null => {
  const order = [s.rosterA, s.rosterB];
  const r = s.rosters.find((x) => order.includes(x.id) && x.slots.some((y) => y.playerId === id)) ?? s.rosters.find((x) => x.slots.some((y) => y.playerId === id));
  return r?.name ?? null;
};
