// Wider checks for FOLLOWUP-01 to 04. The auditor's own four are in followup-audit.test.ts, unchanged. All data is made up.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
// @ts-expect-error plain JavaScript, shared with the Worker
import { gates } from "../hosting/kickoff.js";
import { createChallenge } from "../src/domain/challenge.ts";
import { addRosters, applyMarks, buildFeed, readMarks } from "../src/domain/feed.ts";
import type { FeedGame } from "../src/domain/grade.ts";
import { closed, closesAt, fromBet, toTerms, needsMe, whyClosed } from "../src/domain/remote.ts";
import { FEATURES } from "../hosting/api.js";
import { server } from "./server.ts";

const MIN = 60e3; const H = 3600e3;
const G1 = "2026_17_AAA_BBB"; const G2 = "2026_17_CCC_DDD";
type P = { id: string; name: string; position: "WR"; team: string; projected: null };
const P1: P = { id: "p1", name: "Player A", position: "WR", team: "AAA", projected: null };
const P2: P = { id: "p2", name: "Player B", position: "WR", team: "CCC", projected: null };
const ID = { a: "00-0000001", b: "00-0000002" };
const map = (g1: string, g2: string, a = ID.a, b = ID.b) => ({ v: 1, players: { p1: { nfl: a, game: g1 }, p2: { nfl: b, game: g2 } } });
type Who = NonNullable<FeedGame["who"]>;
const W1: Who = { [ID.a]: ["playera", "WR", "AAA"] }; const W2: Who = { [ID.b]: ["playerb", "WR", "CCC"] };
const game = (id: string, kick: number, at: number, status: FeedGame["status"] = "scheduled", who?: Who, more: Partial<FeedGame> = {}): FeedGame => ({ id, season: 2026, week: Number(id.slice(5, 7)), type: "REG", away: id.slice(8, 11), home: id.slice(12), kickoff: new Date(kick).toISOString(), asOf: new Date(at).toISOString(), status, complete: false, players: {}, ...(who ? { who } : {}), ...more });
const clock = async <T>(n: number, f: () => Promise<T>): Promise<T> => { const real = Date.now; try { Date.now = () => n; return await f(); } finally { Date.now = real; } };
async function setup(flags: string[] = FEATURES) {
  const n = Date.now(); const s = server({}, flags); const a = await s.user("Jordan"); const b = await s.user("Sam", (await a.ok("sync")).me.invite);
  // Files arrive whether or not scoring is on, so flags can be tested against the same schedule.
  const feed = (at: number, ...gs: FeedGame[]) => clock(at, async () => { const f = s.env.flags; s.env.flags = new Set(FEATURES); assert.equal((await s.feed(...gs)).status, 200); s.env.flags = f; });
  const send = (o: { p1?: P; p2?: P; auto?: object; stat?: "recYds" | "longRec"; week?: number; at?: number } = {}) => clock(o.at ?? n, () => a.ask("send", { to: b.id, side: "A", terms: toTerms(createChallenge({ season: 2026, week: o.week ?? 17, statId: o.stat ?? "recYds", scoring: null, sideA: [o.p1 ?? P1], sideB: [o.p2 ?? P2], nameA: "Jordan", nameB: "Sam", line: "0", points: 10, snapshot: null, demo: false }), "Jordan", "Sam", "A"), ...(o.auto ? { auto: o.auto } : {}) }));
  const accept = (id: string, at: number, rev = 1) => clock(at, () => b.ask("act", { id, rev, action: "accept" }));
  const counter = (id: string, at: number, line = "5.5") => clock(at, () => b.ask("counter", { id, rev: 1, line, points: 10, mid: `m${at}${line}` }));
  const raw = (id: string, at: number, since?: number) => clock(at, async () => (await b.ok("sync", since === undefined ? {} : { since })).bets.find((x: { id: string }) => x.id === id));
  const view = (id: string, at: number) => clock(at, async () => { const c = fromBet((await b.ok("sync")).bets.find((x: { id: string }) => x.id === id), b.id)!; return { c, closed: closed(c), closes: closesAt(c), move: needsMe(c), line: whyClosed(c), gate: c.remote!.gate }; });
  return { n, s, a, b, feed, send, accept, counter, raw, view };
}

describe("FOLLOWUP-01 the app can't say who a player is or which game he's in", () => {
  const live = async (w1: Who | undefined = W1, w2: Who | undefined = W2) => { const t = await setup(); await t.feed(t.n, game(G1, t.n - H, t.n, "live", w1), game(G2, t.n + H, t.n, "scheduled", w2)); return t; };
  test("no team, wrong team, stale team or a false game: a player whose game is on is refused, automatic or not", async () => {
    const t = await live();
    for (const team of ["", "CCC", "ZZZ", "FA"]) for (const auto of [undefined, map(G2, G2), map("2026_17_NOP_ENO", G2), map("2026_18_CCC_DDD", G2)]) for (const stat of ["recYds", "longRec"] as const) assert.equal((await t.send({ p1: { ...P1, team }, auto, stat })).status, 409, JSON.stringify({ team, auto, stat }));
    assert.match((await t.send({ p1: { ...P1, team: "CCC" }, auto: map(G2, G2) })).body.error, /Player A's game has already started/);
  });
  test("a player on no roster closes with the week's first game, whatever he's mapped to", async () => {
    const t = await live(); const x = { ...P1, name: "Nobody Known", team: "CCC" };
    for (const auto of [undefined, map(G2, G2)]) { const r = await t.send({ p1: x, auto }); assert.equal(r.status, 409); assert.match(r.body.error, /Week 17 has started and Nobody Known couldn't be matched/); }
    const u = await setup(); await u.feed(u.n, game(G1, u.n + H, u.n, "scheduled", W1), game(G2, u.n + 3 * H, u.n, "scheduled", W2));
    const r = await u.send({ p1: x, auto: map(G2, G2) }); assert.equal(r.status, 200); assert.equal(r.body.auto, false); assert.equal((await u.raw(r.body.id, u.n)).closes, u.n + H); assert.equal((await u.accept(r.body.id, u.n + 2 * H)).status, 409);
  });
  test("players the server knows, in games still to come, are fine once the week has begun", async () => {
    const t = await live(W1, { ...W2, "00-0000003": ["playerc", "WR", "DDD"] });
    const r = await t.send({ p1: { ...P1, name: "Player C", team: "" }, auto: map(G2, G2, "00-0000003") }); assert.equal(r.status, 200); assert.equal(r.body.auto, true); assert.equal((await t.accept(r.body.id, t.n + 30 * MIN)).status, 200);
  });
  test("two players with one name: the team tells them apart, and without it both games count", async () => {
    const twins: [Who, Who] = [W1, { ...W2, "00-0000009": ["playera", "WR", "DDD"] }]; const t = await live(...twins);
    assert.equal((await t.send({ p1: { ...P1, team: "DDD" }, auto: map(G2, G2, "00-0000009") })).status, 200);
    for (const team of ["", "ZZZ"]) assert.equal((await t.send({ p1: { ...P1, team }, auto: map(G2, G2, "00-0000009") })).status, 409, team);
    const wrong = await t.send({ p1: { ...P1, team: "DDD" }, auto: map(G2, G2, ID.a) }); assert.equal(wrong.body.auto, false, "someone else's id never settles it"); assert.match(wrong.body.why, /couldn't be matched/);
  });
  test("a week without rosters falls back to his latest stats before the written team", async () => {
    const t = await setup(); const old = game("2026_16_AAA_BBB", t.n - 170 * H, t.n, "final", undefined, { complete: true, players: { [ID.a]: { n: "Player A", p: "WR", t: "AAA", s: { recYds: 1 } } } });
    await t.feed(t.n, old, game(G1, t.n - H, t.n, "live"), game(G2, t.n + H, t.n));
    for (const team of ["CCC", ""]) assert.equal((await t.send({ p1: { ...P1, team }, auto: map(G2, G2) })).status, 409, team);
  });
  test("a made-up roster entry in a game file is refused", async () => { const t = await setup(); for (const who of [{ x: ["a", "WR", "AAA"] }, { [ID.a]: ["a"] }, { [ID.a]: [1, 2, 3] }, "x"]) assert.equal((await t.s.feed(game(G1, t.n + H, t.n, "scheduled", who as unknown as Who))).status, 400); });
});

describe("FOLLOWUP-02 what was checked at send is checked again", () => {
  for (const [label, flags] of [["everything on", FEATURES], ["scoring off", FEATURES.filter((f) => f !== "scoring")], ["everything off", []]] as const) test(`counter and accept keep the earlier game, ${label}`, async () => {
    const t = await setup([...flags]); await t.feed(t.n, game(G1, t.n + H, t.n), game(G2, t.n + 3 * H, t.n));
    const r = await t.send({ p1: { ...P1, team: "CCC" }, auto: map(G1, G2), stat: "longRec" }); assert.equal(r.status, 200); assert.equal((await t.raw(r.body.id, t.n)).closes, t.n + H);
    if (flags.length) assert.equal((await t.counter(r.body.id, t.n + 2 * H)).status, 409); assert.equal((await t.accept(r.body.id, t.n + 2 * H)).status, 409); assert.equal((await t.view(r.body.id, t.n + 2 * H)).closed, true);
  });
  test("a game that really moves moves the deadline, both ways, and a countered offer follows", async () => {
    const t = await setup(); await t.feed(t.n, game(G1, t.n + H, t.n), game(G2, t.n + 9 * H, t.n)); const r = await t.send({ p1: { ...P1, team: "CCC" }, auto: map(G1, G2), stat: "longRec" });
    await t.feed(t.n + 10 * MIN, game(G1, t.n + 5 * H, t.n + 10 * MIN)); assert.equal((await t.raw(r.body.id, t.n + H)).closes, t.n + 5 * H); assert.equal((await t.counter(r.body.id, t.n + 2 * H)).status, 200);
    await t.feed(t.n + 2.1 * H, game(G1, t.n + 2.5 * H, t.n + 2.1 * H)); const late = await clock(t.n + 3 * H, () => t.a.ask("act", { id: r.body.id, rev: 2, action: "accept" })); assert.equal(late.status, 409);
  });
  test("an open sync hears about a move without the offer itself changing", async () => {
    const t = await setup(); await t.feed(t.n, game(G1, t.n + H, t.n), game(G2, t.n + 3 * H, t.n)); const r = await t.send({ stat: "longRec" }); assert.equal(await t.raw(r.body.id, t.n + 5 * MIN, t.n + 5 * MIN), undefined);
    await t.feed(t.n + 10 * MIN, game(G1, t.n + H, t.n + 10 * MIN, "cancelled")); const x = await t.raw(r.body.id, t.n + 11 * MIN, t.n + 5 * MIN); assert.equal(x.gate.open, false); assert.match(x.gate.why, /cancelled/);
  });
});

describe("FOLLOWUP-03 one policy, and every screen says what the server says", () => {
  // G1 takes the status, G2 is still to come, and the challenge has a player in each.
  const cases: [string, FeedGame["status"], number, boolean, RegExp][] = [["postponed before it was due", "postponed", 1, true, /postponed/], ["postponed after it was due", "postponed", -1, true, /postponed/], ["suspended", "suspended", -1, false, /started and was suspended/], ["cancelled", "cancelled", 1, false, /cancelled/], ["cancelled after it was due", "cancelled", -1, false, /cancelled/], ["off the schedule", "unlisted", 1, false, /isn't on the NFL schedule/], ["live", "live", -1, false, /already started/], ["final", "final", -3, false, /already started/]];
  for (const [label, status, k, ok, why] of cases) for (const auto of [true, false]) for (const other of [true, false]) test(`${label}, ${auto ? "automatic" : "by hand"}, ${other ? "with a later game" : "alone"}: send, counter, accept and both apps agree`, async () => {
    const t = await setup(); const kick = t.n + 2 * H; const w1 = other ? W1 : { ...W1, [ID.b]: ["playerb", "WR", "BBB"] } as Who; const at = kick - k * H;
    const o = { p2: other ? P2 : { ...P2, team: "BBB" }, auto: map(G1, other ? G2 : G1), stat: auto ? "recYds" as const : "longRec" as const };
    await t.feed(t.n, game(G1, kick, t.n, "scheduled", w1), game(G2, t.n + 99 * H, t.n, "scheduled", W2));
    const ids: string[] = []; for (let i = 0; i < 2; i++) { const r = await t.send(o); assert.equal(r.status, 200); assert.equal(r.body.auto, auto); ids.push(r.body.id as string); }
    await t.feed(at, game(G1, kick, at, status, w1)); const when = at + 5 * MIN;
    const v = await t.view(ids[0], when); assert.equal(v.closed, !ok); assert.equal(v.move, ok); assert.equal(v.gate!.open, ok); assert.match(ok ? v.gate!.note : v.gate!.why, why); if (!ok) assert.match(v.line, why);
    // The app that's live today: only `closes` and the kickoff inside `track`.
    const x = await t.raw(ids[0], when); const old = x.closes ?? x.track?.lock ?? null; assert.equal(old !== null && old <= when, !ok, "older apps agree");
    const want = ok ? 200 : 409; const sent = await t.send({ ...o, at: when }); assert.equal(sent.status, want); if (ok) assert.equal(sent.body.auto, false, "a new one on a postponed game is settled by hand"); else assert.match(sent.body.error, why);
    const c = await t.counter(ids[0], when); assert.equal(c.status, want); const a = await t.accept(ids[1], when); assert.equal(a.status, want); if (!ok) { assert.equal(a.body.error, v.gate!.why, "the screen and the refusal use the same words"); assert.equal(c.body.error, a.body.error); assert.equal((await clock(when, () => t.b.ask("act", { id: ids[1], rev: 1, action: "decline" }))).status, 200, "it can still be declined"); }
  });
  test("a postponed game's new time becomes the deadline, and passing it closes the offer even if it's still marked postponed", async () => {
    const t = await setup(); await t.feed(t.n, game(G1, t.n + H, t.n)); const o = { p2: { ...P2, team: "BBB" }, auto: map(G1, G1) }; const r = await t.send(o);
    await t.feed(t.n + 2 * H, game(G1, t.n + H, t.n + 2 * H, "postponed")); assert.equal((await t.view(r.body.id, t.n + 3 * H)).closes, null);
    await t.feed(t.n + 3 * H, game(G1, t.n + 20 * H, t.n + 3 * H, "postponed")); const v = await t.view(r.body.id, t.n + 4 * H); assert.equal(v.closes, t.n + 20 * H); assert.equal(v.closed, false); assert.equal((await t.accept(r.body.id, t.n + 21 * H)).status, 409);
    await t.feed(t.n + 4 * H, game(G1, t.n + 30 * H, t.n + 4 * H)); assert.equal((await t.view(r.body.id, t.n + 21 * H)).closes, t.n + 30 * H); assert.equal((await t.accept(r.body.id, t.n + 21 * H)).status, 200);
  });
  test("once play has started, being called postponed or given a resume time doesn't open it again", async () => {
    for (const first of ["live", "suspended"] as const) { const t = await setup(); const o = { p2: { ...P2, team: "BBB" }, auto: map(G1, G1) }; await t.feed(t.n, game(G1, t.n + H, t.n)); const r = await t.send(o); await t.feed(t.n + 2 * H, game(G1, t.n + H, t.n + 2 * H, first));
      for (const [i, s] of (["postponed", "scheduled"] as const).entries()) { const at = t.n + (3 + i) * H; await t.feed(at, game(G1, t.n + 90 * H, at, s)); assert.equal((await t.accept(r.body.id, at)).status, 409, `${first}, then ${s}`); assert.equal((await t.send({ ...o, at })).status, 409); } }
  });
  test("accepted before the trouble: review, then it settles itself from full final stats, and final stays final", async () => {
    for (const status of ["postponed", "suspended", "cancelled", "unlisted"] as const) {
      const t = await setup(); const kick = t.n + H; const who = { ...W1, [ID.b]: ["playerb", "WR", "BBB"] } as Who; await t.feed(t.n, game(G1, kick, t.n, "scheduled", who)); const r = await t.send({ p2: { ...P2, team: "BBB" }, auto: map(G1, G1) }); assert.equal((await t.accept(r.body.id, t.n)).status, 200);
      await t.feed(kick + H, game(G1, kick, kick + H, status, who)); let x = await t.raw(r.body.id, kick + H); assert.equal(x.state, "accepted"); assert.equal(x.track.state, "review"); assert.equal(x.result, null, "nobody gets a zero"); assert.equal(x.gate, undefined);
      const line = (n: string, y: number, tm: string) => ({ n, p: "WR", t: tm, s: { recYds: y } }); const done = (at: number, y: number) => game(G1, kick + 24 * H, at, "final", who, { complete: true, players: { [ID.a]: line("Player A", y, "AAA"), [ID.b]: line("Player B", 40, "BBB") } });
      await t.feed(kick + 30 * H, done(kick + 30 * H, 90)); x = await t.raw(r.body.id, kick + 30 * H); assert.equal(x.state, "settled"); assert.equal(x.track.a, "90");
      const end = kick + 400 * H; await t.feed(end, done(end, 90)); assert.equal((await t.raw(r.body.id, end)).track.state, "final"); await t.feed(end + H, done(end + H, 10)); x = await t.raw(r.body.id, end + H); assert.equal(x.result.lines.p1.comps.recYds, "90", `${status}: final is protected`); assert.equal(x.track.state, "review");
    }
  });
});

describe("FOLLOWUP-04 weeks with no schedule", () => {
  const later = "2026_18_AAA_BBB"; const wk17 = Date.UTC(2026, 11, 30, 17); const wk16 = Date.UTC(2026, 11, 23, 17);
  test("a later week proves this one is over only if play there began", async () => {
    for (const [status, kick, why] of [["live", -1, /already over/], ["final", -4, /already over/], ["suspended", -1, /already over/], ["scheduled", -1, /already over/], ["postponed", -1, null], ["cancelled", -1, null], ["scheduled", 1, null]] as const) { const t = await setup(); await t.feed(wk16, game(later, wk16 + kick * H, wk16, status)); const r = await t.send({ at: wk16 }); if (why) { assert.equal(r.status, 409, status); assert.match(r.body.error, why); } else { assert.equal(r.status, 200, `${status} ${kick}: ${r.body.error}`); const v = await t.view(r.body.id, wk16); assert.equal(v.closes, status === "scheduled" ? wk16 + H : null); if (v.closes) assert.equal((await t.accept(r.body.id, wk16 + 2 * H)).status, 409); } }
  });
  test("this week missing while others are loaded is refused; a coming week stays open by hand; no schedules at all is left alone", async () => {
    const t = await setup(); await t.feed(wk17, game(later, wk17 + 99 * H, wk17)); const r = await t.send({ at: wk17 }); assert.equal(r.status, 409); assert.match(r.body.error, /schedule isn't loaded/); const past = await t.send({ at: wk17, week: 15 }); assert.equal(past.status, 409);
    const u = await setup(); await u.feed(wk16, game("2026_16_AAA_BBB", wk16 + 99 * H, wk16)); const o = await u.send({ at: wk16 }); assert.equal(o.status, 200); assert.equal(o.body.auto, false); assert.equal((await u.accept(o.body.id, wk17)).status, 409, "and it isn't left open once its week arrives");
    const v = await setup([]); assert.equal((await v.send({ at: wk17 })).status, 200);
  });
});

describe("statuses the stats source doesn't have", () => {
  const T = ["AAA", "BBB", "CCC", "DDD", ...Array.from({ length: 28 }, (_, i) => `T${String.fromCharCode(65 + (i % 26))}${i > 25 ? "Z" : "Y"}`)];
  const head = "game_id,season,game_type,week,gameday,gametime,away_team,away_score,home_team,home_score"; const row = (id: string, day: string, sc = ["", ""]) => `${id},2026,REG,${Number(id.slice(5, 7))},${day},13:00,${id.slice(8, 11)},${sc[0]},${id.slice(12)},${sc[1]}`;
  const people = ["gsis_id,full_name,position,team,status,week", "00-0000001,Player A Jr.,WR,AAA,ACT,17", "00-0000001,Player A Jr.,WR,DDD,ACT,3", "00-0000005,Gone Guy,WR,AAA,CUT,9", "00-0000006,Big Guy,T,AAA,ACT,17", ...T.map((t, i) => `00-00001${String(i).padStart(2, "0")},Man ${t},RB,${t},ACT,17`)].join("\n");
  const base = (sc = ["", ""]) => buildFeed({ games: [head, row("2026_16_AAA_BBB", "2026-12-27", ["3", "7"]), row(G1, "2027-01-03", sc), row(G2, "2027-01-03")].join("\n"), stats: null }, 2026, [16, 17], "2026-12-30T17:00:00.000Z");
  test("rosters: latest team, name key, skill positions, nobody who's been cut, this week on, and never a partial file", () => {
    const g = base(); addRosters(g, people, 17); assert.equal(g[0].who, undefined); assert.deepEqual(g[1].who!["00-0000001"], ["playera", "WR", "AAA"]); assert.deepEqual(Object.keys(g[1].who!).length, 3); assert.equal(g[2].who!["00-0000001"], undefined); assert.throws(() => addRosters(base(), people.split("\n").slice(0, 20).join("\n"), 17), /only covers/);
  });
  test("the owner's mark wins over a blank and over a score, says when to remove it, and can bring back a dropped game", () => {
    const g = base(["10", "3"]); assert.equal(g[1].status, "final"); const w = applyMarks(g, readMarks(JSON.stringify({ v: 1, games: { [G1]: { status: "suspended", source: "nfl.com" }, "2026_17_EEE_FFF": { status: "cancelled", source: "nfl.com", kickoff: "2027-01-04T18:00:00Z" }, "2025_17_AAA_BBB": { status: "cancelled", source: "x" } } })), 2026, g[0].asOf);
    assert.equal(g[1].status, "suspended"); assert.equal(g[1].score, undefined); assert.deepEqual(g[1].players, {}); assert.equal(g[3].status, "cancelled"); assert.equal(g[3].week, 17); assert.equal(w.length, 2); assert.match(w[0], /final score/);
  });
  test("a mistake in the list stops the run", () => {
    for (const x of ["nope", "{}", '{"v":1,"games":[]}', ...[["x", { status: "suspended", source: "a" }], [G1, { status: "final", source: "a" }], [G1, { status: "suspended" }], [G1, { status: "postponed", source: "a", kickoff: "Sunday" }]].map(([k, m]) => JSON.stringify({ v: 1, games: { [k as string]: m } }))]) assert.throws(() => readMarks(x), /Nothing was changed/, x);
    assert.throws(() => applyMarks(base(), { "2026_17_EEE_FFF": { status: "cancelled", source: "a" } }, 2026, ""), /needs its kickoff/); assert.deepEqual(readMarks(readFileSync(new URL("../hosting/game-status.json", import.meta.url), "utf8")), {}, "the list ships empty");
  });
  const job = (status?: string, rosters: string | null = people) => { const dir = mkdtempSync(`${tmpdir()}/bb-`); writeFileSync(`${dir}/games.csv.gz`, gzipSync([head, row(G1, "2099-01-03"), row(G2, "2099-01-03")].join("\n"))); if (rosters) writeFileSync(`${dir}/rosters-2026.csv.gz`, gzipSync(rosters)); if (status) writeFileSync(`${dir}/status.json`, status); const r = spawnSync(process.execPath, ["--experimental-strip-types", new URL("../scripts/ingest.ts", import.meta.url).pathname], { env: { ...process.env, NFL_DIR: dir, STATS_OUT: `${dir}/out`, SEASON: "2026", ...(status ? { STATUS_FILE: `${dir}/status.json` } : {}) }, encoding: "utf8" }); return { ...r, read: (f: string) => JSON.parse(readFileSync(`${dir}/out/${f}`, "utf8")) }; };
  test("the timer's own script publishes marks and rosters, and publishes nothing without a roster file or with a bad list", () => {
    // Nothing has kicked off in this made-up season, so week 17 isn't sent. The dropped week-1 game is, because it was marked.
    const r = job(JSON.stringify({ v: 1, games: { "2026_01_AAA_CCC": { status: "postponed", kickoff: "2099-01-01T18:00:00Z", source: "nfl.com" } } })); assert.equal(r.status, 0, r.stderr); assert.equal(r.read("games/2026_01_AAA_CCC.json").status, "postponed"); assert.equal(job(undefined, null).status, 1); assert.equal(job("{").status, 1);
  });

  const hash = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 24);
  test("end to end through the published files: a mark reaches an open offer, a vanished game is refused, and coming back reopens it", async () => {
    const t = await setup(); const files: Record<string, string> = {}; Object.assign(t.s.env, { ingestSecret: undefined, statsUrl: "https://f.test", fetch: async (u: string) => new Response(files[u.slice(15)] ?? "", { status: files[u.slice(15)] ? 200 : 404 }) });
    const go = async (at: number, ...gs: FeedGame[]) => { const list: Record<string, string> = {}; for (const { asOf: _, ...g } of gs) { files[`games/${g.id}.json`] = JSON.stringify(g); list[g.id] = await hash(files[`games/${g.id}.json`]); } files["index.json"] = JSON.stringify({ v: 1, at: new Date(at).toISOString(), games: list }); await t.s.tick(at); };
    const g1 = game(G1, t.n + 50 * H, 0, "scheduled", W1); const g2 = game(G2, t.n + 60 * H, 0, "scheduled", W2); await go(t.n, g1, g2); const r = await t.send({ auto: map(G1, G2) }); assert.equal(r.body.auto, true);
    await go(t.n + H, { ...g1, status: "postponed" }, g2); assert.match((await t.view(r.body.id, t.n + H)).gate!.note, /AAA at BBB was postponed/);
    await go(t.n + 2 * H, g2); let v = await t.view(r.body.id, t.n + 2 * H); assert.equal(v.closed, true); assert.match(v.gate!.why, /isn't on the NFL schedule/); const h = await clock(t.n + 2 * H, async () => (await t.s.call("health")).body); assert.equal(h.ok, false); assert.match(h.problems.join(), /Gone from the schedule: 2026_17_AAA_BBB/);
    await go(t.n + 3 * H, g1, g2); v = await t.view(r.body.id, t.n + 3 * H); assert.equal(v.closed, false); assert.equal((await t.accept(r.body.id, t.n + 3 * H)).status, 200); assert.equal((await clock(t.n + 3 * H, async () => (await t.s.call("health")).body)).ok, true);
    await go(t.n + 80 * H, g1, g2); assert.match((await clock(t.n + 80 * H, async () => (await t.s.call("health")).body)).problems.join(), /No score a day after kickoff: 2026_17_AAA_BBB/);
    // A list that has moved on to later weeks says nothing about older ones.
    await go(t.n + 81 * H, game("2026_18_AAA_CCC", t.n + 200 * H, 0)); assert.equal((await t.s.db.prepare("SELECT status FROM games WHERE id = ?1").bind(G1).first()).status, "scheduled");
  });
});

test("the 004 upgrade keeps every game, marks what has begun, runs under the old Worker's writes, and comes off cleanly", () => {
  const db = new DatabaseSync(":memory:"); const run = (f: string) => db.exec(readFileSync(new URL(`../hosting/${f}`, import.meta.url), "utf8")); for (const f of ["schema.sql", "migrations/001_roadmap.sql", "migrations/002_game_day.sql", "migrations/003_integrity.sql"]) run(f);
  const add = (id: string, s: string) => db.prepare("INSERT INTO games (id, season, week, kickoff, status, as_of, hash, rev, source, body) VALUES (?, 2026, 17, 1, ?, 1, 'h', 1, 's', '{}')").run(id, s); for (const s of ["scheduled", "live", "final", "suspended", "postponed", "cancelled"]) add(s, s);
  run("migrations/004_status.sql"); assert.deepEqual(db.prepare("SELECT id FROM games WHERE began = 1 ORDER BY id").all().map((x) => x.id), ["final", "live", "suspended"]); add("old", "scheduled"); run("migrations/004_status_down.sql"); assert.equal((db.prepare("SELECT COUNT(*) AS n FROM games").get() as { n: number }).n, 7);
});
test("two hundred open offers cost one sync the same handful of lookups as one", async () => {
  const t = await setup(); await t.feed(t.n, game(G1, t.n + H, t.n, "scheduled", W1), game(G2, t.n + 3 * H, t.n, "scheduled", W2)); let n = 0; const real = t.s.db.prepare; const db = { ...t.s.db, prepare: (q: string) => { n++; return real(q); } };
  const c = { season: 2026, week: 17, demo: false, sideA: [P1], sideB: [P2] }; const out = await gates(db, Array.from({ length: 200 }, () => ({ c, kept: [G1] })), t.n); assert.equal(out.length, 200); assert.ok(out.every((g: { closes: number }) => g.closes === t.n + H)); assert.ok(n <= 4, String(n));
});
