import { add, cmp, dec, type Dec, mul, ZERO } from "../engine/decimal.ts";
import { type Component, COMPONENTS, FANTASY_SCALE, type StatDefinition } from "./stats.ts";

export interface Bonus { component: Component; threshold: number; points: number }
export interface ScoringRule { name: string; weights: Partial<Record<Component, number>>; bonuses: Bonus[] }

const base = (name: string, rec: number): ScoringRule => ({
  name,
  weights: { passYds: 0.04, passTD: 4, int: -2, rushYds: 0.1, rushTD: 6, recYds: 0.1, recTD: 6, rec, fumLost: -2, fg: 3, xp: 1 },
  bonuses: [],
});
export const PRESETS = { standard: base("Standard", 0), half: base("Half PPR", 0.5), ppr: base("Full PPR", 1) } as const;
export const defaultCustom = (): ScoringRule => ({ ...base("Your scoring", 1), bonuses: [] });

export const ruleFor = (stat: StatDefinition, custom: ScoringRule): ScoringRule | null =>
  stat.aggregate !== "fantasy" ? null : stat.rule === "custom" ? custom : PRESETS[stat.rule ?? "ppr"];

/** Weights need at most 4 decimals (3 for half-unit stats) to stay exact. */
export function scoringError(rule: ScoringRule): string | null {
  const bad = (v: number) => !Number.isFinite(v) || Math.abs(v) > 100 || Math.abs(v * 1e4 - Math.round(v * 1e4)) > 1e-6;
  for (const [k, v] of Object.entries(rule.weights))
    if (bad(v)) return `${COMPONENTS[k as Component].label}: use a value from -100 to 100 with up to 4 decimals.`;
  for (const b of rule.bonuses)
    if (bad(b.points) || !Number.isFinite(b.threshold)) return "Each bonus needs a threshold and points.";
  return null;
}

/** Integer score in 1/10000 points, used inside the simulation. */
export function scaledScorer(rule: ScoringRule, comps: Component[]): (vals: number[]) => number {
  const w = comps.map((c) => Math.round((rule.weights[c] ?? 0) * FANTASY_SCALE));
  const half = comps.map((c) => COMPONENTS[c].kind === "half");
  const bonuses = rule.bonuses.filter((b) => comps.includes(b.component))
    .map((b) => ({ i: comps.indexOf(b.component), t: b.threshold, p: Math.round(b.points * FANTASY_SCALE) }));
  return (vals) => {
    let s = 0;
    for (let i = 0; i < w.length; i++) s += half[i] ? Math.round((w[i] * vals[i]) / 2) : w[i] * vals[i];
    for (const b of bonuses) if ((half[b.i] ? vals[b.i] / 2 : vals[b.i]) >= b.t) s += b.p;
    return s;
  };
}

/** Exact score from final stats. */
export function exactScore(rule: ScoringRule, vals: Partial<Record<Component, Dec>>): Dec {
  let s = ZERO;
  for (const [c, v] of Object.entries(vals) as [Component, Dec][]) s = add(s, mul(v, dec(rule.weights[c] ?? 0)));
  for (const b of rule.bonuses) {
    const v = vals[b.component];
    if (v && cmp(v, dec(b.threshold)) >= 0) s = add(s, dec(b.points));
  }
  return s;
}
