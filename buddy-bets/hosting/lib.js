// Small helpers shared by the server modules.
export class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }
export const no = (status, message) => { throw new Fail(status, message); };
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
export function random(n) {
  let s = "";
  while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n))) if (b < 248 && s.length < n) s += LETTERS[b % 31];
  return s;
}
export const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
export const text = (v, max, what) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : no(400, `${what} is missing or too long.`));
export const plain = (v) => text(v, 60, "The code").toLowerCase().replace(/[^a-z0-9]/g, "");
export const packed = (v, max, what) => { if (typeof v !== "object" || v === null || Array.isArray(v)) no(400, `${what} is missing.`); const s = JSON.stringify(v); return s.length <= max ? s : no(413, `${what} is too large.`); };
export const pair = (x, y) => (x < y ? [x, y] : [y, x]);
export const DAY = 864e5;
export async function count(db, key, max, message) {
  const day = Math.floor(Date.now() / DAY);
  const r = await db.prepare("INSERT INTO limits (k, n, day) VALUES (?1, 1, ?2) ON CONFLICT (k) DO UPDATE SET n = CASE WHEN day = ?2 THEN n + 1 ELSE 1 END, day = ?2 RETURNING n").bind(key, day).first();
  if (r.n > max) no(429, message);
}
/** Daily totals only: no names, ids or contents. */
export const tally = (db, k, n = 1) => db.prepare("INSERT INTO counters (k, day, n) VALUES (?1, ?2, ?3) ON CONFLICT (k, day) DO UPDATE SET n = n + ?3").bind(k, Math.floor(Date.now() / DAY), n);
export const linked = async (db, x, y) => { const [a, b] = pair(x, y); return (await db.prepare("SELECT state FROM links WHERE a = ?1 AND b = ?2").bind(a, b).first())?.state === "linked"; };
export const parse = (v, or = null) => { try { return v ? JSON.parse(v) : or; } catch { return or; } };
