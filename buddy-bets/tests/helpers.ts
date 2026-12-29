import type { Component, Position } from "../src/domain/stats.ts";
import { getStat } from "../src/domain/stats.ts";
import { ruleFor, defaultCustom } from "../src/domain/scoring.ts";
import { type ModelInput, type PricePlayer, type Model, type ModelResult } from "../src/engine/price.ts";
import { NO_CORRELATION } from "../src/engine/simulate.ts";

export const NOW = Date.parse("2026-12-29T18:00:00Z");
export const pl = (id: string, comps: Partial<Record<Component, [number, number?]>>, position: Position = "WR", more: Partial<PricePlayer> = {}): PricePlayer => ({
  id, name: id, team: "", opp: "", position, status: "active", origin: "manual", updatedAt: new Date(NOW).toISOString(),
  comps: Object.fromEntries(Object.entries(comps).map(([c, [mean, sd]]) => [c, { mean, sd }])), ...more,
});
export const input = (sideA: PricePlayer[], sideB: PricePlayer[], statId: string, more: Partial<ModelInput> = {}): ModelInput => {
  const stat = getStat(statId);
  return { sideA, sideB, stat, scoring: ruleFor(stat, defaultCustom()), season: 2026, week: 17, quotes: [], correlations: NO_CORRELATION, draws: 20000, assumedSd: null, maxQuoteAgeHours: 48, maxProjectionAgeDays: 7, now: NOW, ...more };
};
export function good(m: ModelResult): Model { if (!m.ok) throw new Error(m.reason); return m; }
