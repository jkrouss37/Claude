// Acceptance checks for BB-AUDIT-01 to 05. The audit's own five tests are in independent-repro.test.ts, unchanged.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import { createChallenge, type NewChallenge } from "../src/domain/challenge.ts";
import type { FeedGame } from "../src/domain/grade.ts";
import { toRow } from "../src/domain/gameday.ts";
import { type Bet, fromBet, toTerms } from "../src/domain/remote.ts";
import { defaultCustom, PRESETS } from "../src/domain/scoring.ts";
import { server, type User } from "./server.ts";

const H = 3600e3; const D = 24 * H; const MIN = 60e3;
const G = "2026_17_AAA_BBB"; const G2 = "2026_17_CCC_DDD";
type P = { id: string; name: string; position: "QB" | "WR" | "RB"; team: string; nfl: string; game: string };
const P = (n: number, team: string, game: string, position: P["position"] = "WR"): P => ({ id: `p${n}-${position.toLowerCase()}`, name: `Player ${"ABCDEFGH"[n]}`, position, team, nfl: `00-000000${n}`, game });
const a = P(1, "AAA", G); const b = P(2, "BBB", G); const c2 = P(3, "CCC", G2);
const mapOf = (...ps: P[]) => ({ v: 1, players: Object.fromEntries(ps.map((p) => [p.id, { nfl: p.nfl, game: p.game }])) });
const file = (id: string, kick: number, at: number, more: Partial<FeedGame> = {}, rows: [P, Record<string, number>][] = []): FeedGame => ({ id, season: Number(id.slice(0, 4)), week: Number(id.slice(5, 7)), type: "REG", away: id.slice(8, 11), home: id.slice(12), kickoff: new Date(kick).toISOString(), asOf: new Date(at).toISOString(), status: "scheduled", complete: false, players: Object.fromEntries(rows.map(([p, s]) => [p.nfl, { n: p.name, p: p.position, t: p.team, s }])), ...more });
const terms = (A: P[], B: P[], line = "0", more: Partial<NewChallenge> = {}) => { const s = (ps: P[]) => ps.map((p) => ({ id: p.id, name: p.name, position: p.position, team: p.team, projected: null })); return createChallenge({ season: 2026, week: 17, statId: "recYds", scoring: null, sideA: s(A), sideB: s(B), nameA: "Jordan", nameB: "Sam", line, points: 10, snapshot: null, demo: false, ...more }); };
const clock = async <T>(n: number, f: () => Promise<T>): Promise<T> => { const real = Date.now; try { Date.now = () => n; return await f(); } finally { Date.now = real; } };
const setup = async (flags?: string[]) => { const s = flags ? server({}, flags) : server(); const x = await s.user("Jordan"); const y = await s.user("Sam", (await x.ok("sync")).me.invite); return { s, x, y }; };
const betOf = async (u: User, id: string) => (await u.ok("sync", { since: 0 })).bets.find((v: Bet) => v.id === id) as Bet & { track: { state: string; suggest: object | null; reason: string } };
const seen = async (u: User, id: string) => fromBet(await betOf(u, id), u.id)!;
const yards = (n: number) => ({ total: null, comps: { recYds: String(n) } });

async function finalOne() {
  const t = await setup(); const now = Date.now(); const kick = now + H;
  const feed = (at: number, g: FeedGame) => clock(at, async () => { assert.equal((await t.s.feed(g)).status, 200); });
  const score = (at: number, A: number, B: number) => feed(at, file(G, kick, at, { status: "final", complete: true }, [[a, { recYds: A }], [b, { recYds: B }]]));
  const { id: league } = await t.x.ok("league_new", { name: "L", season: 2026 }); await t.y.ok("league_join", { code: (await t.x.ok("league_view", { id: league })).invite });
  await feed(now, file(G, kick, now));
  await t.x.ok("league_round", { id: league, week: 17, stat: "recYds", scoring: null, points: 10, lock: kick });
  const pairing = (await t.x.ok("league_view", { id: league })).matches[0].id;
  const { id, auto } = await t.x.ok("send", { to: t.y.id, side: "A", pairing, terms: toTerms(terms([a], [b]), "Jordan", "Sam", "A"), auto: mapOf(a, b) }); assert.equal(auto, true);
  await t.y.ok("act", { id, rev: 1, action: "accept" });
  const table = async () => (await t.y.ok("league_view", { id: league })).table.map((r: { id: string; win: number; loss: number }) => [r.id === t.x.id ? "x" : "y", r.win, r.loss]);
  const all = async () => { const [p, q] = [await seen(t.x, id), await seen(t.y, id)]; assert.deepEqual([p.result, p.remote!.track], [q.result, q.remote!.track], "both people see the same thing"); return { outcome: p.result!.outcome, state: p.remote!.track!.state, day: toRow(p, t.x.id)!.status, ledger: (await t.x.ok("ledger", { id })).entries.length, table: await table(), told: (await t.x.ok("sync")).inbox.filter((i: { kind: string }) => i.kind !== "accepted" && i.kind !== "sent").length }; };
  const late = kick + 16 * D;
  return { ...t, id, kick, feed, score, late, all, act: async (u: User, action: string, data?: object) => u.ask("act", { id, rev: (await betOf(u, id)).rev, action, ...(data ? { data } : {}) }) };
}

describe("BB-AUDIT-01 a final result stays final", () => {
  const A = { outcome: "A", state: "final", day: "final", ledger: 1, table: [["x", 1, 0], ["y", 0, 1]], told: 1 };
  test("repeated, distinct, missing, cancelled and recovered late files change nothing but the suggestion", async () => {
    const f = await finalOne(); await f.score(f.kick + 4 * H, 100, 90); await f.score(f.late, 100, 90); assert.deepEqual(await f.all(), A);
    const review = { ...A, state: "review" }; let at = f.late;
    for (const n of [101, 101, 102, 130]) { await f.score((at += 1000), 100, n); assert.deepEqual(await f.all(), review, `late ${n}`); }
    assert.equal(((await betOf(f.x, f.id)).track.suggest as Record<string, { comps: { recYds: string } }>)[b.id].comps.recYds, "130", "the newest numbers are the suggestion");
    await f.feed((at += 1000), file(G, f.kick, at, { status: "cancelled" })); assert.deepEqual(await f.all(), review); assert.equal((await betOf(f.x, f.id)).track.suggest ?? null, null);
    await f.score((at += 1000), 90, 131); assert.deepEqual(await f.all(), review, "coming back from a cancelled file isn't a fresh start");
    await f.feed((at += 1000), file(G, f.kick, at, { status: "final", complete: true }, [[a, { recYds: 100 }]])); assert.deepEqual(await f.all(), review, "a missing stat line");
    await f.score((at += 1000), 100, 90); assert.deepEqual(await f.all(), A, "back to the agreed numbers"); await f.score((at += 1000), 100, 95); assert.equal((await f.all()).state, "review"); await f.score((at += 1000), 100, 140); assert.deepEqual(await f.all(), review);
    const stamp = (await f.s.db.prepare("SELECT finalized FROM autos").first()).finalized; assert.equal(stamp, f.late, "the time it became final never moves");
  });
  test("it changes once, when both agree, and then belongs to them", async () => {
    const f = await finalOne(); await f.score(f.kick + 4 * H, 100, 90); await f.score(f.late, 100, 90); await f.score(f.late + 1000, 100, 101);
    const lines = (await betOf(f.x, f.id)).track.suggest; assert.equal((await f.act(f.x, "propose", { kind: "result", lines, source: "NFL stats", reason: "Later stat correction" })).status, 200); assert.equal((await f.all()).outcome, "A", "asking changes nothing");
    await f.score(f.late + 2000, 100, 102); assert.equal((await f.all()).outcome, "A"); assert.equal((await f.act(f.x, "confirm")).status, 409, "you can't confirm your own");
    assert.equal((await f.act(f.y, "confirm")).status, 200); let v = await f.all(); assert.deepEqual([v.outcome, v.ledger, v.told, v.table], ["B", 2, 2, [["y", 1, 0], ["x", 0, 1]]]);
    await f.score(f.late + 3000, 200, 1); v = await f.all(); assert.deepEqual([v.outcome, v.ledger, v.told], ["B", 2, 2]);
  });
  test("before the deadline, corrections and recovered games still settle themselves", async () => {
    const f = await finalOne(); await f.score(f.kick + 4 * H, 100, 90); await f.score(f.kick + 2 * D, 100, 95); let v = await f.all(); assert.deepEqual([v.outcome, v.state, v.ledger, v.table[0][1]], ["A", "provisional", 2, 0]);
    await f.feed(f.kick + 3 * D, file(G, f.kick, f.kick + 3 * D, { status: "suspended" })); assert.equal((await f.all()).day, "provisional"); await f.score(f.kick + 4 * D, 100, 120); v = await f.all(); assert.deepEqual([v.outcome, v.state, v.ledger], ["B", "provisional", 3]);
    await f.score(f.late, 100, 120); assert.equal((await f.all()).state, "final");
  });
  test("an agreement or a newer file landing mid-calculation always wins", async () => {
    const f = await finalOne(); await f.score(f.kick + 4 * H, 100, 90);
    const db = f.s.db as unknown as { batch: (q: unknown[]) => Promise<unknown> }; const batch = db.batch.bind(db);
    const between = async (during: () => Promise<unknown>, run: () => Promise<unknown>) => { let fired = false; db.batch = async (q) => { if (!fired) { fired = true; db.batch = batch; await during(); } return batch(q); }; await run(); db.batch = batch; };
    const lines = { [a.id]: yards(100), [b.id]: yards(150) }; await f.act(f.x, "propose", { kind: "result", lines, source: "TV", reason: "" });
    const body = file(G, f.kick, f.kick + 5 * H, { status: "final", complete: true }, [[a, { recYds: 100 }], [b, { recYds: 91 }]]); const { asOf: _, ...raw } = body;
    await f.s.db.prepare("UPDATE games SET body = ?1").bind(JSON.stringify(raw)).run(); await f.s.db.prepare("UPDATE autos SET due = 1, seq = seq + 1").run();
    await between(async () => assert.equal((await f.act(f.y, "confirm")).status, 200), () => f.s.tick(f.kick + 5 * H));
    let v = await f.all(); assert.deepEqual([v.outcome, v.ledger], ["B", 2], "the agreement stands"); await f.s.tick(f.kick + 5 * H); v = await f.all(); assert.equal(v.outcome, "B"); assert.match((await betOf(f.x, f.id)).track.reason, /You both agreed/, "and grading ran again on top of it");
    const g = await finalOne(); await g.score(g.kick + 4 * H, 100, 90); const db2 = g.s.db as unknown as typeof db; const batch2 = db2.batch.bind(db2); let fired = false;
    await g.s.db.prepare("UPDATE autos SET due = 1").run();
    db2.batch = async (q) => { if (!fired) { fired = true; await g.s.db.prepare("UPDATE games SET body = replace(body, '\"recYds\":90', '\"recYds\":180')").run(); await g.s.db.prepare("UPDATE autos SET due = 1, seq = seq + 1").run(); } return batch2(q); };
    await g.s.tick(g.kick + 4.5 * H); db2.batch = batch2; await g.s.tick(g.kick + 4.6 * H); assert.equal((await g.all()).outcome, "B", "the newer file isn't lost");
  });
  test("one unreadable challenge doesn't hold up grading for the rest", async () => {
    const f = await finalOne(); await f.s.db.prepare("INSERT INTO bets SELECT 'broken', sender, receiver, side, 'settled', terms, NULL, '{\"by\":\"auto\"}', log, rev, created, updated FROM bets WHERE id = ?1").bind(f.id).run(); await f.s.db.prepare("INSERT INTO autos (bet, players, lock, state, track, due, scoring, updated) SELECT 'broken', players, lock, 'provisional', track, 1, 1, 0 FROM autos WHERE bet = ?1").bind(f.id).run(); await f.s.db.prepare("INSERT INTO auto_games VALUES (?1, 'broken')").bind(G).run();
    await f.score(f.kick + 4 * H, 100, 90); assert.equal((await seen(f.x, f.id)).result!.outcome, "A");
  });
  test("the migration keeps every existing result and marks the ones already final", () => {
    const dir = new URL("../hosting/", import.meta.url); const sql = (n: string) => readFileSync(new URL(n, dir), "utf8"); const db = new DatabaseSync(":memory:");
    db.exec(sql("schema.sql")); db.exec(sql("migrations/001_roadmap.sql")); db.exec(sql("migrations/002_game_day.sql"));
    const row = (id: string, betState: string, state: string, finalAt: number | null, updated: number) => { db.prepare("INSERT INTO bets VALUES (?, 'x', 'y', 'A', ?, '{}', NULL, '{}', '[]', 1, 1, 1)").run(id, betState); db.prepare("INSERT INTO autos (bet, players, lock, state, track, due, final_at, scoring, updated) VALUES (?, '{}', 1, ?, '{}', 0, ?, 1, ?)").run(id, state, finalAt, updated); };
    row("final", "settled", "final", 50, 60); row("late", "settled", "review", 50, 70); row("early", "settled", "review", 50, 40); row("prov", "settled", "provisional", 50, 60); row("open", "accepted", "review", null, 70);
    const before = JSON.stringify(db.prepare("SELECT * FROM bets").all()); db.exec(sql("migrations/003_integrity.sql")); assert.equal(JSON.stringify(db.prepare("SELECT * FROM bets").all()), before);
    assert.deepEqual(db.prepare("SELECT bet FROM autos WHERE finalized IS NOT NULL ORDER BY bet").all().map((r) => r.bet), ["final", "late"]);
    db.prepare("INSERT INTO autos (bet, players, lock, state, track, due, final_at, scoring, updated) SELECT 'old-worker', players, lock, state, track, due, final_at, scoring, updated FROM autos WHERE bet = 'final'").run(); db.exec(sql("migrations/003_integrity_down.sql")); assert.equal((db.prepare("SELECT COUNT(*) AS n FROM autos").get() as { n: number }).n, 6);
  });
  test("a row the previous Worker marked final is protected too", async () => { const f = await finalOne(); await f.score(f.kick + 4 * H, 100, 90); await f.score(f.late, 100, 90); await f.s.db.prepare("UPDATE autos SET finalized = NULL").run(); await f.score(f.late + 1000, 100, 101); await f.score(f.late + 2000, 100, 102); await f.score(f.late + 3000, 100, 103); const v = await f.all(); assert.deepEqual([v.outcome, v.ledger, v.day], ["A", 1, "final"]); });
});

describe("BB-AUDIT-02 nobody can start or accept a challenge on a game that's begun", () => {
  const now = Date.now();
  const send = (t: Awaited<ReturnType<typeof setup>>, c = terms([a], [b]), more: object = { auto: mapOf(a, b) }) => t.x.ask("send", { to: t.y.id, side: "A", terms: toTerms(c, "Jordan", "Sam", "A"), ...more });
  test("each game status, with and without the app's own game list, scoring on or off", async () => {
    for (const flags of [undefined, ["counter"], []]) for (const more of [{ auto: mapOf(a, b) }, {}]) for (const [status, kick, want] of [["scheduled", now + H, 200], ["scheduled", now - H, 409], ["live", now - H, 409], ["final", now - 5 * H, 409], ["suspended", now - 5 * H, 409], ["postponed", now - H, 200], ["cancelled", now + H, 409]] as const) {
      const t = await setup(); await t.s.feed(file(G, kick, now - 1000, { status })); (t.s.env as { flags: Set<string> }).flags = new Set(flags ?? [...t.s.env.flags]); const r = await send(t, undefined, more); assert.equal(r.status, want, `${status} ${flags} ${Object.keys(more)} ${r.body.error ?? ""}`);
      if (want === 409) assert.equal((await t.x.ok("sync")).bets.length, 0, "nothing is stored");
    }
  });
  test("an unsupported stat, a false game list, a blank or wrong team and a past week don't get round it", async () => {
    const t = await setup(); await t.s.feed(file(G, now - 5 * H, now - 1000, { status: "final", complete: true }, [[a, { recYds: 1 }], [b, { recYds: 2 }]]), file(G2, now + H, now - 1000), file("2026_18_EEE_FFF", now + 7 * D, now - 1000));
    assert.equal((await send(t, terms([a], [b], "0", { statId: "longRec" }))).status, 409); assert.equal((await send(t, undefined, { auto: { v: 1, players: { [a.id]: { nfl: a.nfl, game: G2 }, [b.id]: { nfl: b.nfl, game: G2 } } } })).status, 409);
    for (const team of ["", "CCC", "FA"]) { const r = await send(t, terms([{ ...a, team }], [{ ...b, team }]), {}); assert.equal(r.status, 409, team); }
    const lost = { ...P(5, "", G), name: "Nobody Known" }; assert.match((await send(t, terms([c2], [lost]), {})).body.error!, /couldn't be matched to a game/); assert.equal((await send(t, terms([c2], [{ ...lost, team: "DDD" }]), {})).status, 200, "his own game is still ahead");
    assert.match((await send(t, terms([a], [b], "0", { week: 3 }), {})).body.error!, /already over/); assert.equal((await send(t, terms([a], [b], "0", { season: 2024 }), {})).status, 409); assert.equal((await send(t, terms([a], [b], "0", { week: 19 }), {})).status, 200, "a week that isn't loaded yet stays open");
  });
  test("the earliest of several games decides, on the schedule as it is now", async () => {
    const t = await setup(); await t.s.feed(file(G, now + H, now - 1000), file(G2, now + 3 * D, now - 1000)); const r = await send(t, terms([a], [c2]), {}); assert.equal(r.status, 200); assert.equal((await betOf(t.y, r.body.id) as { closes?: number }).closes, now + H, "both can see when it closes, even settled by hand"); assert.equal(fromBet(await betOf(t.y, r.body.id), t.y.id)!.remote!.closes, now + H);
    const accept = (at: number) => clock(at, () => t.y.ask("act", { id: r.body.id, rev: 1, action: "accept" })); const late = await accept(now + 2 * H); assert.equal(late.status, 409); assert.equal((await clock(now + 2 * H, () => send(t, terms([a], [c2]), {}))).body.error, late.body.error, "both sides get the same reason");
    await t.s.feed(file(G, now + 2 * D, now - 500)); assert.equal((await accept(now + 2 * H)).status, 200, "moved later: it's open again");
    const r2 = await send(t, terms([a], [c2]), {}); await t.s.feed(file(G2, now - H, now - 400)); assert.equal((await t.y.ask("act", { id: r2.body.id, rev: 1, action: "accept" })).status, 409, "moved earlier: it's closed");
  });
  test("counteroffers and league challenges, and a switch turned off in between", async () => {
    const f = await finalOne().catch((e) => { throw e; }); void f;
    const t = await setup(); await t.s.feed(file(G, now + H, now - 1000)); const r = await send(t, undefined, {}); const count = (u: User, rev: number, at: number) => clock(at, () => u.ask("counter", { id: r.body.id, rev, mid: `m${at}`, line: `${rev}.5`, points: 10, snapshot: null }));
    assert.equal((await count(t.y, 1, now)).status, 200); const late = await count(t.x, 2, now + 2 * H); assert.equal(late.status, 409); assert.match(late.body.error!, /already started/);
    (t.s.env as { flags: Set<string> }).flags = new Set(["counter"]); assert.equal((await clock(now + 2 * H, () => t.x.ask("act", { id: r.body.id, rev: 2, action: "accept" }))).status, 409, "turning scoring off doesn't reopen it"); assert.equal((await clock(now + 2 * H, () => t.x.ask("act", { id: r.body.id, rev: 2, action: "decline" }))).status, 200);
    const u = await setup(); const { id } = await u.x.ok("league_new", { name: "L", season: 2026 }); await u.y.ok("league_join", { code: (await u.x.ok("league_view", { id })).invite }); await u.x.ok("league_round", { id, week: 17, stat: "recYds", scoring: null, points: 10, lock: now + 5 * D }); const pairing = (await u.x.ok("league_view", { id })).matches[0].id;
    assert.equal((await send(u, terms([a], [b], "0", { demo: true }), { pairing })).status, 400, "samples can't count"); await u.s.feed(file(G, now + H, now - 1000)); const m = await send(u, undefined, { pairing }); assert.equal(m.status, 200); assert.equal((await clock(now + 2 * H, () => u.y.ask("act", { id: m.body.id, rev: 1, action: "accept" }))).status, 409, "the league's later lock doesn't help");
  });
  test("future and unknown games can still be settled by hand", async () => { const t = await setup(); const r = await send(t, terms([a], [b], "0", { statId: "longRec" }), {}); assert.equal(r.status, 200); assert.equal((await t.y.ask("act", { id: r.body.id, rev: 1, action: "accept" })).status, 200); const s = await send(t, terms([{ ...a, id: "demo-a" }], [{ ...b, id: "demo-b" }], "0", { demo: true }), {}); assert.equal(s.status, 200); });
});

describe("BB-AUDIT-03 only complete, valid results are recorded", () => {
  const start = async (c = terms([a], [b])) => { const t = await setup(); const { id } = await t.x.ok("send", { to: t.y.id, side: "A", terms: toTerms(c, "Jordan", "Sam", "A") }); await t.y.ok("act", { id, rev: 1, action: "accept" }); const rev = async () => (await betOf(t.x, id)).rev; return { ...t, id, propose: async (data: unknown) => (await t.x.ask("act", { id, rev: await rev(), action: "propose", data: data as object })).status, confirm: async () => (await t.y.ask("act", { id, rev: await rev(), action: "confirm" })).status, bet: () => betOf(t.x, id), done: async (data: unknown) => { const p = await t.x.ask("act", { id, rev: await rev(), action: "propose", data: data as object }); return p.status === 200 ? (await t.y.ask("act", { id, rev: await rev(), action: "confirm" })).status : p.status; } }; };
  const res = (lines: unknown, more: object = {}) => ({ kind: "result", lines, source: "TV", reason: "", ...more });
  test("bad results are refused and nothing moves", async () => {
    const f = await start(); const good = { [a.id]: yards(10), [b.id]: yards(5) }; const was = JSON.stringify(await f.bet());
    const bad: [string, unknown][] = [["empty", {}], ["one player", { [a.id]: yards(1) }], ["blank", { ...good, [b.id]: { total: null, comps: { recYds: "" } } }], ["words", { ...good, [b.id]: { total: null, comps: { recYds: "lots" } } }], ["not a number", { ...good, [b.id]: { total: null, comps: { recYds: "NaN" } } }], ["infinite", { ...good, [b.id]: { total: null, comps: { recYds: "Infinity" } } }], ["raw number", { ...good, [b.id]: { total: null, comps: { recYds: 5 } } }], ["half a yard", { ...good, [b.id]: { total: null, comps: { recYds: "5.5" } } }], ["another stat", { ...good, [b.id]: { total: null, comps: { recYds: "5", rushYds: "1" } } }], ["a fantasy total", { ...good, [b.id]: { total: "5", comps: {} } }], ["an extra player", { ...good, zz: yards(1) }], ["an extra field", { ...good, [b.id]: { ...yards(5), bonus: 1 } }], ["a list", []], ["nothing", null], ["inherited", { ...good, [b.id]: undefined, constructor: yards(1) }]];
    for (const [what, lines] of bad) assert.equal(await f.propose(res(lines)), 400, what);
    for (const d of [res(good, { source: 5 }), res(good, { source: "x".repeat(121) }), res(good, { reason: "x".repeat(201) }), { kind: "other", lines: good }, { kind: "void", reason: 7 }]) assert.equal(await f.propose(d), 400);
    assert.equal(JSON.stringify(await f.bet()), was); assert.equal((await f.x.ok("ledger", { id: f.id })).entries.length, 0); assert.equal((await f.x.ok("sync")).inbox.filter((i: { kind: string }) => i.kind === "completed").length, 0);
    assert.equal(await f.done(res(good, { by: "auto", extra: { a: 1 } })), 200); const r = (await f.bet()).result as unknown as Record<string, unknown>; assert.deepEqual([r.by, r.extra], [f.x.id, undefined], "nobody can pass a result off as automatic");
  });
  test("a bad offer already waiting can't be confirmed, can be turned down, and stops blocking", async () => {
    const f = await start(); await f.s.db.prepare("UPDATE bets SET proposal = ?1").bind(JSON.stringify({ ...res({}), by: f.x.id, at: 1 })).run(); assert.equal(await f.confirm(), 409); for (const u of [f.x, f.y]) assert.equal((await seen(u, f.id)).status, "accepted"); assert.equal((await f.y.ask("act", { id: f.id, rev: 2, action: "reject" })).status, 200); assert.equal(await f.done(res({ [a.id]: yards(1), [b.id]: yards(0) })), 200); assert.equal((await seen(f.y, f.id)).result!.outcome, "A");
  });
  test("an unusable result from before is shown as still needing one, and both can fix it", async () => {
    const f = await start(); await f.s.db.prepare("UPDATE bets SET state = 'settled', result = ?1").bind(JSON.stringify({ ...res({}), by: f.x.id, at: 1 })).run(); for (const u of [f.x, f.y]) { const c = await seen(u, f.id); assert.deepEqual([c.status, c.result], ["accepted", null]); } assert.equal(await f.done(res({ [a.id]: yards(3), [b.id]: yards(9) })), 200); assert.equal((await seen(f.x, f.id)).result!.outcome, "B");
  });
  test("challenges that don't hold together can't be sent", async () => { const t = await setup(); const good = toTerms(terms([a], [b]), "Jordan", "Sam", "A"); for (const m of [{}, { ...good, sideB: good.sideA }, { ...good, sideA: [] }, { ...good, line: "lots" }, { ...good, statId: "vibes" }, { ...good, scoring: PRESETS.ppr }, { ...good, points: -1 }, { ...good, week: 40 }]) assert.equal((await t.x.ask("send", { to: t.y.id, side: "A", terms: m })).status, 400); assert.equal((await t.x.ok("sync")).bets.length, 0); });
  test("zeros, losses, ties, corrections, fantasy, custom scoring, typed totals and voids still work", async () => {
    let f = await start(); assert.equal(await f.done(res({ [a.id]: yards(0), [b.id]: yards(0) })), 200); assert.equal((await seen(f.x, f.id)).status, "push"); assert.equal(await f.done(res({ [a.id]: yards(-4), [b.id]: yards(-9) }, { reason: "Corrected" })), 200); assert.equal((await seen(f.x, f.id)).result!.outcome, "A"); assert.equal((await f.x.ok("ledger", { id: f.id })).entries.length, 2);
    const box = (n: string) => ({ total: null, comps: { recYds: n, recTD: "1", rec: "5", rushYds: "0", rushTD: "0", fumLost: "0" } }); const custom = { ...defaultCustom(), weights: { ...PRESETS.half.weights, recYds: 0.125 } };
    f = await start(terms([a], [b], "0.5", { statId: "fpCustom", scoring: custom })); assert.equal(await f.done(res({ [a.id]: box("83"), [b.id]: { total: "18.875", comps: {} } })), 200); assert.deepEqual([(await seen(f.y, f.id)).result!.totalA, (await seen(f.y, f.id)).result!.totalB], ["18.875", "18.875"]);
    f = await start(); assert.equal(await f.done({ kind: "void", reason: "Rain" }), 200); assert.equal((await seen(f.x, f.id)).voidReason, "Rain");
  });
});

describe("BB-AUDIT-04 the whole history arrives", () => {
  const fill = async (n: number, at: (i: number) => number) => { const t = await setup(); const body = JSON.stringify(toTerms(terms([a], [b]), "Jordan", "Sam", "A")); const q = []; for (let i = 0; i < n; i++) q.push(t.s.db.prepare("INSERT INTO bets (id, sender, receiver, side, state, terms, proposal, result, log, rev, created, updated) VALUES (?1, ?2, ?3, 'A', 'cancelled', ?4, NULL, NULL, '[]', 1, ?5, ?5)").bind(`h${String(i).padStart(5, "0")}`, t.x.id, t.y.id, body, at(i))); await t.s.db.batch(q); return t; };
  const walk = async (u: User, since = 0, each: (n: number) => Promise<void> = async () => {}) => { const got: Bet[] = []; let r = await u.ok("sync", { since, paged: true }); let pages = 1; got.push(...r.bets); while (r.next) { await each(pages); r = await u.ok("sync", { since, after: r.next }); assert.equal(r.me, undefined, "later pages are challenges only"); pages++; got.push(...r.bets); } return { got, pages }; };
  test("501 and 2,000 challenges, all changed in the same instant, with no gaps or repeats", async () => {
    for (const n of [501, 2000]) { const t = await fill(n, () => 1_700_000_000_000); const { got, pages } = await walk(t.x); assert.equal(got.length, n); assert.equal(new Set(got.map((v) => v.id)).size, n); assert.equal(pages, Math.ceil(n / 200)); }
  });
  test("changes, additions and deletions while someone is paging", async () => {
    const t = await fill(700, (i) => 1_700_000_000_000 + i); const { got } = await walk(t.x, 0, async (n) => { if (n !== 1) return; await t.s.db.prepare("UPDATE bets SET rev = 2, updated = ?1 WHERE id IN ('h00001', 'h00650')").bind(Date.now()).run(); await t.x.ok("send", { to: t.y.id, side: "A", terms: toTerms(terms([a], [b]), "Jordan", "Sam", "A") }); });
    const last = new Map(got.map((v) => [v.id, v])); assert.equal(last.size, 701); assert.equal(last.get("h00001")!.rev, 2, "one already seen comes round again"); assert.equal(last.get("h00650")!.rev, 2); assert.equal(got.filter((v) => v.id === "h00650").length, 1);
  });
  test("outsiders get nothing on any page, a bad place is refused, and older apps still get everything", async () => {
    const t = await fill(501, () => 5); const z = await t.s.user("Zed"); assert.equal((await z.ok("sync", { since: 0, after: { at: 0, id: "" } })).bets.length, 0); assert.equal((await t.s.call("sync", { since: 0, after: { at: 0, id: "" } })).status, 401); for (const after of [{ at: "x", id: "" }, { at: 1 }, 5]) assert.equal((await t.x.ask("sync", { since: 0, after })).status, 400);
    const old = await t.x.ok("sync", { since: 0 }); assert.equal(old.bets.length, 501); assert.equal(old.next, undefined); assert.equal((await walk(t.x, 6)).got.length, 0);
  });
});

describe("BB-AUDIT-05 one bad file can't hold up the rest", () => {
  const hash = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 24);
  const host = async (scored = false) => {
    const t = await setup(); const now = Date.now(); const kick = now + H; const files: Record<string, string> = {}; const broken = new Map<string, () => Response>(); const asked: string[] = []; let id = "";
    if (scored) { await t.s.feed(file(G, kick, now - 1000)); id = (await t.x.ok("send", { to: t.y.id, side: "A", terms: toTerms(terms([a], [b]), "Jordan", "Sam", "A"), auto: mapOf(a, b) })).id; await t.y.ok("act", { id, rev: 1, action: "accept" }); }
    const env = Object.assign(t.s.env as Record<string, unknown>, { ingestSecret: undefined, statsUrl: "https://f.test", fetch: async (u: string) => { const n = u.replace("https://f.test/", ""); asked.push(n); const x = broken.get(n); if (x) return x(); return files[n] === undefined ? new Response("", { status: 404 }) : new Response(files[n]); } });
    const publish = async (at: number, ...gs: FeedGame[]) => { const list: Record<string, string> = {}; for (const { asOf: _, ...g } of gs) { files[`games/${g.id}.json`] = JSON.stringify(g); list[g.id] = await hash(files[`games/${g.id}.json`]); } files["index.json"] = JSON.stringify({ v: 1, at: new Date(at).toISOString(), source: "nflverse", games: list }); };
    const run = async (from: number, n: number) => { for (let i = 0; i < n; i++) await t.s.tick(from + i * 5 * MIN); };
    const stored = async () => (await t.s.db.prepare("SELECT id FROM games ORDER BY id").all()).results.map((g: { id: string }) => g.id); const health = (at: number) => clock(at, async () => (await t.s.call("health")).body);
    return { ...t, now, kick, files, broken, asked, publish, run, stored, health, id, env };
  };
  const many = (n: number, kick: number) => Array.from({ length: n }, (_, i) => file(`2026_17_X${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}_YYY`, kick, 0));
  const down = () => new Response("", { status: 503 });
  test("every kind of failure stands alone, and healthy games load on the same run", async () => {
    const f = await host(); const g = many(8, f.kick); await f.publish(f.now, ...g); const bad = g.slice(0, 4).map((x) => `games/${x.id}.json`);
    f.broken.set(bad[0], down); f.broken.set(bad[1], () => { throw new Error("network"); }); f.broken.set(bad[2], () => new Response("{}")); f.broken.set(bad[3], () => new Response("x".repeat(70000)));
    await f.run(f.now, 1); assert.equal((await f.stored()).length, 0); await f.run(f.now + 5 * MIN, 1); assert.deepEqual(await f.stored(), g.slice(4).map((x) => x.id).sort(), "the next four go first, not the failures again");
    const h = await f.health(f.now + 6 * MIN); assert.equal(h.failing.length, 4); assert.deepEqual(h.failing.map((x: { why: string }) => x.why).sort(), ["answered 503", "doesn't match the list", "is too large", "network"]); assert.equal(h.ok, true, "a short wobble isn't an alarm");
    const before = f.asked.length; await f.run(f.now + 10 * MIN, 12); assert.ok(f.asked.length - before < 12 + 4 * 5, "failures back off"); f.broken.clear(); await f.run(f.now + 3 * H, 4); assert.equal((await f.stored()).length, 8, "and recover"); assert.deepEqual((await f.health(f.now + 4 * H)).failing, []);
  });
  test("a bad file beside a good one is stored on that same run; 40 bad ones never starve 40 good ones", async () => {
    const f = await host(); const g = many(80, f.kick); await f.publish(f.now, ...g); g.forEach((x, i) => { if (i % 2 === 0) f.broken.set(`games/${x.id}.json`, down); }); await f.run(f.now, 1); assert.equal((await f.stored()).length, 2); await f.run(f.now + 5 * MIN, 19); assert.equal((await f.stored()).length, 40);
    const extra = file("2026_18_NEW_YYY", f.kick, 0); await f.publish(f.now + 2 * H, ...g, extra); await f.run(f.now + 2 * H, 1); assert.ok((await f.stored()).includes(extra.id), "a new game goes ahead of 40 old failures"); assert.ok(JSON.stringify(await f.s.db.prepare("SELECT v FROM meta WHERE k = 'pull'").first()).length < 12000);
  });
  test("a stuck file raises an alarm, and so do a dead list and an old one; an older list is ignored", async () => {
    const f = await host(); const [g, h] = many(2, f.kick); await f.publish(f.now, g, h); f.broken.set(`games/${g.id}.json`, down); await f.run(f.now, 50); const x = await f.health(f.now + 4 * H); assert.equal(x.ok, false); assert.match(x.problems[0], new RegExp(`${g.id}`)); assert.equal(x.toLoad, 1); assert.ok(x.lastStored && x.listSeen && x.failing[0].tries > 3);
    const late = file(h.id, f.kick + 9 * D, 0); await f.publish(f.now - D, g, late); await f.run(f.now + 5 * H, 2); assert.equal((await f.s.db.prepare("SELECT kickoff FROM games WHERE id = ?1").bind(h.id).first()).kickoff, f.kick, "an older list is ignored");
    f.broken.set("index.json", down); await f.run(f.now + 6 * H, 20); assert.match((await f.health(f.now + 9 * H)).problems.join(), /list has been failing/); f.broken.clear(); await f.publish(f.now + 9 * H, g, h); await f.run(f.now + 9 * H, 2); assert.equal((await f.health(f.now + 9.5 * H)).ok, true); assert.match((await f.health(f.now + 45 * H)).problems.join(), /hours old/);
    assert.ok(!JSON.stringify(x).includes(f.x.id)); assert.deepEqual((await server({}, []).call("health")).body, { ok: true, scoring: false, problems: [] });
  });
  test("results settle around a failure, a failed look never makes one final, and partial stats never replace full ones", async () => {
    const f = await host(true); const bad = many(5, f.kick); for (const g of bad) f.broken.set(`games/${g.id}.json`, down); const played = (n: number) => file(G, f.kick, 0, { status: "final", complete: true }, [[a, { recYds: 100 }], [b, { recYds: n }]]);
    const t1 = f.kick + 4 * H; await f.publish(t1, ...bad, played(90)); await f.run(t1, 2); assert.equal((await seen(f.x, f.id)).result!.outcome, "A", "settled with five files down");
    const late = f.kick + 16 * D; await f.publish(late, played(95)); f.broken.set(`games/${G}.json`, down); await f.run(late, 3); assert.equal((await betOf(f.x, f.id)).track.state, "provisional", "changed numbers we couldn't read don't count as a check");
    await f.publish(late + H, file(G, f.kick, 0, { status: "final", complete: false })); f.broken.clear(); await f.run(late + H, 2); assert.equal((await seen(f.x, f.id)).result!.totalB, "90"); assert.equal((await betOf(f.x, f.id)).track.state, "provisional"); assert.deepEqual((await f.health(late + 1.2 * H)).held, [G]);
    await f.publish(late + 2 * H, played(95)); await f.run(late + 2 * H, 2); assert.equal((await seen(f.x, f.id)).result!.totalB, "95"); await f.publish(late + 3 * H, played(95)); await f.run(late + 3 * H, 2); assert.equal((await betOf(f.x, f.id)).track.state, "final");
  });
  test("the worst run stays inside 50 queries", async () => {
    const f = await host(true); const g = many(12, f.kick); f.broken.set(`games/${g[0].id}.json`, down); for (let i = 0; i < 6; i++) { const { id } = await f.x.ok("send", { to: f.y.id, side: "A", terms: toTerms(terms([a], [b]), "Jordan", "Sam", "A"), auto: mapOf(a, b) }); await f.y.ok("act", { id, rev: 1, action: "accept" }); }
    let n = 0; let most = 0; const db = f.s.db as unknown as Record<string, any>; const prepare = db.prepare.bind(db); const batch = db.batch.bind(db); const wrap = (q: any): any => new Proxy(q, { get: (t, k) => (k === "bind" ? (...x: unknown[]) => wrap(t.bind(...x)) : k === "raw!" ? t : ["run", "all", "first"].includes(String(k)) ? (...x: unknown[]) => { n++; return t[k](...x); } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) }); db.prepare = (q: string) => wrap(prepare(q)); db.batch = (qs: any[]) => { n += qs.length; return batch(qs.map((q) => q["raw!"] ?? q)); };
    const t1 = f.kick + 4 * H; await f.publish(t1, file(G, f.kick, 0, { status: "final", complete: true }, [[a, { recYds: 100 }], [b, { recYds: 90 }]]), file(G2, f.kick + D, 0), ...g); for (let i = 0; i < 12; i++) { n = 0; await f.s.tick(t1 + i * 5 * MIN); most = Math.max(most, n); }
    assert.ok(most <= 50, `${most} queries`); assert.equal((await prepare("SELECT COUNT(*) AS n FROM bets WHERE state = 'settled'").first()).n, 7);
    n = 0; await f.x.ok("sync", { since: 0, paged: true }); assert.ok(n <= 50, `sync used ${n}`); n = 0; await f.x.ok("send", { to: f.y.id, side: "A", terms: toTerms(terms([c2], [P(4, "DDD", G2)]), "Jordan", "Sam", "A"), auto: mapOf(c2, P(4, "DDD", G2)) }); assert.ok(n <= 50, `send used ${n}`); console.log(`      most queries in one run: ${most}`);
  });
});
