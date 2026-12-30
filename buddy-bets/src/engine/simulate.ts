import { type Component, COMPONENTS, type StatDefinition } from "../domain/stats.ts";
import { type ScoringRule, scaledScorer } from "../domain/scoring.ts";
import { empirical, type EmpiricalDist } from "./distribution.ts";
import { count, draw, type Marginal, yards } from "./marginals.ts";
import { factorCorrelation, hashSeed, normalRng } from "./math.ts";

export interface Estimate { mean: number; sd?: number; sdAssumed?: boolean }
export interface SimPlayer { id: string; name: string; team: string; opp: string; comps: Partial<Record<Component, Estimate>> }

export interface Correlations {
  /** QB passing with his own receivers' receiving. */
  qbReceiver: number;
  /** Two pass catchers (or two runners) sharing a team. */
  teammate: number;
  /** Passing and receiving on opposite sides of one game. */
  opponent: number;
}
export const NO_CORRELATION: Correlations = { qbReceiver: 0, teammate: 0, opponent: 0 };

type Latent = "pass" | "rush" | "rec" | "misc";
/** How strongly each stat follows the player's overall day. Modeling assumption. */
const LOAD: Record<Component, [Latent, number]> = {
  passYds: ["pass", 0.92], comp: ["pass", 0.88], att: ["pass", 0.6], passTD: ["pass", 0.5], int: ["pass", -0.1],
  rushYds: ["rush", 0.9], car: ["rush", 0.8], rushTD: ["rush", 0.45], longRush: ["rush", 0.7],
  recYds: ["rec", 0.92], rec: ["rec", 0.88], tgt: ["rec", 0.8], recTD: ["rec", 0.45], longRec: ["rec", 0.75],
  fumLost: ["misc", 0], sacks: ["misc", 0.4], tackles: ["misc", 0.6], fg: ["misc", 0.3], xp: ["misc", 0.3],
};

const sameTeam = (a: SimPlayer, b: SimPlayer) => !!a.team && a.team === b.team;
const opposed = (a: SimPlayer, b: SimPlayer) => !!a.team && !!b.team && (a.opp === b.team || b.opp === a.team);
export const sameGame = (a: SimPlayer, b: SimPlayer) => sameTeam(a, b) || opposed(a, b);

function pairCorrelation(a: SimPlayer, la: Latent, b: SimPlayer, lb: Latent, c: Correlations): number {
  const air = (l: Latent) => l === "pass" || l === "rec";
  if (sameTeam(a, b)) {
    if ((la === "pass" && lb === "rec") || (la === "rec" && lb === "pass")) return c.qbReceiver;
    if (la === lb && (la === "rec" || la === "rush")) return c.teammate;
  } else if (opposed(a, b) && air(la) && air(lb)) return c.opponent;
  return 0;
}

export interface SimInput {
  sideA: SimPlayer[]; sideB: SimPlayer[]; stat: StatDefinition; scoring: ScoringRule | null;
  correlations: Correlations; draws: number;
}
export interface SimResult { dist: EmpiricalDist; meanA: number; meanB: number; perPlayer: Record<string, number>; kept: number; seed: number }

export const MIN_DRAWS = 2000;
export const MAX_DRAWS = 50000;

/**
 * Seeded joint simulation of every player's stat line.
 * Players are processed in id order, so swapping sides reuses identical draws
 * and gives an exact mirror image.
 */
export function simulate(input: SimInput): SimResult {
  const { stat, scoring, correlations } = input;
  const draws = Math.min(MAX_DRAWS, Math.max(MIN_DRAWS, Math.round(input.draws)));
  const inA = new Set(input.sideA.map((p) => p.id));
  const players = [...input.sideA, ...input.sideB].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const comps = players.map((p) => stat.components.filter((c) => p.comps[c] && (!scoring || scoring.weights[c] || scoring.bonuses.some((b) => b.component === c))));

  const dims: { p: number; l: Latent }[] = [];
  const dimOf = players.map((_, p) => {
    const m = new Map<Latent, number>();
    for (const c of comps[p]) {
      const l = LOAD[c][0];
      if (!m.has(l)) { m.set(l, dims.length); dims.push({ p, l }); }
    }
    return m;
  });
  const R = dims.map((a, i) => dims.map((b, j) => i === j ? 1 : a.p === b.p ? 0 : pairCorrelation(players[a.p], a.l, players[b.p], b.l, correlations)));
  const { L, kept } = factorCorrelation(R);

  const plan = players.map((p, i) => comps[i].map((c) => {
    const e = p.comps[c]!;
    const kind = COMPONENTS[c].kind;
    const r = kind === "yards" ? yards(e.mean, e.sd ?? NaN) : kind === "half" ? count(e.mean * 2, e.sd === undefined ? undefined : e.sd * 2) : count(e.mean, e.sd);
    if (!r.ok) throw new Error(`${p.name}: ${COMPONENTS[c].label.toLowerCase()} ${r.error}`);
    const [l, load] = LOAD[c];
    return { m: r.value as Marginal, dim: dimOf[i].get(l)!, load, rest: Math.sqrt(1 - load * load) };
  }));
  const score = comps.map((cs) => (stat.aggregate === "fantasy" ? scaledScorer(scoring!, cs) : null));
  const idx = (i: number, c: Component) => comps[i].indexOf(c);
  const limits = players.map((_, i) => ({ comp: idx(i, "comp"), att: idx(i, "att"), rec: idx(i, "rec"), tgt: idx(i, "tgt"), recTD: idx(i, "recTD"), recYds: idx(i, "recYds") }));

  const seed = hashSeed(JSON.stringify([stat.id, scoring, correlations, draws, players.map((p, i) => [p.id, p.team, p.opp, comps[i].map((c) => [c, p.comps[c]!.mean, p.comps[c]!.sd ?? null])])]));
  const z = normalRng(seed);
  const D = new Float64Array(draws);
  const e = new Float64Array(dims.length);
  const f = new Float64Array(dims.length);
  const vals = comps.map((c) => new Array<number>(c.length).fill(0));
  const sums = new Float64Array(players.length);
  let totA = 0;
  let totB = 0;

  for (let n = 0; n < draws; n++) {
    for (let i = 0; i < e.length; i++) e[i] = z();
    for (let i = 0; i < f.length; i++) {
      let s = 0;
      for (let j = 0; j <= i; j++) s += L[i][j] * e[j];
      f[i] = s;
    }
    let a = stat.aggregate === "max" ? -Infinity : 0;
    let b = a;
    for (let i = 0; i < players.length; i++) {
      const v = vals[i];
      const pl = plan[i];
      for (let k = 0; k < pl.length; k++) v[k] = draw(pl[k].m, pl[k].load * f[pl[k].dim] + pl[k].rest * z());
      const lim = limits[i];
      if (lim.comp >= 0 && lim.att >= 0 && v[lim.comp] > v[lim.att]) v[lim.comp] = v[lim.att];
      if (lim.rec >= 0) {
        if (lim.tgt >= 0 && v[lim.rec] > v[lim.tgt]) v[lim.rec] = v[lim.tgt];
        if (lim.recTD >= 0 && v[lim.recTD] > v[lim.rec]) v[lim.recTD] = v[lim.rec];
        if (lim.recYds >= 0 && v[lim.rec] === 0) v[lim.recYds] = 0;
      }
      let x = 0;
      const sc = score[i];
      if (sc) x = sc(v);
      else {
        for (const q of v) x += q;
        if (stat.aggregate === "scorers") x = x > 0 ? 1 : 0;
      }
      sums[i] += x;
      const onA = inA.has(players[i].id);
      if (stat.aggregate === "max") { if (onA) a = Math.max(a, x); else b = Math.max(b, x); }
      else if (onA) a += x;
      else b += x;
    }
    D[n] = a - b;
    totA += a;
    totB += b;
  }
  const perPlayer: Record<string, number> = {};
  players.forEach((p, i) => { perPlayer[p.id] = sums[i] / draws / stat.scale; });
  return { dist: empirical(D, stat.scale), meanA: totA / draws / stat.scale, meanB: totB / draws / stat.scale, perPlayer, kept, seed };
}
