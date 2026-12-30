import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { leagueTable, type Scored, weekRecap } from "../src/domain/league.ts";
import { rivalry, seasonOf, weekOf } from "../src/domain/rivalry.ts";
import { autoFor, buildNfl, estimateWeek, makeFinder } from "../src/domain/nfl.ts";
import { headToHead } from "../src/domain/results.ts";
import type { Challenge } from "../src/domain/types.ts";
import { FEATURES } from "../hosting/api.js";
import { server } from "./server.ts";

describe("league recap", () => {
  const ids = ["a", "b", "c", "d"];
  const M = (week: number, a: string, b: string | null, sa: number, sb: number, line = 0, p: Partial<Scored> = {}): Scored => { const m = sa + line - sb; return { week, a, b, state: "settled", winner: m > 0 ? a : m < 0 ? b : "push", final: true, scoreA: String(sa), scoreB: String(sb), line: String(line), lineOn: "a", ...p }; };
  const six = (fix: Partial<Scored> = {}): Scored[] => [
    M(1, "a", "b", 60, 50), M(1, "c", "d", 70, 40), M(2, "a", "c", 62, 96, 34.5, fix), M(2, "b", null, 0, 0, 0, { state: "bye", winner: null }), M(2, "d", null, 0, 0, 0, { state: "bye", winner: null }),
    M(3, "a", "d", 0, 0, 0, { state: "void", winner: null, scoreA: null, scoreB: null }), M(3, "b", "c", 55, 55), M(4, "a", "b", 90, 20), M(4, "c", "d", 30, 31), M(5, "a", "gone-1", 40, 41), M(6, "b", "d", 80, 75, 0, { final: false }), M(6, "a", "c", 100, 10),
  ];
  const all = [...ids, "gone-1"];
  const stat = (w: number) => (w === 6 ? "scrim" : "recYds");
  test("closest finish uses the line, best total doesn't", () => { const r = weekRecap(six(), all, 2, stat)!; assert.deepEqual([r.closest!.winner, r.closest!.gap], ["a", 0.5]); assert.deepEqual(r.top, { ids: ["c"], total: 96, final: true }); assert.deepEqual(r.bests.map((b) => [b.id, b.total, b.before]), [["a", 62, 60], ["c", 96, 70]]); });
  test("a corrected winner moves the recap and matches the standings", () => {
    const fixed = six({ scoreA: "61", winner: "c" }); const r = weekRecap(fixed, all, 2, stat)!; assert.equal(r.closest!.winner, "c"); assert.equal(r.closest!.gap, 0.5); assert.deepEqual(r.streaks, [{ id: "c", n: 2 }]);
    for (const w of [1, 2, 3, 4, 5, 6]) { const x = weekRecap(fixed, all, w, stat); const t = leagueTable(fixed.filter((m) => m.week <= w), all); for (const m of x?.moves ?? []) assert.equal(m.to, t.find((y) => y.id === m.id)!.rank); }
  });
  test("pushes, voids, byes, a departed member and provisional results", () => {
    assert.equal(weekRecap(six(), all, 3, stat)!.closest, null, "a push has no winner to call close"); assert.equal(weekRecap(six(), all, 3, stat)!.played, 1); assert.equal(weekRecap(six(), all, 5, stat)!.closest!.winner, "gone-1");
    const last = weekRecap(six(), all, 6, stat)!; assert.deepEqual([last.played, last.provisional], [2, 1]); assert.deepEqual(last.bests, [], "a different stat isn't compared"); assert.equal(last.closest!.final, false); assert.equal(weekRecap(six(), all, 9, stat), null);
    assert.deepEqual(weekRecap(six(), all, 1, stat)!.moves.map((m) => m.from), [null, null, null, null]);
  });
});
describe("rivalry", () => {
  const C = (id: string, week: number, out: "A" | "B" | "push" | null, p: Record<string, unknown> = {}): Challenge => ({ id, demo: false, season: 2026, week, statId: "recYds", points: 10, line: "0", status: out ? (out === "push" ? "push" : "settled") : "open", result: out ? { outcome: out, totalA: "1", totalB: "2", lines: {} } : null, audit: [], createdAt: `2026-10-0${week}T00:00:00Z`, updatedAt: `2026-10-0${week}T00:00:00Z`, remote: { rev: 1, state: out ? "settled" : "sent", buddyId: "b", mine: "A", track: null, myTurn: false }, ...p }) as unknown as Challenge;
  test("record, trend and last five leave out provisional, other people and other seasons", () => {
    const early = C("p", 6, "A"); early.remote = { ...early.remote!, track: { state: "provisional", lock: 0, updated: "" } as never };
    const cs = [C("1", 1, "A"), C("2", 2, "B"), C("3", 3, "push"), C("4", 4, "A"), C("5", 5, "A"), C("6", 5, "A", { createdAt: "2026-10-05T01:00:00Z" }), early, C("o", 7, null), C("x", 1, "A", { season: 2025 }), C("d", 1, "A", { demo: true })];
    const r = rivalry(cs, "me", "b", 2026); assert.deepEqual([r.win, r.loss, r.push, r.points, r.provisional], [4, 1, 1, 30, 1]); assert.deepEqual(r.last, ["L", "P", "W", "W", "W"]); assert.deepEqual(r.trend.map((t) => t.total), [10, 0, 0, 10, 20, 30]); assert.equal(rivalry(cs, "me", "zz", 2026).rows.length, 0);
    assert.deepEqual([headToHead([early], "b").win, headToHead([early], "b").live], [0, 1]);
  });
  test("a season opens in August, and weeks follow the calendar", () => { assert.deepEqual(["2026-12-30", "2027-02-10", "2027-07-31", "2027-08-01"].map((d) => seasonOf(Date.parse(d))), [2026, 2026, 2026, 2027]); assert.deepEqual(["2026-08-10", "2026-09-10", "2026-12-28", "2026-12-30", "2027-03-01"].map((d) => weekOf(Date.parse(`${d}T18:00:00Z`))), [1, 1, 16, 17, 18]); });
});
describe("counts and forecasts", () => {
  test("steps are counted without who, forecasts export without people, and both need permission", async () => {
    const s = server(); const a = await s.user("Ann"); await a.ok("passed", { step: "team-added" }); assert.equal((await a.ask("passed", { step: "anything else" })).status, 400); assert.equal((await s.call("passed", { step: "team-added" })).status, 401);
    const c = await s.signed("counts", {}); assert.ok(c.body.days.some((d: { k: string }) => d.k === "step-team-added")); assert.ok(!JSON.stringify(c.body).includes(a.id)); assert.equal((await s.call("forecasts", {})).status, 404); assert.deepEqual((await s.signed("forecasts", {})).body, { next: null, rows: [] });
    const off = server({}, FEATURES.filter((f: string) => f !== "funnel")); const b = await off.user("Ben"); assert.equal((await b.ask("passed", { step: "team-added" })).status, 404);
  });
});
test("the accuracy report was made by the code in this copy", () => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const h = createHash("sha256"); for (const f of [...walk("src/engine"), "src/domain/nfl.ts", "src/domain/scoring.ts", "src/domain/stats.ts", "scripts/calibrate.ts"].sort()) h.update(readFileSync(f));
  const r = JSON.parse(readFileSync("docs/calibration/report.json", "utf8")); assert.equal(r.code, h.digest("hex").slice(0, 16), "Run scripts/calibrate.ts again"); assert.equal(r.groups.length, 7); assert.ok(r.groups.every((g: { n: number }) => g.n > 100)); assert.ok(r.files.filter((f: { role: string }) => f.role === "never seen").every((f: { season: number }) => f.season < 2025));
});
test("every request stays inside the free plan's 50 database queries", async () => {
  const s = server(); let n = 0; let top = ["", 0] as [string, number];
  const db = s.db as unknown as Record<string, any>; const prepare = db.prepare.bind(db); const batch = db.batch.bind(db);
  const wrap = (q: any): any => new Proxy(q, { get: (t, k) => (k === "bind" ? (...a: unknown[]) => wrap(t.bind(...a)) : ["run", "all", "first"].includes(String(k)) ? (...a: unknown[]) => { n++; return t[k](...a); } : k === "raw!" ? t : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
  db.prepare = (x: string) => wrap(prepare(x)); db.batch = (qs: any[]) => { n += qs.length; return batch(qs.map((q) => q["raw!"] ?? q)); };
  const people = []; for (let i = 0; i < 9; i++) people.push(await s.user(`User${i}`));
  const boss = people[0]; const { id } = await boss.ok("league_new", { name: "Big", season: 2026 }); const { invite } = await boss.ok("league_view", { id });
  const mine = (await boss.ok("sync")).me.invite;
  const run = async (name: string, f: () => Promise<unknown>) => { n = 0; await f(); if (n > top[1]) top = [name, n]; assert.ok(n <= 50, `${name} used ${n}`); };
  for (const p of people.slice(1)) { await run("league_join", () => p.ok("league_join", { code: invite })); await run("link", () => p.ok("link", { code: mine })); }
  const more = [id]; for (let i = 0; i < 3; i++) { const l = (await boss.ok("league_new", { name: `L${i}`, season: 2026 })).id; more.push(l); const c = (await boss.ok("league_view", { id: l })).invite; await people[1].ok("league_join", { code: c }); }
  for (const l of more) for (let w = 1; w <= 18; w++) await run("league_round", () => boss.ok("league_round", { id: l, week: w, stat: "recYds", scoring: null, points: 10, lock: Date.now() + 864e5 }));
  for (const c of ["sync", "league_view"]) await run(c, () => boss.ok(c, { id })); await run("tick", () => s.tick()); await run("remove", () => boss.ok("remove")); assert.ok(top[1] > 5);
  const left = await people[1].ok("league_view", { id }); assert.equal(left.matches.length, 18 * 5); assert.ok(!JSON.stringify(left).includes(boss.id));
});

test("before a season's first stats, names and the schedule still work and estimates say why not", () => {
  const d = buildNfl({ stats: null, injuries: null, games: "game_id,season,week,game_type,gameday,gametime,away_team,home_team\n2027_01_DAL_PHI,2027,1,REG,2027-09-09,20:20,DAL,PHI", rosters: "gsis_id,full_name,position,team,status,week\n00-1,Sam Example,WR,DAL,ACT,1" }, 2027, "2027-08-20T00:00:00.000Z");
  const f = makeFinder(d); const p = { id: "x", name: "Sam Example", position: "WR", team: "DAL" };
  assert.equal(autoFor(f, { week: 1, season: 2027, demo: false, sideA: [p], sideB: [p] })!.players.x.game, "2027_01_DAL_PHI"); const e = estimateWeek(d, d.players[0], "x", 1, ""); assert.ok(!e.ok && /played 0 games/.test(e.why)); assert.equal(d.throughWeek, 0);
});
