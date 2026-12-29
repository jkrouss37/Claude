/**
 * Small validating parser. Every import and every storage read goes through it,
 * and only known, cleaned fields come out the other side.
 */
export class SchemaError extends Error {
  path: string;
  constructor(path: string, msg: string) { super(path ? `${path}: ${msg}` : msg); this.path = path; }
}
export type Parser<T> = (v: unknown, path?: string) => T;
export type Infer<P> = P extends Parser<infer T> ? T : never;

/** Strip control and direction-override characters; collapse whitespace. */
export const cleanText = (s: string, max = 200): string =>
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export const str = (max = 200, min = 0): Parser<string> => (v, p = "") => {
  if (typeof v !== "string") throw new SchemaError(p, "expected text");
  const t = cleanText(v, max);
  if (t.length < min) throw new SchemaError(p, "can't be empty");
  return t;
};
export const num = (min = -1e9, max = 1e9): Parser<number> => (v, p = "") => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new SchemaError(p, "expected a number");
  if (v < min || v > max) throw new SchemaError(p, `must be between ${min} and ${max}`);
  return v;
};
export const int = (min: number, max: number): Parser<number> => (v, p = "") => {
  const n = num(min, max)(v, p);
  if (!Number.isInteger(n)) throw new SchemaError(p, "expected a whole number");
  return n;
};
export const bool: Parser<boolean> = (v, p = "") => {
  if (typeof v !== "boolean") throw new SchemaError(p, "expected true or false");
  return v;
};
export const oneOf = <const T extends readonly string[]>(opts: T): Parser<T[number]> => (v, p = "") => {
  if (typeof v !== "string" || !opts.includes(v)) throw new SchemaError(p, `expected one of ${opts.slice(0, 8).join(", ")}`);
  return v as T[number];
};
export const iso: Parser<string> = (v, p = "") => {
  if (typeof v !== "string" || v.length > 40 || Number.isNaN(Date.parse(v))) throw new SchemaError(p, "expected a date and time");
  return v;
};
export const nullable = <T>(x: Parser<T>): Parser<T | null> => (v, p = "") => (v === null || v === undefined ? null : x(v, p));
export const withDefault = <T>(x: Parser<T>, d: () => T): Parser<T> => (v, p = "") => (v === undefined ? d() : x(v, p));
export const arr = <T>(x: Parser<T>, max: number): Parser<T[]> => (v, p = "") => {
  if (!Array.isArray(v)) throw new SchemaError(p, "expected a list");
  if (v.length > max) throw new SchemaError(p, `has more than ${max} entries`);
  return v.map((e, i) => x(e, `${p}[${i}]`));
};
const SAFE_KEY = /^(?!__proto__$|constructor$|prototype$)[\w:|.\- ']{1,120}$/;
export const record = <T>(x: Parser<T>, max: number, keys?: readonly string[]): Parser<Record<string, T>> => (v, p = "") => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new SchemaError(p, "expected an object");
  const e = Object.entries(v);
  if (e.length > max) throw new SchemaError(p, `has more than ${max} entries`);
  const out: Record<string, T> = {};
  for (const [k, val] of e) {
    if (!SAFE_KEY.test(k) || (keys && !keys.includes(k))) throw new SchemaError(p, `unexpected key “${k.slice(0, 30)}”`);
    if (val !== undefined) out[k] = x(val, `${p}.${k}`);
  }
  return out;
};
type Shape = Record<string, Parser<unknown>>;
export const obj = <S extends Shape>(shape: S): Parser<{ [K in keyof S]: Infer<S[K]> }> => (v, p = "") => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new SchemaError(p, "expected an object");
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(shape)) out[k] = shape[k]((v as Record<string, unknown>)[k], p ? `${p}.${k}` : k);
  return out as { [K in keyof S]: Infer<S[K]> };
};
