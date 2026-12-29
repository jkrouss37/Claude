import { cmp, type Dec, dec, decStr } from "../engine/decimal.ts";
import type { ScoringRule } from "./scoring.ts";
import { COMPONENTS, type StatDefinition } from "./stats.ts";

const gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : a < 0n ? -a : a);

/** The smallest amount two totals can differ by: a yard, half a sack, 0.02 PPR points. */
export function increment(stat: StatDefinition, scoring: ScoringRule | null): Dec {
  if (stat.aggregate !== "fantasy" || !scoring) return stat.scale === 1 ? dec(1) : dec(1 / stat.scale);
  let g = 0n;
  for (const c of stat.components) { const w = Math.round((scoring.weights[c] ?? 0) * 10000); if (w) g = gcd(g, BigInt(COMPONENTS[c].kind === "half" ? Math.round(w / 2) : w)); }
  for (const b of scoring.bonuses) g = gcd(g, BigInt(Math.round(b.points * 10000)));
  return dec(decStr({ n: g || 10000n, s: 4 }));
}

const WORDS: Record<string, [string, string]> = {
  yds: ["yard", "yards"], pts: ["point", "points"], TD: ["touchdown", "touchdowns"], rec: ["catch", "catches"], tgt: ["target", "targets"], car: ["carry", "carries"], tch: ["touch", "touches"], comp: ["completion", "completions"],
  att: ["attempt", "attempts"], INT: ["interception", "interceptions"], scorers: ["scorer", "scorers"], fum: ["fumble", "fumbles"], FG: ["field goal", "field goals"], XP: ["extra point", "extra points"], sacks: ["sack", "sacks"], tkl: ["tackle", "tackles"],
};
const amount = (d: Dec, unit: string): string => { const [one, many] = WORDS[unit] ?? [unit, unit]; return `${decStr(d)} ${decStr(d) === "1" ? one : many}`; };

export interface Margins { /** Furthest the side with the head start can trail and still win. */ under: Dec; /** Exact gap that ties, if one is possible. */ push: Dec | null; /** Lead the other side needs. */ over: Dec }
export function margins(inc: Dec, line: Dec): Margins {
  const s = Math.max(inc.s, line.s);
  const h = (line.n < 0n ? -line.n : line.n) * 10n ** BigInt(s - line.s);
  const i = inc.n * 10n ** BigInt(s - inc.s);
  const k = h / i;
  const exact = h % i === 0n;
  const at = (n: bigint): Dec => dec(decStr({ n: n * i, s }));
  return { under: at(exact && k > 0n ? k - 1n : k), push: exact ? at(k) : null, over: at(k + 1n) };
}

/** What each side has to do, in plain English. */
export function winRule(stat: StatDefinition, scoring: ScoringRule | null, line: Dec, a: string, b: string): string {
  if (line.n === 0n) return `Whoever has ${stat.aggregate === "max" ? "the longer one" : `more ${(WORDS[stat.unit] ?? ["", stat.unit])[1]}`} wins. A tie is a push.`;
  const m = margins(increment(stat, scoring), line);
  const [up, down] = line.n > 0n ? [a, b] : [b, a];
  const zero = cmp(m.under, dec(0)) === 0;
  return `${zero ? `${up} ${up.includes(" + ") ? "win" : "wins"} a tie.` : `${up} can finish ${amount(m.under, stat.unit)} behind ${down} and still win.`}${m.push ? ` Trailing by exactly ${decStr(m.push)} is a push.` : ""} ${down} ${down.includes(" + ") ? "need" : "needs"} a lead of ${decStr(m.over)} or more.`;
}

/** "J. Thistle" for one player, "Arrowood + Thistle" for several. */
export function shortNames(ps: { name: string }[], long = 15): string {
  const parts = ps.map((p) => p.name.trim().split(/\s+/));
  if (ps.length === 1) return ps[0].name.length <= long || parts[0].length < 2 ? ps[0].name : `${parts[0][0][0]}. ${parts[0].slice(1).join(" ")}`;
  return parts.map((w) => (w.length > 1 ? w.slice(1).join(" ") : w[0])).join(" + ");
}
