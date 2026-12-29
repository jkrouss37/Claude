import { gammaP, lnGamma, normInv } from "./math.ts";

/**
 * Integer-valued marginal distributions, stored as cut points in z-space so a
 * correlated normal draw maps straight to a stat value.
 */
export interface Marginal { min: number; cuts: Float64Array; mean: number; sd: number; family: string }

export type MarginalResult = { ok: true; value: Marginal } | { ok: false; error: string };

function fromPmf(min: number, pmf: number[], family: string): Marginal {
  const total = pmf.reduce((a, b) => a + b, 0);
  let c = 0;
  let m = 0;
  const cuts = new Float64Array(pmf.length - 1);
  pmf.forEach((p, i) => {
    c += p / total;
    m += (p / total) * (min + i);
    if (i < cuts.length) cuts[i] = normInv(Math.min(1, c));
  });
  let v = 0;
  pmf.forEach((p, i) => { v += (p / total) * (min + i - m) ** 2; });
  return { min, cuts, mean: m, sd: Math.sqrt(v), family };
}

export function draw(m: Marginal, z: number): number {
  const { cuts } = m;
  let lo = 0;
  let hi = cuts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cuts[mid] < z) lo = mid + 1;
    else hi = mid;
  }
  return m.min + lo;
}

/** Whole yards, right-skewed, with a small chance of a negative total. */
export function yards(mean: number, sd: number): MarginalResult {
  if (!Number.isFinite(mean)) return { ok: false, error: "needs a projection" };
  if (!Number.isFinite(sd) || sd <= 0) return { ok: false, error: "needs a spread above 0" };
  if (sd > 500 || Math.abs(mean) > 1000) return { ok: false, error: "is outside the supported range" };
  const floor = Math.min(-10, mean - sd);
  const k = ((mean - floor) / sd) ** 2;
  const theta = sd ** 2 / (mean - floor);
  const min = Math.floor(floor);
  const max = Math.ceil(mean + 14 * sd + 10);
  const pmf: number[] = [];
  let prev = 0;
  for (let v = min; v <= max; v++) {
    const c = gammaP(k, (v + 0.5 - floor) / theta);
    pmf.push(Math.max(0, c - prev));
    prev = c;
  }
  return { ok: true, value: fromPmf(min, pmf, "shifted gamma, whole yards") };
}

/** Counts: Poisson by default; a supplied spread widens or narrows it. */
export function count(mean: number, sd?: number): MarginalResult {
  if (!Number.isFinite(mean) || mean < 0) return { ok: false, error: "needs a projection of 0 or more" };
  if (mean > 200) return { ok: false, error: "is outside the supported range" };
  if (sd !== undefined && (!Number.isFinite(sd) || sd <= 0)) return { ok: false, error: "needs a spread above 0" };
  if (mean === 0) return { ok: true, value: { min: 0, cuts: new Float64Array(0), mean: 0, sd: 0, family: "always zero" } };
  const v = sd === undefined ? mean : sd * sd;
  const pmf: number[] = [];
  if (v > mean * 1.02) {
    const r = (mean * mean) / (v - mean);
    const p = r / (r + mean);
    const max = Math.ceil(mean + 15 * Math.sqrt(v) + 15);
    for (let k = 0; k <= max; k++) pmf.push(Math.exp(lnGamma(k + r) - lnGamma(r) - lnGamma(k + 1) + r * Math.log(p) + k * Math.log(1 - p)));
    return { ok: true, value: fromPmf(0, pmf, "negative binomial") };
  }
  if (v < mean * 0.98) {
    const n = Math.max(Math.ceil(mean), Math.round((mean * mean) / (mean - v)));
    const p = mean / n;
    if (p >= 1) return { ok: true, value: { min: n, cuts: new Float64Array(0), mean: n, sd: 0, family: "fixed" } };
    for (let k = 0; k <= n; k++) pmf.push(Math.exp(lnGamma(n + 1) - lnGamma(k + 1) - lnGamma(n - k + 1) + k * Math.log(p) + (n - k) * Math.log(1 - p)));
    return { ok: true, value: fromPmf(0, pmf, "binomial") };
  }
  const max = Math.ceil(mean + 12 * Math.sqrt(mean) + 12);
  for (let k = 0; k <= max; k++) pmf.push(Math.exp(-mean + k * Math.log(mean) - lnGamma(k + 1)));
  return { ok: true, value: fromPmf(0, pmf, "Poisson") };
}
