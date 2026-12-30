// Wider checks for RELEASE-01 and 02. The auditor's own two are in release-edge-audit.test.ts, unchanged. All data is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error plain JavaScript, shared with the Worker
import { gateView } from "../hosting/kickoff.js";
import { checkSchedule } from "../src/domain/feed.ts";
import type { FeedGame } from "../src/domain/grade.ts";
import { server } from "./server.ts";

const MIN = 60e3; const H = 3600e3;
const hash = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 24);
const clock = async <T>(n: number, f: () => Promise<T>): Promise<T> => { const real = Date.now; try { Date.now = () => n; return await f(); } finally { Date.now = real; } };
const L = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"; const make = (i: number, n: number, week = 17): FeedGame => ({ id: `2026_${week}_A${L[i % 26]}${L[Math.floor(i / 26)]}_B${L[i % 26]}${L[Math.floor(i / 26)]}`, season: 2026, week, type: "REG", away: `A${L[i % 26]}${L[Math.floor(i / 26)]}`, home: `B${L[i % 26]}${L[Math.floor(i / 26)]}`, kickoff: new Date(n + (40 + i) * H).toISOString(), asOf: "", status: "scheduled", complete: false, players: {} });
function host() {
  const s = server(); const files: Record<string, string> = {}; const broken = new Set<string>(); let q = 0; const real = s.db.prepare; s.db.prepare = (x: string) => { q++; return real(x); };
  Object.assign(s.env, { ingestSecret: undefined, statsUrl: "https://f.test", fetch: async (u: string) => { const f = u.slice(15); return broken.has(f) || !files[f] ? new Response("", { status: 503 }) : new Response(files[f]); } });
  const publish = async (at: number, gs: FeedGame[]) => { const list: Record<string, string> = {}; for (const { asOf: _, ...g } of gs) { const t = JSON.stringify(g); files[`games/${g.id}.json`] = t; list[g.id] = await hash(t); } files["index.json"] = JSON.stringify({ v: 1, at: new Date(at).toISOString(), games: list }); };
  const run = async (from: number, n: number) => { let most = 0; for (let i = 0; i < n; i++) { q = 0; await s.tick(from + i * 5 * MIN); most = Math.max(most, q); } return most; };
  const by = async (status: string) => (await s.db.prepare("SELECT id FROM games WHERE status = ?1 ORDER BY kickoff").bind(status).all()).results.map((g) => g.id as string);
  return { s, broken, publish, run, by, health: (at: number) => clock(at, async () => (await s.call("health")).body) };
}
test("a whole week vanishing drains on one unchanged list, soonest first, while new files keep loading, inside 50 queries", async () => {
  const h = host(); const n = Date.now(); const gs = Array.from({ length: 16 }, (_, i) => make(i, n)); await h.publish(n, gs); await h.run(n, 5); assert.equal((await h.by("scheduled")).length, 16);
  const fresh = [make(20, n), make(21, n)]; const bad = make(22, n); h.broken.add(`games/${bad.id}.json`); await h.publish(n + H, [gs[15], ...fresh, bad]);
  let most = await h.run(n + H, 1); assert.deepEqual(await h.by("unlisted"), gs.slice(0, 3).map((g) => g.id)); assert.equal((await h.by("scheduled")).includes(fresh[0].id), true, "a waiting file still gets a place"); let x = await h.health(n + H); assert.equal(x.ok, false); assert.equal(x.toLoad, 14, "what's left is counted");
  most = Math.max(most, await h.run(n + H + 5 * MIN, 5)); assert.deepEqual(await h.by("unlisted"), gs.slice(0, 15).map((g) => g.id)); assert.deepEqual((await h.by("scheduled")).sort(), [gs[15].id, ...fresh.map((g) => g.id)].sort()); assert.ok(most <= 50, String(most));
  x = await h.health(n + 2 * H); assert.equal(x.toLoad, 1, "only the broken file"); assert.match(x.problems.join(), /Gone from the schedule/);
  h.broken.clear(); await h.run(n + 3 * H, 1); assert.equal((await h.health(n + 3 * H)).toLoad, 0);
  // Once it's all done, the same list costs nothing more.
  assert.ok(await h.run(n + 4 * H, 1) < 10);
});
test("games that come back halfway through are open again, and none are left behind", async () => {
  const h = host(); const n = Date.now(); const gs = Array.from({ length: 9 }, (_, i) => make(i, n)); await h.publish(n, gs); await h.run(n, 3); await h.publish(n + H, [gs[8]]); await h.run(n + H, 1); assert.equal((await h.by("unlisted")).length, 4);
  await h.publish(n + 2 * H, gs); await h.run(n + 2 * H, 2); assert.equal((await h.by("unlisted")).length, 0); assert.equal((await h.by("scheduled")).length, 9); assert.equal((await h.health(n + 2 * H)).ok, true);
});
test("a partly missing schedule is never published", () => { const n = Date.now(); const all = Array.from({ length: 272 }, (_, i) => make(i, n)); checkSchedule(all); checkSchedule(all.slice(3)); assert.throws(() => checkSchedule(all.slice(20)), /only has 252 of 272 games. Nothing was changed/); });
test("what older apps go by: the kickoff inside track always matches, and they never see a status they can't read", () => {
  const n = 1000; const track = { lock: 5000, reason: "exact", games: [{ id: "g", status: "unlisted" }, { id: "h", status: "scheduled" }] };
  const shut = gateView({ why: "No" }, track, n, true); assert.equal(shut.track.lock, n); assert.equal(shut.closes, n); assert.deepEqual(shut.track.games.map((g: { status: string }) => g.status), ["cancelled", "scheduled"]); assert.equal(shut.track.reason, "exact");
  assert.equal(gateView({ closes: 3000, note: "", ids: [] }, track, n, true).track.lock, 3000, "an earlier game counts there too"); assert.equal(gateView({ closes: null, note: "x", ids: [] }, track, n, true).track, undefined);
  assert.equal(gateView({ why: "No" }, track, n).track.games[0].status, "unlisted", "the new app gets the real one"); assert.equal(gateView(undefined, track, n, true).track.games[0].status, "cancelled", "accepted ones too"); assert.equal(track.games[0].status, "unlisted", "nothing stored is changed");
});
