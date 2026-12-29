import { cmp, type Dec, neg, parseDec } from "./decimal.ts";
import { noVig } from "./odds.ts";

export interface MarketQuote {
  id: string; season: number; week: number; statId: string;
  /** Player ids per side; the whole group must match. */
  sideA: string[]; sideB: string[];
  lineA: string; priceA: number | null; priceB: number | null;
  source: string;
  /** hypothetical quotes are teaching examples, never real prices */
  kind: "manual" | "hypothetical" | "provider";
  /** Scoring fingerprint, for fantasy stats. */
  scoringKey: string;
  timestamp: string;
}

export interface QuoteContext {
  season: number; week: number; statId: string; sideA: string[]; sideB: string[];
  scoringKey: string; now: number; maxAgeHours: number;
}

export type QuoteCheck =
  | { status: "usable"; H0: Dec; qA: number; overround: number; priceA: number; priceB: number; quote: MarketQuote }
  | { status: "mismatch" }
  | { status: "rejected"; reason: string; quote: MarketQuote };

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

/** Validate one quote against the exact challenge. Mirrored sides are flipped. */
export function checkQuote(q: MarketQuote, c: QuoteContext): QuoteCheck {
  if (q.season !== c.season || q.week !== c.week || q.statId !== c.statId || q.scoringKey !== c.scoringKey) return { status: "mismatch" };
  const direct = same(q.sideA, c.sideA) && same(q.sideB, c.sideB);
  const flipped = same(q.sideA, c.sideB) && same(q.sideB, c.sideA);
  if (!direct && !flipped) return { status: "mismatch" };
  const no = (reason: string): QuoteCheck => ({ status: "rejected", reason, quote: q });
  const line = parseDec(q.lineA);
  if (!line.ok) return no("The quoted line isn't a number.");
  if (q.priceA === null || q.priceB === null) return no("Only one side has a price, so the no-vig chance can't be known.");
  const t = Date.parse(q.timestamp);
  if (Number.isNaN(t)) return no("The quote has no valid time.");
  if (t - c.now > 5 * 60e3) return no("The quote is dated in the future.");
  if (q.kind !== "hypothetical" && c.now - t > c.maxAgeHours * 3600e3) return no(`The quote is more than ${c.maxAgeHours} hours old.`);
  let v: ReturnType<typeof noVig>;
  try { v = noVig(q.priceA, q.priceB); } catch (e) { return no((e as Error).message); }
  if (v.overround < -1e-9) return no("The two prices add up to less than 100%, so at least one is wrong.");
  if (v.overround > 0.3) return no("The two prices add up to more than 130%, so they can't be a real pair.");
  return direct
    ? { status: "usable", H0: line.value, qA: v.qA, overround: v.overround, priceA: q.priceA, priceB: q.priceB, quote: q }
    : { status: "usable", H0: neg(line.value), qA: v.qB, overround: v.overround, priceA: q.priceB, priceB: q.priceA, quote: q };
}

/** Newest usable quote, or the newest rejection so the UI can explain itself. */
export function findQuote(quotes: MarketQuote[], c: QuoteContext): QuoteCheck {
  const hits = quotes.map((q) => checkQuote(q, c)).filter((r) => r.status !== "mismatch");
  hits.sort((a, b) => ("quote" in b ? Date.parse(b.quote.timestamp) || 0 : 0) - ("quote" in a ? Date.parse(a.quote.timestamp) || 0 : 0));
  return hits.find((h) => h.status === "usable") ?? hits[0] ?? { status: "mismatch" };
}

export { cmp };
