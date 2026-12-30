/** Odds conversion. Rounding happens only in the format helpers. */

export function americanToProb(a: number): number {
  if (!Number.isFinite(a) || Math.abs(a) < 100) throw new Error("American prices are -100 or lower, or +100 or higher.");
  return a > 0 ? 100 / (a + 100) : -a / (-a + 100);
}

/** Null when no finite price exists. */
export function probToAmerican(q: number): number | null {
  if (!(q > 0 && q < 1)) return null;
  return q <= 0.5 ? (100 * (1 - q)) / q : (-100 * q) / (1 - q);
}

export const probToDecimal = (q: number): number | null => (q > 0 && q <= 1 ? 1 / q : null);

/** Two-way proportional no-vig. */
export function noVig(priceA: number, priceB: number): { qA: number; qB: number; overround: number } {
  const a = americanToProb(priceA);
  const b = americanToProb(priceB);
  return { qA: a / (a + b), qB: b / (a + b), overround: a + b - 1 };
}

/** Finite simulations can't support prices past this point. */
export const TAIL = 0.001;

export type OddsFormat = "american" | "decimal";

export function formatOdds(q: number | null, format: OddsFormat): string {
  if (q === null || !Number.isFinite(q)) return "No price";
  if (q < TAIL) return "Long shot";
  if (q > 1 - TAIL) return "Near lock";
  if (format === "decimal") return (1 / q).toFixed(2);
  const a = Math.round(probToAmerican(q)!);
  return Math.abs(a) === 100 ? "+100" : a > 0 ? `+${a}` : `${a}`;
}

export function formatProb(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return "n/a";
  if (p < TAIL) return "<0.1%";
  if (p > 1 - TAIL) return ">99.9%";
  return `${(p * 100).toFixed(1)}%`;
}

/** Display-only illustrative price with a symmetric margin applied. */
export const withOverround = (q: number, pct: number): number => Math.min(1, q * (1 + pct / 100));
