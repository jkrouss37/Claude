import { type Dec, neg, threshold, toNum } from "./decimal.ts";
import { normCdf, normInv } from "./math.ts";

/**
 * Distribution of D = X - Y (Side A total minus Side B total).
 * `empirical`: weighted integer support; the real value is v / scale.
 * `normal`: analytic; integer-valued stats use unit bins so pushes have mass.
 */
export interface EmpiricalDist {
  kind: "empirical"; scale: number; values: Float64Array; weights: Float64Array;
  /** cumulative weight of values[0..i) */
  cum: Float64Array; samples: number; ess: number;
}
export interface NormalDist { kind: "normal"; mean: number; sd: number; integer: boolean }
export type DiffDist = EmpiricalDist | NormalDist;

export interface Outcome {
  pA: number; pB: number; pPush: number;
  /** Conditional on a decisive result; null when every outcome is a push. */
  qA: number | null; qB: number | null;
}

function build(scale: number, values: Float64Array, raw: Float64Array, samples: number): EmpiricalDist {
  let total = 0;
  for (const w of raw) total += w;
  const weights = raw.map((w) => w / total);
  const cum = new Float64Array(values.length + 1);
  for (let i = 0; i < values.length; i++) cum[i + 1] = cum[i] + weights[i];
  return { kind: "empirical", scale, values, weights, cum, samples, ess: samples };
}

export function empirical(samples: ArrayLike<number>, scale = 1): EmpiricalDist {
  if (!samples.length) throw new Error("No samples");
  const sorted = Float64Array.from(samples).sort();
  const values: number[] = [];
  const counts: number[] = [];
  for (const v of sorted) {
    if (!Number.isInteger(v)) throw new Error("Samples must be integers in scaled units");
    if (values.length && values[values.length - 1] === v) counts[counts.length - 1]++;
    else { values.push(v); counts.push(1); }
  }
  return build(scale, Float64Array.from(values), Float64Array.from(counts), sorted.length);
}

export function normal(mean: number, sd: number, integer: boolean): NormalDist {
  if (!Number.isFinite(mean) || !Number.isFinite(sd) || sd <= 0) throw new Error("A positive, finite spread is required");
  return { kind: "normal", mean, sd, integer };
}

const finish = (pA: number, pB: number, pPush: number): Outcome => {
  const live = pA + pB;
  return { pA, pB, pPush, qA: live > 0 ? pA / live : null, qB: live > 0 ? pB / live : null };
};

/** Probability of each result when A starts with H. */
export function outcomeAt(dist: DiffDist, H: Dec): Outcome {
  if (dist.kind === "normal") {
    const { mean, sd } = dist;
    if (!dist.integer) {
      const z = (mean + toNum(H)) / sd;
      return finish(normCdf(z), normCdf(-z), 0);
    }
    const { floor, exact } = threshold(H, 1);
    const pA = normCdf((mean - (floor + 0.5)) / sd);
    const pB = normCdf((floor + (exact ? -0.5 : 0.5) - mean) / sd);
    return finish(pA, pB, exact ? Math.max(0, 1 - pA - pB) : 0);
  }
  const { floor, exact } = threshold(H, dist.scale);
  const { values, weights, cum } = dist;
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] <= floor) lo = mid + 1;
    else hi = mid;
  }
  const push = exact && lo > 0 && values[lo - 1] === floor ? weights[lo - 1] : 0;
  const end = lo === values.length;
  const pB = push ? cum[lo - 1] : end ? 1 : cum[lo];
  return finish(end ? 0 : Math.max(0, 1 - cum[lo]), pB, push);
}

export function moments(dist: DiffDist): { mean: number; sd: number } {
  if (dist.kind === "normal") return { mean: dist.mean, sd: dist.sd };
  let m = 0;
  for (let i = 0; i < dist.values.length; i++) m += dist.weights[i] * dist.values[i];
  let v = 0;
  for (let i = 0; i < dist.values.length; i++) v += dist.weights[i] * (dist.values[i] - m) ** 2;
  return { mean: m / dist.scale, sd: Math.sqrt(v) / dist.scale };
}

/** The line that best balances the two sides. Integer stats land on a half. */
export function fairLine(dist: DiffDist, step: number): number {
  let median: number;
  if (dist.kind === "normal") median = dist.mean;
  else {
    let i = 0;
    while (i < dist.values.length - 1 && dist.cum[i + 1] < 0.5) i++;
    median = dist.values[i] / dist.scale;
  }
  const integer = dist.kind === "normal" ? dist.integer : dist.scale === 1;
  const near = integer
    ? [-1.5, -0.5, 0.5, 1.5].map((o) => -Math.round(median) + o)
    : [-2, -1, 0, 1, 2].map((o) => Math.round(-median / step + o) * step);
  let best = near[0];
  let gap = Infinity;
  for (const h of near) {
    const q = outcomeAt(dist, fromNum(h)).qA;
    const g = q === null ? 1 : Math.abs(q - 0.5);
    if (g < gap - 1e-12) { gap = g; best = h; }
  }
  return Number(best.toFixed(4)) + 0;
}

export const fromNum = (x: number): Dec => {
  const s = 4;
  return { n: BigInt(Math.round(x * 10 ** s)), s };
};

export type Calibration =
  | { ok: true; dist: DiffDist; method: string }
  | { ok: false; error: string };

/**
 * Move `dist` so the conditional win chance at H0 equals target.
 * Normal: location shift. Empirical: exponential tilt, which keeps the support
 * (so whole-number pushes stay whole-number pushes). For a normal, tilting and
 * shifting are the same thing.
 */
export function calibrate(dist: DiffDist, H0: Dec, target: number): Calibration {
  if (!(target > 0 && target < 1)) return { ok: false, error: "The quote's no-vig chance must be between 0% and 100%." };
  if (dist.kind === "normal") {
    let mean = dist.sd * normInv(target) - toNum(H0);
    if (dist.integer) {
      let lo = mean - 2 * dist.sd - 2;
      let hi = mean + 2 * dist.sd + 2;
      for (let i = 0; i < 200; i++) {
        mean = (lo + hi) / 2;
        const q = outcomeAt({ ...dist, mean }, H0).qA ?? 0.5;
        if (q < target) lo = mean;
        else hi = mean;
      }
    }
    return { ok: true, dist: { ...dist, mean }, method: "location shift of a normal difference" };
  }
  const { mean, sd } = moments(dist);
  if (!(sd > 0)) return { ok: false, error: "The projected difference has no spread to calibrate." };
  const x = dist.values.map((v) => (v / dist.scale - mean) / sd);
  const tilt = (lambda: number): EmpiricalDist => {
    let max = -Infinity;
    for (const v of x) max = Math.max(max, lambda * v);
    return build(dist.scale, dist.values, dist.weights.map((w, i) => w * Math.exp(lambda * x[i] - max)), dist.samples);
  };
  const qAt = (l: number) => outcomeAt(tilt(l), H0).qA;
  let lo = -12;
  let hi = 12;
  const qLo = qAt(lo);
  const qHi = qAt(hi);
  if (qLo === null || qHi === null || qLo > target || qHi < target)
    return { ok: false, error: "The quote is outside what these projections can produce." };
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if ((qAt(mid) ?? 0.5) < target) lo = mid;
    else hi = mid;
  }
  const out = tilt((lo + hi) / 2);
  let inv = 0;
  for (let i = 0; i < out.weights.length; i++) if (dist.weights[i] > 0) inv += out.weights[i] ** 2 / dist.weights[i];
  return { ok: true, dist: { ...out, ess: dist.samples / inv }, method: "exponential tilt of the simulated difference" };
}

/** Exact mirror of a distribution (swap the sides). */
export function mirror(dist: DiffDist): DiffDist {
  if (dist.kind === "normal") return { ...dist, mean: -dist.mean };
  const m = build(dist.scale, dist.values.map((v) => -v).reverse(), dist.weights.slice().reverse(), dist.samples);
  return { ...m, ess: dist.ess };
}

export { neg };
