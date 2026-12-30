// Reads finished stats that a timer publishes as plain files, so no key is shared with anyone.
// STATS_URL points at a branch only the repository's owner and its own timer can change.
import { gameFile, ingest } from "./grade.js";
import { parse, sha } from "./lib.js";

const ID = /^20\d\d_\d\d_[A-Z]{2,3}_[A-Z]{2,3}$/;
const HASH = /^[0-9a-f]{24}$/;
/** Few enough to stay inside the free plan's limits next to grading. */
const PER_RUN = 4;
const MIN = 60_000;
/** A file that won't load is tried again after 5, 10, 20 minutes and so on, up to every 2 hours. Half a minute less, so a timer that runs a little early still counts. */
const wait = (n) => Math.min(120, 5 * 2 ** (n - 1)) * MIN - MIN / 2;
const FRESH = { at: 0, ok: null, seen: null, bad: null, fails: {}, held: {}, left: 0, since: null };
export const pullState = async (db) => ({ ...FRESH, ...parse((await db.prepare("SELECT v FROM meta WHERE k = 'pull'").first())?.v, {}) });
const save = (db, s) => db.prepare("INSERT INTO meta (k, v) VALUES ('pull', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1").bind(JSON.stringify(s)).run();

/**
 * Returns how many games were stored this time. Every game stands alone: one that fails is noted
 * and tried later, behind any that haven't been tried, so it can't hold up the others.
 *   at     time on the newest list       seen   when a list last loaded     ok    when a game was last stored
 *   bad    the list itself is failing    fails  games that won't load       held  versions refused as older or less complete
 *   left   games still to load or mark         since  when that wait began
 */
export async function pull(db, env, now = Date.now()) {
  if (!env.statsUrl || !env.flags.has("scoring")) return 0;
  const get = async (f) => { const r = await env.fetch(`${env.statsUrl}/${f}`, { headers: { "user-agent": "buddy-bets" }, signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(`answered ${r.status}`); return r.text(); };
  const s = await pullState(db);
  let index = null; let list = [];
  try {
    index = parse(await get("index.json"));
    list = Object.entries(index?.games ?? {}).filter(([id, h]) => ID.test(id) && HASH.test(h)).slice(0, 120);
    if (index?.v !== 1 || Number.isNaN(Date.parse(index.at)) || !list.length) throw new Error("wasn't readable");
    if (Date.parse(index.at) > now + 6e5) throw new Error("is dated in the future");
  } catch (e) {
    await save(db, { ...s, bad: { since: s.bad?.since ?? now, n: (s.bad?.n ?? 0) + 1, why: String(e?.message ?? e).slice(0, 80) } });
    return 0;
  }
  const at = Date.parse(index.at);
  // An older copy of the list says nothing new.
  if (at < s.at) return 0;
  const fresh = at > s.at;
  if (!fresh && !s.left && !s.bad) return 0;
  const have = new Map((await db.prepare("SELECT id, hash FROM games WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(list.map(([id]) => id))).all()).results.map((g) => [g.id, g.hash]));
  if (fresh) {
    // Looked at again and nothing moved. That's what lets a result become final, so a game that failed to load never counts.
    const same = JSON.stringify(list.filter(([id, h]) => have.get(id) === h && !s.fails[id]).map(([id]) => id));
    await db.batch([
      db.prepare("UPDATE games SET as_of = ?2 WHERE as_of < ?2 AND id IN (SELECT value FROM json_each(?1))").bind(same, Math.min(at, now)),
      db.prepare("UPDATE autos SET due = 1, seq = seq + 1 WHERE state = 'provisional' AND final_at <= ?2 AND bet IN (SELECT bet FROM auto_games WHERE game IN (SELECT value FROM json_each(?1)))").bind(same, now),
    ]);
  }
  const want = list.filter(([id, h]) => have.get(id) !== h && s.held[id] !== h);
  const open = new Set(want.map(([id]) => id));
  const fails = Object.fromEntries(Object.entries(s.fails).filter(([id]) => open.has(id)));
  const held = Object.fromEntries(list.filter(([id, h]) => s.held[id] === h));
  // Untried games first, then whichever failure has waited longest.
  // nflverse drops a cancelled game instead of saying so, and a game moved to another week gets a new id. One that's
  // missing while the rest of its week is listed can't be trusted until it's back.
  const weeks = [...new Set(list.map(([id]) => id.slice(0, 7)))];
  const gone = (await db.prepare("SELECT id FROM games WHERE substr(id, 1, 7) IN (SELECT value FROM json_each(?1)) AND id NOT IN (SELECT value FROM json_each(?2)) AND status NOT IN ('final', 'unlisted') AND as_of < ?3 ORDER BY kickoff").bind(JSON.stringify(weeks), JSON.stringify(list.map(([id]) => id)), Math.min(at, now)).all()).results;
  const ready = want.filter(([id]) => !fails[id] || fails[id].until <= now).sort(([a], [b]) => (fails[a]?.until ?? 0) - (fails[b]?.until ?? 0)).slice(0, PER_RUN);
  // Vanished games come first, soonest kickoff first, but always leave a place for a file that's ready to load.
  const drop = gone.slice(0, PER_RUN - (ready.length ? 1 : 0));
  const next = ready.slice(0, PER_RUN - drop.length);
  const games = [];
  await Promise.all(next.map(async ([id, h]) => {
    try {
      const text = await get(`games/${id}.json`);
      if (text.length > 60000) throw new Error("is too large");
      // Files and the list are cached apart, so a mismatch can just mean one of them is a few minutes old.
      if ((await sha(text)).slice(0, 24) !== h) throw new Error("doesn't match the list");
      const g = { ...parse(text), asOf: index.at };
      if (g.id !== id) throw new Error("is for another game");
      games.push(gameFile(g));
    } catch (e) {
      const n = (fails[id]?.n ?? 0) + 1;
      fails[id] = { n, since: fails[id]?.since ?? now, until: now + wait(n), why: String(e?.message ?? e).slice(0, 80) };
    }
  }));
  const order = next.map(([id]) => id);
  games.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const lost = !drop.length ? [] : (await db.prepare("SELECT body FROM games WHERE id IN (SELECT value FROM json_each(?1)) ORDER BY kickoff").bind(JSON.stringify(drop.map((g) => g.id))).all()).results.map((g) => ({ ...parse(g.body), status: "unlisted", complete: false, players: {}, asOf: index.at }));
  if (games.length || lost.length) {
    const r = await ingest(db, { source: String(index.source ?? "nflverse"), games: [...lost, ...games] }, now);
    for (const g of games) { delete fails[g.id]; if (r.refused.includes(g.id)) held[g.id] = list.find(([id]) => id === g.id)[1]; }
  }
  // Both kinds of work count, so the next run carries on even when the list itself hasn't changed.
  const left = want.length - games.length + gone.length - lost.length;
  await save(db, { at, ok: games.length ? now : s.ok, seen: now, bad: null, fails, held, left, since: left ? s.since ?? now : null });
  return games.length + lost.length;
}

const HOUR = 60 * MIN;
/** Is the results machinery keeping up? Game ids and times only, so anyone may ask. */
export async function health(db, env, now = Date.now()) {
  if (!env.flags.has("scoring")) return { ok: true, scoring: false, problems: [] };
  const s = await pullState(db);
  const [due, behind, quiet, bare] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM autos WHERE due = 1").first(),
    // Kicked off over 36 hours ago, still no full stats, and someone is waiting on it.
    db.prepare("SELECT id, kickoff, as_of FROM games WHERE status IN ('scheduled', 'live', 'final') AND kickoff < ?1 AND COALESCE(json_extract(body, '$.complete'), 0) = 0 AND id IN (SELECT ag.game FROM auto_games ag JOIN bets b ON b.id = ag.bet WHERE b.state = 'accepted') ORDER BY kickoff LIMIT 20").bind(now - 36 * HOUR).all(),
    // nflverse never says why a game has no score. Only a person can.
    db.prepare("SELECT id, status, kickoff FROM games WHERE status = 'unlisted' OR (status IN ('scheduled', 'live') AND kickoff < ?1) ORDER BY kickoff LIMIT 20").bind(now - 24 * HOUR).all(),
    db.prepare("SELECT COUNT(*) AS n FROM games WHERE status = 'scheduled' AND kickoff BETWEEN ?1 AND ?2 AND json_type(body, '$.who') IS NULL").bind(now, now + 168 * HOUR).first(),
  ]);
  const problems = [];
  const failing = Object.entries(s.fails).map(([game, f]) => ({ game, tries: f.n, since: f.since, next: f.until, why: f.why }));
  if (env.statsUrl) {
    if (s.bad && now - s.bad.since > HOUR) problems.push(`The stats list has been failing for ${Math.round((now - s.bad.since) / HOUR)} hours: it ${s.bad.why}.`);
    if (s.at && now - s.at > 30 * HOUR) problems.push(`The newest stats list is ${Math.round((now - s.at) / HOUR)} hours old.`);
    const stuck = failing.filter((f) => now - f.since > 3 * HOUR);
    if (stuck.length) problems.push(`${stuck.length} game file${stuck.length > 1 ? "s haven't" : " hasn't"} loaded for over 3 hours: ${stuck.slice(0, 5).map((f) => f.game).join(", ")}.`);
    if (s.left && s.since && now - s.since > 6 * HOUR) problems.push(`${s.left} games have been waiting to load for ${Math.round((now - s.since) / HOUR)} hours.`);
  }
  if (due.n > 40) problems.push(`${due.n} challenges are waiting to be worked out.`);
  if (behind.results.length) problems.push(`No full stats more than 36 hours after kickoff: ${behind.results.map((g) => g.id).join(", ")}.`);
  const late = quiet.results.filter((g) => g.status !== "unlisted").map((g) => g.id);
  const off = quiet.results.filter((g) => g.status === "unlisted").map((g) => g.id);
  if (late.length) problems.push(`No score a day after kickoff: ${late.join(", ")}. If it was postponed, suspended or cancelled, mark it in game-status.json.`);
  if (off.length) problems.push(`Gone from the schedule: ${off.join(", ")}. Find out what happened and mark it in game-status.json.`);
  return { ok: !problems.length, scoring: true, problems, list: s.at || null, listSeen: s.seen, lastStored: s.ok, toLoad: s.left, failing, held: Object.keys(s.held), grading: due.n, noRosters: bare.n, behind: behind.results.map((g) => ({ game: g.id, checked: g.as_of })) };
}
