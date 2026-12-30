// Reads finished stats that a timer publishes as plain files, so no key is shared with anyone.
// STATS_URL points at a branch only the repository's owner and its own timer can change.
import { ingest } from "./grade.js";
import { parse, sha } from "./lib.js";

const ID = /^20\d\d_\d\d_[A-Z]{2,3}_[A-Z]{2,3}$/;
const HASH = /^[0-9a-f]{24}$/;
/** Few enough to stay inside the free plan's limits next to grading. */
const PER_RUN = 4;

/** Returns how many game files were read this time. Trouble just means trying again next time. */
export async function pull(db, env, now = Date.now()) {
  if (!env.statsUrl || !env.flags.has("scoring")) return 0;
  const get = async (f) => { const r = await env.fetch(`${env.statsUrl}/${f}`, { headers: { "user-agent": "buddy-bets" }, signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(`stats ${r.status}`); return r.text(); };
  const index = parse(await get("index.json"));
  const at = Date.parse(index?.at);
  const list = Object.entries(index?.games ?? {}).filter(([id, h]) => ID.test(id) && HASH.test(h)).slice(0, 120);
  if (index?.v !== 1 || Number.isNaN(at) || !list.length || at > now + 6e5) return 0;
  const seen = parse((await db.prepare("SELECT v FROM meta WHERE k = 'pull'").first())?.v, { at: 0, tried: [] });
  if (at < seen.at) return 0;
  const fresh = at > seen.at;
  const tried = fresh ? [] : seen.tried;
  if (!fresh && seen.done) return 0;
  const have = new Map((await db.prepare("SELECT id, hash FROM games WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(list.map(([id]) => id))).all()).results.map((g) => [g.id, g.hash]));
  if (fresh) {
    // Looked at again and nothing moved. That's what lets a result become final.
    const same = JSON.stringify(list.filter(([id, h]) => have.get(id) === h).map(([id]) => id));
    await db.batch([
      db.prepare("UPDATE games SET as_of = ?2 WHERE as_of < ?2 AND id IN (SELECT value FROM json_each(?1))").bind(same, Math.min(at, now)),
      db.prepare("UPDATE autos SET due = 1 WHERE state = 'provisional' AND final_at <= ?2 AND bet IN (SELECT bet FROM auto_games WHERE game IN (SELECT value FROM json_each(?1)))").bind(same, now),
    ]);
  }
  const want = list.filter(([id, h]) => have.get(id) !== h && !tried.includes(id));
  const next = want.slice(0, PER_RUN);
  const games = [];
  for (const [id, h] of next) {
    const text = await get(`games/${id}.json`);
    // Files and the list are cached apart, so a mismatch means one of them is a few minutes old.
    const g = text.length <= 60000 ? parse(text) : null;
    if (g?.id !== id || (await sha(text)).slice(0, 24) !== h) continue;
    games.push({ ...g, asOf: index.at });
    tried.push(id);
  }
  if (games.length) await ingest(db, { source: String(index.source ?? "nflverse"), games }, now);
  const done = want.length === games.length;
  await db.prepare("INSERT INTO meta (k, v) VALUES ('pull', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1").bind(JSON.stringify({ at, tried, done })).run();
  return next.length;
}
