/** Exact decimals (value = n / 10^s) so lines and settlements never drift. */
export interface Dec { n: bigint; s: number }

export type DecResult = { ok: true; value: Dec } | { ok: false; error: string };

const MAX_LEN = 40;

const norm = (n: bigint, s: number): Dec => {
  while (s > 0 && n % 10n === 0n) { n /= 10n; s--; }
  return { n, s };
};

/** Parse user input. Never rounds or clamps; anything unusable is an error. */
export function parseDec(input: string): DecResult {
  const t = input.trim().replace(/[\u2212\u2013\u2014]/g, "-").replace(/,/g, "");
  if (!t) return { ok: false, error: "Enter a number, such as +29.5 or -7.75." };
  if (t.length > MAX_LEN) return { ok: false, error: `Use ${MAX_LEN} characters or fewer.` };
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d{1,2}))?$/i.exec(t);
  if (!m || (!m[2] && !m[3])) return { ok: false, error: `“${t}” isn't a number.` };
  const frac = m[3] ?? "";
  let n = BigInt((m[2] || "0") + frac);
  let s = frac.length - Number(m[4] ?? 0);
  if (s < 0) { n *= 10n ** BigInt(-s); s = 0; }
  if (m[1] === "-") n = -n;
  return { ok: true, value: norm(n, s) };
}

export function dec(v: string | number): Dec {
  const r = parseDec(String(v));
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

export const ZERO: Dec = { n: 0n, s: 0 };
export const neg = (a: Dec): Dec => ({ n: -a.n, s: a.s });
export function add(a: Dec, b: Dec): Dec {
  const s = Math.max(a.s, b.s);
  return norm(a.n * 10n ** BigInt(s - a.s) + b.n * 10n ** BigInt(s - b.s), s);
}
export const sub = (a: Dec, b: Dec): Dec => add(a, neg(b));
export const mul = (a: Dec, b: Dec): Dec => norm(a.n * b.n, a.s + b.s);
export const sign = (a: Dec): -1 | 0 | 1 => (a.n > 0n ? 1 : a.n < 0n ? -1 : 0);
export const cmp = (a: Dec, b: Dec): -1 | 0 | 1 => sign(sub(a, b));
export const isInt = (a: Dec): boolean => norm(a.n, a.s).s === 0;
export const toNum = (a: Dec): number => Number(decStr(a));

export function decStr(a: Dec): string {
  const { n, s } = norm(a.n, a.s);
  const abs = (n < 0n ? -n : n).toString().padStart(s + 1, "0");
  const body = s ? `${abs.slice(0, -s)}.${abs.slice(-s)}` : abs;
  return n < 0n ? `-${body}` : body;
}

/** Signed text, e.g. "+29.5", "-7.75", "0". */
export const signed = (a: Dec): string => (sign(a) > 0 ? `+${decStr(a)}` : decStr(a));

/**
 * Largest integer k with k <= -H * scale, and whether equality holds.
 * D + H = 0 can only happen when `exact` is true.
 */
export function threshold(H: Dec, scale: number): { floor: number; exact: boolean } {
  const num = -H.n * BigInt(scale);
  const den = 10n ** BigInt(H.s);
  let q = num / den;
  const exact = num % den === 0n;
  if (!exact && num < 0n) q -= 1n;
  const lim = BigInt(Number.MAX_SAFE_INTEGER);
  return { floor: q > lim ? Infinity : q < -lim ? -Infinity : Number(q), exact };
}
