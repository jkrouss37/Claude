import type { PricePlayer } from "../engine/price.ts";
import { sameGame } from "../engine/simulate.ts";
import { type ScoringRule, ruleFor } from "./scoring.ts";
import { type Category, type Component, coreFor, STATS, type StatDefinition } from "./stats.ts";

export type Shape = "players" | "groups";
export type Tag = "close" | "handicap" | "group" | "volatile";
export interface Suggestion { key: string; sideA: string[]; sideB: string[]; statId: string; line: number; tag: Tag; sameGame: boolean; closeness: number; volume: number; variance: number; score: number }

/** Below these the pairing isn't interesting (a WR's rushing yards, say). */
const FLOOR: Partial<Record<Component, number>> = { passYds: 120, passTD: 0.6, comp: 10, att: 15, rushYds: 14, rushTD: 0.2, car: 4, recYds: 14, recTD: 0.2, rec: 1.5, tgt: 2.5, longRec: 8, longRush: 5, fg: 0.8, xp: 1, tackles: 2, sacks: 0.2 };
/** Default appeal; fantasy and yards lead the board. */
const APPEAL: Record<string, number> = { fpPPR: 1, fpHalf: 0.96, fpStd: 0.94, fpCustom: 0.9, recYds: 1, rushYds: 0.98, passYds: 0.98, scrim: 0.92, rec: 0.86, passTD: 0.7, touches: 0.62, offTD: 0.6, passRushYds: 0.75 };

export interface SuggestOptions { categories: Category[] | null; statIds?: string[]; shape: Shape | null; custom: ScoringRule; fantasyStat: string; limit: number;
  /** Pairs with a matching quote: shown first, at the quoted line. */
  anchors?: { statId: string; sideA: string[]; sideB: string[]; line: number }[] }

interface Moment { mean: number; vr: number }

function sideMoment(p: PricePlayer, s: StatDefinition, rule: ScoringRule | null): Moment | null {
  if (!s.positions.includes(p.position) || p.status === "inactive" || p.status === "bye" || !p.origin) return null;
  if (coreFor(p.position, s).some((c) => !p.comps[c])) return null;
  let mean = 0;
  let vr = 0;
  let any = false;
  for (const c of s.components) {
    const e = p.comps[c];
    const w = rule ? rule.weights[c] ?? 0 : 1;
    if (!e || !w) continue;
    if (s.components.length === 1 && e.mean < (FLOOR[c] ?? 0)) return null;
    any = true;
    mean += w * e.mean;
    vr += w * w * (e.sd ? e.sd ** 2 : Math.max(e.mean, 0));
  }
  if (!any || !(vr > 0)) return null;
  // Stats inside one player's day move together; widen the ranking estimate a little.
  return { mean, vr: vr * (s.components.length > 1 ? 1.35 : 1) };
}

const half = (x: number) => (Math.round(x - 0.5) + 0.5);

/** Deterministic ranking from means and spreads; prices come from the engine later. */
export function suggest(A: PricePlayer[], B: PricePlayer[], o: SuggestOptions): Suggestion[] {
  const out: Suggestion[] = [];
  const stats = STATS.filter((s) => s.aggregate !== "max" && s.aggregate !== "scorers" && s.id !== "fumLost" && s.id !== "int" && s.id !== "att" &&
    (s.aggregate !== "fantasy" || s.id === o.fantasyStat) && (!o.categories || o.categories.includes(s.category)) && (!o.statIds || o.statIds.includes(s.id)));
  for (const s of stats) {
    const rule = ruleFor(s, o.custom);
    const mA = A.map((p) => ({ p, m: sideMoment(p, s, rule) })).filter((x): x is { p: PricePlayer; m: Moment } => !!x.m);
    const mB = B.map((p) => ({ p, m: sideMoment(p, s, rule) })).filter((x): x is { p: PricePlayer; m: Moment } => !!x.m);
    const top = Math.max(1e-9, ...mA.map((x) => x.m.mean), ...mB.map((x) => x.m.mean));
    const emit = (a: typeof mA, b: typeof mB) => {
      const ids = [...a, ...b].map((x) => x.p.id);
      if (new Set(ids).size !== ids.length) return;
      const diff = a.reduce((t, x) => t + x.m.mean, 0) - b.reduce((t, x) => t + x.m.mean, 0);
      const sd = Math.sqrt([...a, ...b].reduce((t, x) => t + x.m.vr, 0));
      const gap = Math.abs(diff) / sd;
      const group = a.length + b.length > 2;
      if (gap > 1.6) return;
      const closeness = 1 / (1 + 3 * gap);
      const star = Math.min(...[...a, ...b].map((x) => x.m.mean)) / top;
      const volume = [...a, ...b].reduce((t, x) => t + x.m.mean, 0) / (top * ids.length);
      const samePos = new Set([...a, ...b].map((x) => x.p.position)).size === 1 ? 1 : 0;
      const variance = Math.min(1, sd / (Math.abs(top) + 1e-9));
      const handicap = gap > 0.3;
      out.push({
        key: `${s.id}|${a.map((x) => x.p.id).sort().join("+")}|${b.map((x) => x.p.id).sort().join("+")}`,
        sideA: a.map((x) => x.p.id), sideB: b.map((x) => x.p.id), statId: s.id,
        line: Math.abs(diff) < 0.5 && !handicap ? 0 : half(-diff) + 0, tag: group ? "group" : variance > 0.75 && s.unit === "yds" ? "volatile" : handicap ? "handicap" : "close",
        sameGame: a.some((x) => b.some((y) => sameGame(x.p, y.p))), closeness, volume, variance,
        score: (0.45 * closeness + 0.3 * star + 0.15 * volume + 0.1 * samePos) * (APPEAL[s.id] ?? 0.55) * (samePos || s.aggregate === "fantasy" ? 1 : 0.88) * (group ? 0.97 : 1),
      });
    };
    if (o.shape !== "groups") for (const a of mA) for (const b of mB) emit([a], [b]);
    if (o.shape !== "players") {
      const pairs = <T,>(xs: T[]) => xs.flatMap((x, i) => xs.slice(i + 1).map((y) => [x, y]));
      for (const a of pairs(mA)) for (const b of mB) emit(a, [b]);
      for (const a of mA) for (const b of pairs(mB)) emit([a], b);
      if (o.shape === "groups") for (const a of pairs(mA)) for (const b of pairs(mB)) emit(a, b);
    }
  }
  const id = (x: string[]) => [...x].sort().join("+");
  for (const q of o.anchors ?? []) {
    const hit = out.find((x) => x.key === `${q.statId}|${id(q.sideA)}|${id(q.sideB)}`);
    const flip = hit ? undefined : out.find((x) => x.key === `${q.statId}|${id(q.sideB)}|${id(q.sideA)}`);
    if (hit) { hit.line = q.line; hit.score += 1; }
    else if (flip) { flip.line = -q.line + 0; flip.score += 1; }
  }
  return out.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : 1));
}

export type SortKey = "best" | "closest" | "volume" | "variance";
/** Sort, then keep any one player or stat from crowding out the rest. */
export function pick(all: Suggestion[], sort: SortKey, limit: number, variety = true): Suggestion[] {
  const v = (s: Suggestion) => (sort === "closest" ? s.closeness : sort === "volume" ? s.volume : sort === "variance" ? s.variance : s.score);
  const ranked = [...all].sort((a, b) => v(b) - v(a) || b.score - a.score || (a.key < b.key ? -1 : 1));
  if (!variety) return ranked.slice(0, limit);
  const out: Suggestion[] = [];
  const taken = new Set<string>();
  const uses = new Map<string, number>();
  const stats = new Map<string, number>();
  const cap = Math.max(2, Math.ceil(limit / 4));
  // The default board rotates kinds so it isn't ten near-identical coin flips.
  const turns: (Tag[] | null)[] = sort === "best" ? [["close"], ["handicap", "volatile"], ["group"]] : [null];
  let misses = 0;
  let round = 1;
  for (let i = 0; out.length < limit && round <= 4; i++) {
    const want = i === 0 ? null : turns[i % turns.length];
    const s = ranked.find((x) => !taken.has(x.key) && (!want || want.includes(x.tag)) && (stats.get(x.statId) ?? 0) < cap * round &&
      [...x.sideA, ...x.sideB].every((p) => (uses.get(p) ?? 0) < 3 * round));
    if (!s) {
      if (++misses >= turns.length) { round++; misses = 0; }
      continue;
    }
    misses = 0;
    taken.add(s.key);
    [...s.sideA, ...s.sideB].forEach((p) => uses.set(p, (uses.get(p) ?? 0) + 1));
    stats.set(s.statId, (stats.get(s.statId) ?? 0) + 1);
    out.push(s);
  }
  return out;
}
