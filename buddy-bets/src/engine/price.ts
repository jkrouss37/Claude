import { type ScoringRule } from "../domain/scoring.ts";
import { type Component, COMPONENTS, coreFor, type Position, type StatDefinition } from "../domain/stats.ts";
import { type Dec, decStr, sub, toNum } from "./decimal.ts";
import { calibrate, type DiffDist, fairLine, moments, normal, type Outcome, outcomeAt } from "./distribution.ts";
import { findQuote, type MarketQuote, type QuoteContext } from "./market.ts";
import { normCdf, normInv } from "./math.ts";
import { type Correlations, sameGame, type SimPlayer, simulate } from "./simulate.ts";

export const MODEL_VERSION = "buddybets-sim 1.0";
export const MAX_PER_SIDE = 5;

export type Status = "active" | "questionable" | "inactive" | "bye";
export interface PricePlayer extends SimPlayer {
  position: Position; status: Status;
  /** null when no projections were entered for this week */
  origin: "demo" | "manual" | "csv" | "history" | "stats" | null;
  updatedAt: string | null;
}

export type Provenance = "market" | "projection" | "reference";

export interface ModelInput {
  sideA: PricePlayer[]; sideB: PricePlayer[]; stat: StatDefinition; scoring: ScoringRule | null;
  season: number; week: number; quotes: MarketQuote[]; correlations: Correlations; draws: number;
  /** Spread of the difference, used only when projections are missing but a quote exists. */
  assumedSd: number | null;
  maxQuoteAgeHours: number; maxProjectionAgeDays: number; now: number;
}

export interface Baseline { H0: string; priceA: number; priceB: number; source: string; kind: MarketQuote["kind"]; timestamp: string; overround: number }

export interface Model {
  ok: true; dist: DiffDist; provenance: Provenance; fairLine: number; meanA: number | null; meanB: number | null;
  perPlayer: Record<string, number>; mean: number; sd: number; samples: number | null; ess: number | null; seed: number | null;
  baseline: Baseline | null; method: string; assumptions: string[]; warnings: string[];
  confidence: "medium" | "low"; version: string; dataOrigin: string; dataTime: string | null; anchorQ: number | null;
}
export interface Unavailable { ok: false; code: "empty" | "duplicate" | "size" | "stat" | "status" | "projection" | "engine"; reason: string; players: string[] }
export type ModelResult = Model | Unavailable;

export const scoringKey = (r: ScoringRule | null): string => (r ? JSON.stringify([Object.entries(r.weights).filter(([, v]) => v).sort(), r.bonuses]) : "");

const cache = new Map<string, ModelResult>();
export const cacheStats = { hits: 0, misses: 0 };
export function clearModelCache(): void { cache.clear(); }

const fail = (code: Unavailable["code"], reason: string, players: string[] = []): Unavailable => ({ ok: false, code, reason, players });

/** Build (or reuse) the outcome distribution. The line is not an input. */
export function buildModel(inp: ModelInput): ModelResult {
  const ctx: QuoteContext = {
    season: inp.season, week: inp.week, statId: inp.stat.id, sideA: inp.sideA.map((p) => p.id), sideB: inp.sideB.map((p) => p.id),
    scoringKey: scoringKey(inp.scoring), now: inp.now, maxAgeHours: inp.maxQuoteAgeHours,
  };
  const quote = findQuote(inp.quotes, ctx);
  const day = Math.floor(inp.now / 864e5);
  const key = JSON.stringify([ctx.sideA, ctx.sideB, inp.stat.id, ctx.scoringKey, inp.season, inp.week, inp.correlations, inp.draws, inp.assumedSd, day, inp.maxProjectionAgeDays,
    [...inp.sideA, ...inp.sideB].map((p) => [p.name, p.team, p.opp, p.status, p.origin, p.updatedAt, p.position, inp.stat.components.map((c) => p.comps[c] ?? null)]),
    quote.status === "usable" ? [quote.qA, decStr(quote.H0), quote.quote] : quote]);
  const hit = cache.get(key);
  if (hit) { cacheStats.hits++; return hit; }
  cacheStats.misses++;
  let out: ModelResult;
  try { out = compute(inp, quote); } catch (e) { out = fail("engine", (e as Error).message); }
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}

function compute(inp: ModelInput, quote: ReturnType<typeof findQuote>): ModelResult {
  const { sideA, sideB, stat, scoring } = inp;
  const all = [...sideA, ...sideB];
  if (!sideA.length || !sideB.length) return fail("empty", "Add at least one player to each side.");
  if (sideA.length > MAX_PER_SIDE || sideB.length > MAX_PER_SIDE) return fail("size", `Use up to ${MAX_PER_SIDE} players on a side.`);
  if (new Set(all.map((p) => p.id)).size !== all.length) return fail("duplicate", "A player can only be used once in a challenge.");

  const wrong = all.filter((p) => !stat.positions.includes(p.position));
  if (wrong.length) return fail("stat", `${stat.label} isn't available for ${wrong.map((p) => `${p.name} (${p.position})`).join(", ")}.`, wrong.map((p) => p.id));
  const out = all.filter((p) => p.status === "inactive" || p.status === "bye");
  if (out.length) return fail("status", `${out.map((p) => `${p.name} is ${p.status === "bye" ? "on bye" : "inactive"}`).join(", ")} this week.`, out.map((p) => p.id));

  const assumptions: string[] = [];
  const warnings: string[] = [];
  const missing: { p: PricePlayer; comps: Component[] }[] = [];
  const noSpread: { p: PricePlayer; comps: Component[] }[] = [];
  for (const p of all) {
    const uses = stat.components.filter((c) => !scoring || scoring.weights[c] || scoring.bonuses.some((b) => b.component === c));
    let need = coreFor(p.position, stat).filter((c) => uses.includes(c));
    if (!need.length && !uses.some((c) => p.comps[c])) need = uses;
    const gone = need.filter((c) => !p.comps[c]);
    if (gone.length) missing.push({ p, comps: gone });
    const bare = uses.filter((c) => COMPONENTS[c].kind === "yards" && p.comps[c] && !((p.comps[c]!.sd ?? 0) > 0));
    if (bare.length) noSpread.push({ p, comps: bare });
    if (!gone.length) {
      const skipped = uses.filter((c) => !p.comps[c] && c !== "fg" && c !== "xp" && c !== "sacks" && c !== "tackles" && !(p.position !== "QB" && LOADS_PASS.has(c)) && !(p.position === "QB" && LOADS_REC.has(c)));
      if (skipped.length) assumptions.push(`${p.name} has no projection for ${list(skipped)}, so ${skipped.length > 1 ? "those are" : "that is"} left out of the total.`);
    }
    if (p.status === "questionable") warnings.push(`${p.name} is questionable. The estimate assumes a normal workload.`);
    if (p.origin && p.origin !== "demo" && p.updatedAt && inp.now - Date.parse(p.updatedAt) > inp.maxProjectionAgeDays * 864e5)
      warnings.push(`${p.name}'s projection is more than ${inp.maxProjectionAgeDays} days old.`);
  }

  const base: Baseline | null = quote.status === "usable"
    ? { H0: decStr(quote.H0), priceA: quote.priceA, priceB: quote.priceB, source: quote.quote.source, kind: quote.quote.kind, timestamp: quote.quote.timestamp, overround: quote.overround }
    : null;
  if (quote.status === "rejected") warnings.push(`Quote not used. ${quote.reason}`);
  const step = stat.aggregate === "fantasy" ? 0.5 : 1;

  if (missing.length || noSpread.length) {
    if (quote.status === "usable" && inp.assumedSd && inp.assumedSd > 0) {
      const cal = calibrate(normal(0, inp.assumedSd, stat.scale === 1), quote.H0, quote.qA);
      if (!cal.ok) return fail("engine", cal.error);
      const m = moments(cal.dist);
      return {
        ok: true, dist: cal.dist, provenance: "reference", fairLine: fairLine(cal.dist, step), meanA: null, meanB: null, perPlayer: {}, mean: m.mean, sd: m.sd,
        samples: null, ess: null, seed: null, baseline: base, method: cal.method,
        assumptions: [`Built only from the quote and a spread of ${inp.assumedSd} ${stat.unit} that you chose. One quote can't show how wide outcomes really run.`, ...assumptions],
        warnings, confidence: "low", version: MODEL_VERSION, dataOrigin: "quote and chosen spread", dataTime: base!.timestamp, anchorQ: quote.qA,
      };
    }
    const src = missing.length ? missing : noSpread;
    const what = src.map((m) => `${m.p.name}: ${list(m.comps)}`).join("; ");
    return fail("projection", missing.length ? `Projections needed. ${what}.` : `A spread is needed before this can be priced. ${what}.`, src.map((m) => m.p.id));
  }

  const sim = simulate({ sideA, sideB, stat, scoring, correlations: inp.correlations, draws: inp.draws });
  let dist: DiffDist = sim.dist;
  let provenance: Provenance = "projection";
  let method = `${sim.dist.samples.toLocaleString("en-US")} seeded simulations of each player's stat line`;
  let anchorQ: number | null = null;
  if (quote.status === "usable") {
    const cal = calibrate(sim.dist, quote.H0, quote.qA);
    if (cal.ok) {
      dist = cal.dist;
      provenance = "market";
      anchorQ = quote.qA;
      method += `, then ${cal.method}`;
      if (cal.dist.kind === "empirical" && cal.dist.ess < cal.dist.samples * 0.2) warnings.push("Your projections and the quote disagree sharply, so treat this estimate with extra care.");
    } else warnings.push(`Quote not used. ${cal.error}`);
  }

  const assumedSpread = all.some((p) => stat.components.some((c) => p.comps[c]?.sdAssumed));
  if (assumedSpread) assumptions.push("At least one spread is a typical value, not one you entered or measured.");
  if (stat.components.some((c) => COMPONENTS[c].kind !== "yards" && all.some((p) => p.comps[c] && p.comps[c]!.sd === undefined)))
    assumptions.push("Counts without a spread follow a Poisson distribution.");
  const linked = all.some((a, i) => all.slice(i + 1).some((b) => sameGame(a, b)));
  const { qbReceiver, teammate, opponent } = inp.correlations;
  const usesCorr = linked && (qbReceiver !== 0 || teammate !== 0 || opponent !== 0);
  if (usesCorr) assumptions.push(`Players share a game. Links between them are your settings (QB to receiver ${qbReceiver}, teammates ${teammate}, opponents ${opponent}), not measured values.`);
  else if (linked) assumptions.push("Players share a game but are treated as independent.");
  else if (all.length > 1) assumptions.push("Players in different games are treated as independent.");
  if (sim.kept < 1) warnings.push(`The correlation settings conflict, so they were reduced to ${Math.round(sim.kept * 100)}% of their size.`);
  const origins = [...new Set(all.map((p) => p.origin ?? "manual"))];
  if (origins.includes("stats")) assumptions.push("Built from each player's last 10 games this season, with recent ones counting more, pulled toward the average for the position. Opponent, weather and role changes aren't included.");
  if (origins.includes("demo")) assumptions.push("Demo projections are invented.");
  const times = all.map((p) => p.updatedAt).filter((t): t is string => !!t).sort();
  const m = moments(dist);
  return {
    ok: true, dist, provenance, fairLine: fairLine(dist, step), meanA: sim.meanA, meanB: sim.meanB, perPlayer: sim.perPlayer, mean: m.mean, sd: m.sd,
    samples: sim.dist.samples, ess: dist.kind === "empirical" ? dist.ess : null, seed: sim.seed, baseline: base, method, assumptions, warnings,
    confidence: assumedSpread || usesCorr || warnings.length || origins.includes("demo") ? "low" : "medium",
    version: MODEL_VERSION, dataOrigin: origins.map((o) => (o === "stats" ? "nflverse season stats" : o)).join(", "), dataTime: times[0] ?? null, anchorQ,
  };
}
const LOADS_PASS = new Set<Component>(["passYds", "passTD", "comp", "att", "int"]);
const LOADS_REC = new Set<Component>(["recYds", "recTD", "rec", "tgt", "longRec"]);
const list = (c: Component[]) => c.map((x) => COMPONENTS[x].label.toLowerCase()).join(", ");

export interface LineQuote extends Outcome { H: string; margin: number | null; fromBaseline: string | null }

/** Price one line. Cheap enough to run on every keystroke. */
export function priceLine(m: Model, H: Dec): LineQuote {
  const o = outcomeAt(m.dist, H);
  const margin = m.ess && o.qA !== null ? 1.96 * Math.sqrt((o.qA * (1 - o.qA)) / m.ess) : null;
  return { ...o, H: decStr(H), margin, fromBaseline: m.baseline && m.provenance !== "projection" ? decStr(sub(H, decFrom(m.baseline.H0))) : null };
}
const decFrom = (s: string): Dec => { const [i, f = ""] = s.split("."); return { n: BigInt(i + f), s: f.length }; };

/** Side A's chance if outcomes run tighter or wider than modeled (normal approximation). */
export function sensitivity(m: Model, H: Dec): { tight: number; wide: number } {
  const h = toNum(H);
  const at = (k: number) => {
    const sd = m.sd * k;
    const mean = m.anchorQ !== null && m.baseline ? sd * normInv(m.anchorQ) - Number(m.baseline.H0) : m.mean;
    return normCdf((mean + h) / sd);
  };
  return { tight: at(0.75), wide: at(1.25) };
}

export const statPosition = (stat: StatDefinition, pos: Position): boolean => stat.positions.includes(pos);

/** Chance one player reaches at least `value` of a stat. Null when it can't be estimated. */
export function reachChance(p: PricePlayer, stat: StatDefinition, scoring: ScoringRule | null, value: Dec, draws = 20000): number | null {
  if (stat.aggregate === "max" || !stat.positions.includes(p.position) || coreFor(p.position, stat).some((c) => !p.comps[c])) return null;
  try {
    const { dist } = simulate({ sideA: [p], sideB: [], stat, scoring, correlations: { qbReceiver: 0, teammate: 0, opponent: 0 }, draws });
    const o = outcomeAt(dist, { n: -value.n, s: value.s });
    return o.pA + o.pPush;
  } catch { return null; }
}
