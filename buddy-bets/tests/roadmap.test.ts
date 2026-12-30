import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createChallenge, type NewChallenge } from "../src/domain/challenge.ts";
import { type Auto, type FeedGame, finalTime, standingText, track } from "../src/domain/grade.ts";
import { type Entry, leagueTable, rotate } from "../src/domain/league.ts";
import { type Bet, fromBet, toTerms } from "../src/domain/remote.ts";
import { defaultCustom } from "../src/domain/scoring.ts";
import type { Position } from "../src/domain/stats.ts";
import type { FinalLine } from "../src/domain/types.ts";
import { server, type User } from "./server.ts";

const H = 3600e3;
const D = 24 * H;
type P = { id: string; name: string; position: Position; nfl: string; team: string; game: string };
const P = (n: number, team: string, game: string, position: Position = "WR"): P => ({ id: `player-${n}-${position.toLowerCase()}`, name: `Player ${"ABCDEFGHIJ"[n]}`, position, nfl: `00-000000${n}`, team, game });
const G1 = "2026_17_AAA_BBB";
const G2 = "2026_17_CCC_DDD";
const a1 = P(1, "AAA", G1); const a2 = P(2, "AAA", G1); const b1 = P(3, "BBB", G1); const far = P(4, "CCC", G2);
const teams = (id: string) => ({ away: id.slice(8, 11), home: id.slice(12) });
const game = (id: string, kickoff: number, more: Partial<FeedGame> = {}, rows: [P, Record<string, number>][] = []): FeedGame => ({ id, season: 2026, type: "REG", week: Number(id.slice(5, 7)), kickoff: new Date(kickoff).toISOString(), ...teams(id), status: "scheduled", complete: false, asOf: new Date().toISOString(), players: Object.fromEntries(rows.map(([p, s]) => [p.nfl, { n: p.name, p: p.position, t: p.team, s }])), ...more });
const terms = (sideA: P[], sideB: P[], line: string, more: Partial<NewChallenge> = {}) => { const s = (ps: P[]) => ps.map((p) => ({ id: p.id, name: p.name, position: p.position, team: p.team, projected: 50 })); return createChallenge({ season: 2026, week: 17, statId: "recYds", scoring: null, sideA: s(sideA), sideB: s(sideB), nameA: "A", nameB: "B", line, points: 10, snapshot: null, demo: false, ...more }); };
const auto = (...ps: P[]): Auto => ({ v: 1, players: Object.fromEntries(ps.map((p) => [p.id, { nfl: p.nfl, game: p.game }])) });
const team = (...ps: [P, string][]) => ({ name: "Team", season: 2026, week: 17, scoring: "ppr", players: ps.map(([p, slot]) => ({ id: p.id, nfl: p.nfl, name: p.name, position: p.position, team: p.team, slot })) });
type News = { shared: { key: string; owner: string; stamp: string; same?: boolean; players?: { name: string; slot: string }[] }[]; shares: object[]; wants: { id: string; mine: boolean }[]; bets: Bet[]; now: number; inbox: { id: string; kind: string; title: string; bet: string }[]; unread: number };
const news = async (u: User, b: object = {}) => (await u.ok("sync", { since: 0, ...b })) as unknown as News;
const pairUp = async (s = server()) => { const a = await s.user("Jordan"); const b = await s.user("Sam", (await a.ok("sync")).me.invite); return { s, a, b }; };

describe("sharing a team", () => {
  test("linking shares nothing; each direction is its own grant; outsiders see nothing", async () => {
    const { s, a, b } = await pairUp();
    const c = await s.user("Casey", (await b.ok("sync")).me.invite);
    assert.deepEqual((await news(b)).shared, []);
    await a.ok("share_set", { to: b.id, roster: "r1", scope: "starters", team: team([a1, "WR"], [a2, "BN"]) });
    const got = (await news(b)).shared;
    assert.equal(got.length, 1); assert.deepEqual(got[0].players!.map((p) => p.name), ["Player B"]);
    assert.ok(!JSON.stringify(await news(b)).includes("Player C"), "the bench name never leaves the server");
    assert.deepEqual((await news(a)).shared, []); assert.deepEqual((await news(c)).shared, []);
    assert.equal((await a.ask("share_set", { to: c.id, roster: "r1", scope: "starters", team: team([a1, "WR"]) })).status, 403);
    assert.equal((await b.ask("team_publish", { roster: "r1", team: team([a1, "WR"]) })).status, 403, "a viewer can't publish or reshare it");
    assert.equal((await b.ask("team_mine", { roster: "r1" })).status, 404);
    assert.equal((await b.ask("share_set", { to: c.id, roster: got[0].key, scope: "starters", team: team([a1, "WR"]) })).status, 403);
    assert.equal((await a.ask("share_set", { to: b.id, roster: "demo-red-zone", scope: "starters", team: team([a1, "WR"]) })).status, 403);
  });
  test("bench scope changes, edits, unchanged teams, and conflicts between devices", async () => {
    const { s, a, b } = await pairUp();
    await a.ok("share_set", { to: b.id, roster: "r1", scope: "bench", team: team([a1, "WR"], [a2, "BN"]) });
    let got = (await news(b)).shared[0]; assert.equal(got.players!.length, 2);
    assert.equal((await news(b, { have: { [got.key]: got.stamp } })).shared[0].same, true);
    assert.deepEqual(await a.ok("team_publish", { roster: "r1", base: 1, team: team([a1, "WR"], [a2, "BN"]) }), { rev: 1, changed: false });
    assert.deepEqual(await a.ok("team_publish", { roster: "r1", base: 1, team: team([a2, "WR"], [a1, "BN"]) }), { rev: 2, changed: true });
    assert.deepEqual(await a.ok("team_publish", { roster: "r1", base: 1, team: team([a1, "WR"]) }), { conflict: true, rev: 2 });
    assert.equal((await a.ok("team_mine", { roster: "r1" })).team.players[0].name, "Player C");
    await a.ok("share_set", { to: b.id, roster: "r1", scope: "starters", team: team([a2, "WR"], [a1, "BN"]) });
    got = (await news(b)).shared[0]; assert.deepEqual(got.players!.map((p) => p.name), ["Player C"]);
    assert.ok(!(await s.db.prepare("SELECT body FROM teams").first()).body.includes("Player B"), "the stored copy loses the bench too");
  });
  test("stopping, unlinking and deleting an account end access at once, and old work can't bring it back", async () => {
    const { s, a, b } = await pairUp();
    const share = () => a.ok("share_set", { to: b.id, roster: "r1", scope: "starters", team: team([a1, "WR"]) });
    await share(); await a.ok("share_stop", { roster: "r1", to: b.id });
    assert.deepEqual((await news(b)).shared, []);
    assert.equal((await a.ask("team_publish", { roster: "r1", base: 1, team: team([a2, "WR"]) })).status, 403);
    assert.equal((await s.db.prepare("SELECT COUNT(*) AS n FROM teams").first()).n, 0);
    await share(); await a.ok("unlink", { id: b.id });
    assert.deepEqual((await news(b)).shared, []); assert.equal((await a.ask("share_set", { to: b.id, roster: "r1", scope: "starters", team: team([a1, "WR"]) })).status, 403);
    await b.ok("link", { code: (await a.ok("sync")).me.invite }); assert.deepEqual((await news(b)).shared, [], "linking again needs fresh permission");
    await share(); await a.ok("remove"); assert.deepEqual((await news(b)).shared, []);
    for (const t of ["teams", "shares", "wants"]) assert.equal((await s.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n, 0, t);
  });
  test("requests are sent once and can be ignored", async () => {
    const { a, b } = await pairUp();
    await b.ok("team_ask", { id: a.id }); await b.ok("team_ask", { id: a.id });
    assert.deepEqual((await news(a)).wants, [{ id: b.id, mine: false }]);
    await a.ok("team_ignore", { id: b.id }); await b.ok("team_ask", { id: a.id }); assert.deepEqual((await news(a)).wants, []);
  });
  test("two grants from one owner, sign-out and recovery", async () => {
    const { s, a, b } = await pairUp();
    await a.ok("share_set", { to: b.id, roster: "r1", scope: "starters", team: team([a1, "WR"]) }); await a.ok("share_set", { to: b.id, roster: "r2", scope: "starters", team: team([a2, "WR"]) });
    assert.equal((await news(b)).shared.length, 2);
    await b.ok("signout"); assert.equal((await b.ask("sync")).status, 401);
    const back = (await s.call("recover", { name: "Sam", recovery: b.recovery })).body; assert.equal(((await s.call("sync", { since: 0 }, back.token)).body as News).shared.length, 2);
  });
  test("with the switch off, sharing isn't there and old clients still sync", async () => {
    const { a, b } = await pairUp(server({}, []));
    assert.equal((await a.ask("share_set", { to: b.id, roster: "r1", scope: "starters", team: team([a1, "WR"]) })).status, 404);
    assert.deepEqual(Object.keys(await a.ok("sync")).sort(), ["asks", "bets", "buddies", "me", "now"]);
  });
});

describe("working out where a challenge stands", () => {
  const now = Date.now();
  const at = (a: number, b: number, line: string) => track(terms([a1], [b1], line), auto(a1, b1), { [G1]: game(G1, now - 5 * H, { status: "final", complete: true }, [[a1, { recYds: a }], [b1, { recYds: b }]]) }, now);
  test("replay fixtures", () => {
    assert.deepEqual([at(62, 96, "34.5").state, at(62, 96, "34.5").margin], ["ready", "0.5"]);
    assert.equal(at(62, 96, "34").margin, "0"); assert.equal(at(62, 96, "29.5").margin, "-4.5"); assert.equal(at(62, 97, "34.5").margin, "-0.5"); assert.equal(at(80, 40, "-29.5").margin, "10.5"); assert.equal(at(0, 0, "0.5").state, "ready");
    const two = track(terms([a1, a2], [b1], "34.5"), auto(a1, a2, b1), { [G1]: game(G1, now - 5 * H, { status: "final", complete: true }, [[a1, { recYds: 40 }], [a2, { recYds: 22 }], [b1, { recYds: 96 }]]) }, now);
    assert.deepEqual([two.state, two.a, two.margin], ["ready", "62", "0.5"], "one line for the side, not one each");
  });
  test("progress, waiting and review", () => {
    const c = terms([a1], [far], "34.5");
    const x = auto(a1, far);
    const g1 = game(G1, now - 5 * H, { status: "final", complete: true }, [[a1, { recYds: 62 }]]);
    const live = track(c, x, { [G1]: g1, [G2]: game(G2, now - H, { status: "live", period: "Q3", clock: "8:12" }, [[far, { recYds: 78 }]]) }, now);
    assert.equal(live.state, "live"); assert.equal(standingText(c, live.margin, "A"), "You lead by 18.5 adjusted yards."); assert.equal(standingText(c, live.margin, "B"), "A leads by 18.5 adjusted yards.");
    assert.equal(track(c, x, { [G1]: g1, [G2]: game(G2, now + H) }, now).state, "live");
    assert.equal(track(c, x, { [G1]: g1, [G2]: game(G2, now - 6 * H) }, now).state, "awaiting", "a kickoff long past isn't a final");
    assert.equal(track(c, x, { [G1]: g1, [G2]: game(G2, now - 6 * H, { status: "final" }) }, now).state, "awaiting", "a final score without player stats isn't enough");
    const none = track(c, x, { [G1]: g1, [G2]: game(G2, now - 6 * H, { status: "final", complete: true }) }, now);
    assert.equal(none.state, "review"); assert.match(none.reason, /no stat line for Player E/);
    assert.equal(track(c, x, { [G1]: g1, [G2]: game(G2, now - 6 * H, { status: "postponed" }) }, now).state, "review"); assert.equal(track(c, x, { [G1]: g1 }, now).state, "review");
    assert.match(track(c, x, { [G1]: game(G1, now - 5 * H, { status: "final", complete: true }, [[{ ...a1, name: "Somebody Else" }, { recYds: 62 }]]), [G2]: game(G2, now - 6 * H, { status: "final", complete: true }, [[far, { recYds: 1 }]]) }, now).reason, /don't match/);
  });
  test("the correction window covers the next Thursday and at least seven days", () => {
    assert.equal(new Date(finalTime(["2027-01-03T18:00:00Z"])).toISOString(), "2027-01-10T18:00:00.000Z"); assert.equal(new Date(finalTime(["2027-01-03T18:00:00Z"], 1)).toISOString(), "2027-01-07T12:00:00.000Z");
  });
});

describe("automatic results", () => {
  const kick = Date.now() + 2 * H;
  const start = async (sideA = [a1], sideB = [b1], line = "34.5", more: Partial<NewChallenge> = {}) => {
    const x = await pairUp();
    await x.s.feed(game(G1, kick), game(G2, kick + 3 * H));
    const c = terms(sideA, sideB, line, more);
    const r = await x.a.ok("send", { to: x.b.id, side: "A", mid: c.createdAt, terms: toTerms(c, "Jordan", "Sam", "A"), auto: auto(...sideA, ...sideB) });
    assert.equal(r.auto, true, r.why);
    const bet = async (u = x.a) => (await news(u)).bets.find((b) => b.id === r.id)! as Bet & { track: { state: string; reason: string; a: string; b: string; suggest?: object } };
    return { ...x, id: r.id as string, c, bet, accept: () => x.b.ok("act", { id: r.id, rev: 1, action: "accept" }) };
  };
  let clock = Date.now();
  /** Files carry times that only move forward, as a real feed's do. */
  const done = (id: string, rows: [P, Record<string, number>][], more: Partial<FeedGame> = {}) => game(id, kick, { status: "final", complete: true, asOf: new Date(clock += 5).toISOString(), ...more }, rows);
  const soon = () => new Promise((ok) => { clock = Math.max(clock, Date.now()); setTimeout(ok, 40); });
  const view = async (u: User, id: string) => fromBet((await news(u)).bets.find((b) => b.id === id)!, u.id)!;

  test("the published files settle a challenge with no key, survive stale copies, and stay inside the query limit", async () => {
    const x = await start(); await x.accept(); await soon(); const env = x.s.env as Record<string, unknown>;
    const files: Record<string, string> = {}; let down = false; let reads = 0;
    env.ingestSecret = undefined; env.statsUrl = "https://files.test/x"; env.fetch = async (u: string) => { reads++; const t = files[String(u).replace("https://files.test/x/", "")]; return down || t === undefined ? new Response("", { status: 503 }) : new Response(t); };
    const digest = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
    const publish = async (at: number, ...gs: FeedGame[]) => { const list: Record<string, string> = {}; for (const { asOf: _a, ...g } of gs) { const t = JSON.stringify(g); files[`games/${g.id}.json`] = t; list[g.id] = await digest(t); } files["index.json"] = JSON.stringify({ v: 1, at: new Date(at).toISOString(), source: "nflverse", season: 2026, games: list }); };
    const g1 = done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]]); const other = Array.from({ length: 12 }, (_, i) => ({ ...done(G2, []), id: `2026_16_AA${String.fromCharCode(65 + i)}_BBB` }));
    down = true; await x.s.tick(); assert.equal((await x.bet()).state, "accepted", "an outage changes nothing"); down = false;
    await publish(Date.now(), g1, ...other); const good = files[`games/${G1}.json`]; files[`games/${G1}.json`] = good.replace("62", "99");
    await x.s.tick(); assert.equal((await x.bet()).state, "accepted", "a file that doesn't match the list is left for later"); files[`games/${G1}.json`] = good;
    let n = 0; const db = x.s.db as unknown as Record<string, any>; const prepare = db.prepare.bind(db); const batch = db.batch.bind(db); let most = 0;
    const wrap = (q: any): any => new Proxy(q, { get: (t, k) => (k === "bind" ? (...a: unknown[]) => wrap(t.bind(...a)) : k === "raw!" ? t : ["run", "all", "first"].includes(String(k)) ? (...a: unknown[]) => { n++; return t[k](...a); } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
    db.prepare = (q: string) => wrap(prepare(q)); db.batch = (qs: any[]) => { n += qs.length; return batch(qs.map((q) => q["raw!"] ?? q)); };
    for (let i = 1; i < 7; i++) { n = 0; await x.s.tick(Date.now() + i * 5 * 60e3); most = Math.max(most, n); }
    db.prepare = prepare; db.batch = batch; assert.ok(most <= 50, `${most} queries`);
    let v = await view(x.a, x.id); assert.equal(v.result!.outcome, "A"); assert.equal(v.remote!.track!.state, "provisional"); assert.equal((await news(x.a)).inbox.filter((i) => i.kind === "completed").length, 1);
    const before = reads; await x.s.tick(); assert.equal(reads - before, 1, "nothing new means one small read");
    await publish(Date.now() - 6e7, done(G1, [[a1, { recYds: 10 }], [b1, { recYds: 96 }]])); await x.s.tick(); assert.equal((await view(x.a, x.id)).result!.outcome, "A", "an older list is ignored");
    await publish(Date.now() + 50, done(G1, [[a1, { recYds: 60 }], [b1, { recYds: 96 }]])); await x.s.tick(Date.now() + 100); v = await view(x.a, x.id); assert.equal(v.result!.outcome, "B"); assert.equal((await news(x.b)).inbox.filter((i) => i.kind === "corrected").length, 1);
    // Seen again after the correction window with nothing changed: now it's final.
    const late = kick + 16 * D; await publish(late, done(G1, [[a1, { recYds: 60 }], [b1, { recYds: 96 }]])); await x.s.tick(late + 10); await x.s.tick(late + 20); assert.equal((await x.bet()).track.state, "final");
  });
  test("settles with both phones closed, tells both once, and corrects once", async () => {
    const x = await start(); await x.accept(); await soon();
    await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]]));
    const [va, vb] = [await view(x.a, x.id), await view(x.b, x.id)];
    assert.deepEqual(va.result, vb.result); assert.equal(va.result!.outcome, "A"); assert.equal((await x.bet()).track.state, "provisional");
    assert.equal((await news(x.a)).inbox.filter((i) => i.kind === "completed").length, 1);
    await soon(); await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]])); await x.s.tick(); await x.s.tick();
    assert.equal((await x.a.ok("ledger", { id: x.id })).entries.length, 1, "a repeat file changes nothing");
    await soon(); await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 97 }]]));
    const after = await view(x.b, x.id); assert.equal(after.result!.outcome, "B");
    const led = (await x.b.ok("ledger", { id: x.id })).entries; assert.deepEqual(led.map((e: { kind: string; outcome: string }) => [e.kind, e.outcome]), [["auto-result", "A"], ["auto-correct", "B"]]);
    assert.equal((await news(x.b)).inbox.filter((i) => i.kind === "corrected").length, 1);
    await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]], { asOf: new Date(clock - 60000).toISOString() })); assert.equal((await view(x.a, x.id)).result!.outcome, "B", "an older file is refused");
    assert.ok(after.audit.some((e) => e.note.includes("Was 62 to 96, now 62 to 97")));
  });
  test("a corrected tie is a push for both", async () => {
    const x = await start([a1], [b1], "34"); await x.accept(); await soon();
    await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 97 }]])); assert.equal((await view(x.a, x.id)).status, "settled");
    await soon(); await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]])); assert.equal((await view(x.a, x.id)).status, "push"); assert.equal((await view(x.b, x.id)).status, "push");
  });
  test("custom scoring with a bonus matches the settlement scorer", async () => {
    const scoring = { ...defaultCustom(), bonuses: [{ component: "recYds" as const, threshold: 100, points: 3 }] };
    const x = await start([a1], [b1], "0", { statId: "fpCustom", scoring }); await x.accept(); await soon();
    const line = (y: number, r: number) => ({ recYds: y, rec: r, recTD: 0, tgt: r, rushYds: 0, rushTD: 0, car: 0, fumLost: 0 });
    await x.s.feed(done(G1, [[a1, line(100, 5)], [b1, line(99, 7)]])); const v = await view(x.a, x.id); assert.deepEqual([v.result!.totalA, v.result!.totalB, v.result!.outcome], ["18", "16.9", "A"]);
  });
  test("waits for every game, and never fills in a missing player", async () => {
    const x = await start([a1], [far], "10"); await x.accept(); await soon();
    await x.s.feed(done(G1, [[a1, { recYds: 62 }]])); assert.equal((await x.bet()).state, "accepted"); assert.equal((await x.bet()).track.state, "live");
    await x.s.feed(done(G2, [])); const b = await x.bet(); assert.equal(b.state, "accepted"); assert.equal(b.track.state, "review"); assert.match(b.track.reason, /never counts as zero/);
    await soon(); await x.s.feed(done(G2, [[far, { recYds: 0 }]])); assert.equal((await view(x.a, x.id)).result!.totalB, "0", "a real zero counts");
  });
  test("late acceptance is refused by the server's clock; unanswered offers never settle", async () => {
    const x = await start(); const real = Date.now;
    try { Date.now = () => kick + 1; assert.match((await x.b.ask("act", { id: x.id, rev: 1, action: "accept" })).body.error, /game has already started/); } finally { Date.now = real; }
    await soon(); await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]])); assert.equal((await x.bet()).state, "sent"); assert.equal((await x.a.ok("ledger", { id: x.id })).entries.length, 0);
  });
  test("a result people agreed on isn't replaced; a late change needs both", async () => {
    const x = await start(); await x.accept(); const lines: Record<string, FinalLine> = { [a1.id]: { total: null, comps: { recYds: "70" } }, [b1.id]: { total: null, comps: { recYds: "96" } } };
    await x.a.ok("act", { id: x.id, rev: 2, action: "propose", data: { kind: "result", lines, source: "TV", reason: "" } }); await x.b.ok("act", { id: x.id, rev: 3, action: "confirm" });
    await soon(); await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]])); assert.equal((await view(x.a, x.id)).result!.totalA, "70"); assert.match((await x.bet()).track.reason, /You both agreed on 70 to 96/);
    const y = await start(); await y.accept(); await soon(); await y.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]]));
    await y.s.db.prepare("UPDATE autos SET state = 'final'").run(); await soon(); await y.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 97 }]]));
    const v = await y.bet(); assert.equal((await view(y.a, y.id)).result!.outcome, "A"); assert.equal(v.track.state, "review"); assert.ok(v.track.suggest); assert.match(v.track.reason, /only if you both agree/);
  });
  test("it only becomes final after the window has closed and the games were checked again", async () => {
    const x = await start(); await x.accept(); await soon(); const g = done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]]); await x.s.feed(g);
    const late = kick + 9 * D; await x.s.db.prepare("UPDATE autos SET due = 1").run(); await x.s.tick(late); assert.equal((await x.bet()).track.state, "provisional");
    const real = Date.now; try { Date.now = () => late; await x.s.feed({ ...g, asOf: new Date(late).toISOString() }); } finally { Date.now = real; }
    assert.equal((await x.bet()).track.state, "final"); assert.equal((await x.a.ok("ledger", { id: x.id })).entries.length, 1);
  });
  test("a void after settling, a dropped stat file, and an outage", async () => {
    const x = await start(); await x.accept(); await soon(); await x.s.feed(done(G1, [[a1, { recYds: 62 }], [b1, { recYds: 96 }]]));
    await soon(); await x.s.feed(game(G1, kick, { status: "final", complete: false, asOf: new Date().toISOString() })); assert.equal((await view(x.a, x.id)).status, "settled", "an incomplete file can't undo a complete one");
    const b = await x.bet(); await x.a.ok("act", { id: x.id, rev: b.rev, action: "propose", data: { kind: "void", reason: "Wrong player" } }); await x.b.ok("act", { id: x.id, rev: b.rev + 1, action: "confirm" }); assert.equal((await view(x.b, x.id)).status, "void");
    await soon(); await x.s.feed(done(G1, [[a1, { recYds: 1 }], [b1, { recYds: 96 }]])); assert.equal((await view(x.b, x.id)).status, "void");
  });
  test("sending twice makes one challenge, and what can't be matched stays manual", async () => {
    const x = await start(); const again = { to: x.b.id, side: "A", mid: x.c.createdAt, terms: toTerms(x.c, "Jordan", "Sam", "A"), auto: auto(a1, b1) };
    assert.equal((await x.a.ok("send", again)).id, x.id); const both = await Promise.all([1, 2].map(() => x.a.ok("send", { ...again, mid: "same" }))); assert.equal(both[0].id, both[1].id);
    const m = await x.a.ok("send", { ...again, mid: "m2", auto: undefined }); assert.equal(m.auto, false); assert.equal((await news(x.a)).bets.find((b) => b.id === m.id)!.state, "sent");
    const t = terms([a1], [b1], "1", { statId: "longRec" }); assert.match((await x.a.ok("send", { ...again, mid: "m3", terms: toTerms(t, "Jordan", "Sam", "A") })).why, /isn't in the automatic stats/);
  });
  test("the stats door needs the right signature and a fresh one", async () => {
    const x = await pairUp(); assert.equal((await x.s.call("ingest", { sent: Date.now(), games: [], source: "x" })).status, 404); assert.equal((await x.s.signed("ingest", { sent: Date.now() - 20 * 60000, games: [], source: "x" })).status, 403);
    assert.equal((await x.a.ask("ledger", { id: "nope" })).status, 404);
  });
});

describe("private leagues", () => {
  test("pairings rotate through everyone, with one bye a week for an odd group", () => {
    const met = new Set<string>(); const byes: string[] = [];
    for (let w = 0; w < 5; w++) { const r = rotate(["a", "b", "c", "d", "e"], w); assert.equal(new Set(r.flat().filter(Boolean)).size, 5); for (const [x, y] of r) if (y) met.add([x, y].sort().join("")); else byes.push(x); }
    assert.equal(met.size, 10); assert.equal(new Set(byes).size, 5);
  });
  test("six weeks, five people: bye, decline, tie, a departure, and a correction that changes first place", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const E = (week: number, a: string, b: string | null, winner: string | null, final = true): Entry => ({ week, a, b, winner, final });
    const season = (fix: string): Entry[] => [
      E(1, "a", "b", "a"), E(1, "c", "d", "c"), E(1, "e", null, null), E(2, "a", "c", fix), E(2, "b", "e", "push"), E(2, "d", null, null), E(3, "a", "d", null), E(3, "c", "e", "c"), E(3, "b", null, null),
      E(4, "a", "e", "a"), E(4, "b", "d", "b"), E(4, "c", null, null), E(5, "b", "c", "b"), E(5, "d", "e", null), E(5, "a", null, null), E(6, "a", "b", "a"), E(6, "c", "e", "e", false),
    ];
    const before = leagueTable(season("a"), ids); assert.deepEqual([before[0].id, before[0].score, before[0].best, before[0].streak], ["a", 4, 4, 4]);
    const after = leagueTable(season("c"), ids);
    assert.deepEqual(after.map((r) => [r.id, r.rank, r.score, r.played]), [["c", 1, 3, 4], ["a", 2, 3, 4], ["b", 3, 2.5, 5], ["e", 4, 0.5, 3], ["d", 5, 0, 2]], "c beat a, so c leads a two-way tie");
    assert.equal(after.find((r) => r.id === "a")!.best, 2); assert.equal(after.reduce((n, r) => n + r.win, 0), after.reduce((n, r) => n + r.loss, 0));
    const three = leagueTable([E(1, "a", "b", "a"), E(2, "b", "c", "b"), E(3, "c", "a", "c")], ["a", "b", "c"]); assert.deepEqual(three.map((r) => r.rank), [1, 1, 1]);
    assert.deepEqual(leagueTable([E(1, "a", "c", "a"), E(1, "b", "d", "b")], ["a", "b", "c", "d"]).map((r) => r.rank), [1, 1, 3, 3], "tied and never met");
  });
  test("on the server: membership, invites, the week's rules, one ranked challenge each, no leaks", async () => {
    const s = server(); const kick = Date.now() + 2 * H; await s.feed(game(G1, kick));
    const [a, b, c, out] = [await s.user("Ann"), await s.user("Ben"), await s.user("Cat"), await s.user("Out")];
    const { id } = await a.ok("league_new", { name: "Sunday Crew", season: 2026 }); const code = (await a.ok("league_view", { id })).invite;
    assert.deepEqual((await s.call("league_peek", { code })).body, { name: "Sunday Crew", boss: "Ann" }); await b.ok("league_join", { code }); await c.ok("league_join", { code });
    assert.equal((await out.ask("league_view", { id })).status, 404); assert.equal((await b.ask("league_round", { id })).status, 403); assert.deepEqual((await b.ok("sync")).buddies, []); assert.deepEqual((await b.ok("sync")).shared, []);
    const round = { id, week: 17, stat: "recYds", scoring: null, points: 10, lock: kick - 1000 };
    await a.ok("league_round", { ...round, pairs: [[a.id, b.id], [c.id, null]] });
    let v = await b.ok("league_view", { id }); assert.equal(v.matches.length, 2); const m = v.matches.find((x: { b: string }) => x.b)!;
    const c1 = terms([a1], [b1], "34.5"); const send = (u: User, to: string, more: object = {}) => u.ask("send", { to, side: "A", mid: Math.random().toString(36), terms: toTerms(c1, "x", "y", "A"), auto: auto(a1, b1), pairing: m.id, ...more });
    assert.equal((await send(c, a.id)).status, 403); assert.equal((await send(a, b.id, { terms: toTerms(terms([a1], [b1], "34.5", { points: 50 }), "x", "y", "A") })).status, 409); assert.equal((await send(a, b.id, { pairing: undefined })).status, 403, "being in a league isn't being buddies");
    const first = await send(a, b.id); assert.equal(first.status, 200, first.body.error); assert.equal((await send(b, a.id)).status, 409);
    await b.ok("act", { id: first.body.id, rev: 1, action: "decline" }); const second = await send(a, b.id); assert.equal(second.status, 200); await b.ok("act", { id: second.body.id, rev: 1, action: "accept" });
    assert.equal((await a.ask("league_round", round)).status, 409, "a week can't change once someone has sent"); assert.equal((await a.ask("league_round", { ...round, week: 18, points: 20 })).status, 409);
    await new Promise((ok) => setTimeout(ok, 20)); const fin = (y: number, t = 0) => game(G1, kick, { status: "final", complete: true, asOf: new Date(Date.now() + t).toISOString() }, [[a1, { recYds: 62 }], [b1, { recYds: y }]]);
    await s.feed(fin(96)); v = await c.ok("league_view", { id }); let r = v.matches.find((x: { b: string }) => x.b); assert.deepEqual([r.winner, r.final, r.scoreA, r.scoreB], [a.id, false, "62", "96"]); assert.equal(r.bet, undefined); assert.ok(!JSON.stringify(v).includes("Player"), "other members don't see the players");
    assert.equal(v.table[0].played, 0, "provisional results stay out of the standings"); await s.db.prepare("UPDATE autos SET state = 'final'").run(); assert.equal((await c.ok("league_view", { id })).table[0].id, a.id);
    assert.equal((await a.ask("league_leave", { id })).status, 409); await a.ok("league_transfer", { id, user: c.id }); await a.ok("remove");
    v = await b.ok("league_view", { id }); r = v.matches.find((x: { b: string }) => x.b); assert.ok(r.winner.startsWith("gone-")); assert.equal(r.final, true); assert.ok(v.members.some((x: { name: string }) => x.name === "Former member")); assert.equal(v.table.find((x: { id: string }) => x.id === b.id).loss, 1); assert.ok(!JSON.stringify(v).includes(a.id));
    await c.ok("league_invite", { id, off: true }); assert.equal((await s.call("league_peek", { code })).status, 404); await c.ok("league_remove", { id, user: b.id }); assert.equal((await b.ask("league_view", { id })).status, 404);
  });
});

describe("counteroffers", () => {
  const open = async () => { const x = await pairUp(); const kick = Date.now() + H; await x.s.feed(game(G1, kick)); const c = terms([a1], [b1], "29.5"); const r = await x.a.ok("send", { to: x.b.id, side: "A", mid: "m", terms: toTerms(c, "Jordan", "Sam", "A"), auto: auto(a1, b1) }); const bet = async (u: User) => fromBet((await news(u)).bets.find((b) => b.id === r.id)!, u.id)!; const c1 = (rev: number, line: string, mid = `${rev}`, points = 10) => ({ id: r.id, rev, line, points, snapshot: null, mid }); return { ...x, id: r.id as string, bet, c1, kick }; };
  test("29.5, countered to 34.5, accepted once at 34.5", async () => {
    const x = await open(); assert.equal((await x.a.ask("counter", x.c1(1, "40"))).status, 409, "not the sender's turn"); await x.b.ok("counter", x.c1(1, "34.5"));
    const [va, vb] = [await x.bet(x.a), await x.bet(x.b)]; assert.deepEqual([va.line, va.remote!.myTurn, va.remote!.counter!.line, vb.remote!.myTurn], ["34.5", true, "29.5", false]); assert.equal(va.sideA[0].name, "Player B");
    assert.equal((await x.b.ask("act", { id: x.id, rev: 2, action: "accept" })).status, 409, "nobody accepts their own version"); assert.equal((await x.a.ask("act", { id: x.id, rev: 1, action: "accept" })).status, 409, "an accept of the old version is refused");
    await x.a.ok("act", { id: x.id, rev: 2, action: "accept" }); const done = await x.bet(x.b); assert.deepEqual([done.status, done.line], ["accepted", "34.5"]); assert.equal((await x.b.ask("counter", x.c1(3, "50"))).status, 409); assert.equal((await news(x.b)).inbox[0].title, "Jordan accepted your challenge."); assert.ok(done.audit.some((e) => e.note === "Sam offered A +34.5. It was A +29.5."));
    const it = (await news(x.a)).inbox; assert.equal(it.filter((i) => i.kind === "sent").length, 1); assert.equal(it[0].title, "Sam countered with A +34.5.");
  });
  test("accept and counter at the same moment: exactly one wins", async () => {
    for (let i = 0; i < 6; i++) { const x = await open(); const r = await Promise.all([x.b.ask("counter", x.c1(1, "34.5")), x.b.ask("act", { id: x.id, rev: 1, action: "accept" })]); assert.equal(r.filter((y) => y.status === 200).length, 1); const v = await x.bet(x.a); assert.ok((v.status === "accepted" && v.line === "29.5") || (v.status === "open" && v.line === "34.5")); assert.equal((await x.s.db.prepare("SELECT COUNT(*) AS n FROM versions").first()).n, v.status === "open" ? 1 : 0); }
  });
  test("retries, limits, bad input, late, unlinked and outsiders", async () => {
    const x = await open(); await x.b.ok("counter", x.c1(1, "34.5", "same")); assert.equal((await x.b.ok("counter", x.c1(1, "34.5", "same"))).repeat, true); assert.equal((await x.bet(x.a)).remote!.rev, 2);
    for (const bad of [{ line: "abc" }, { line: "99999" }, { points: 1.5 }, { points: -1 }, { line: "34.5" }]) assert.equal((await x.a.ask("counter", { ...x.c1(2, "31"), ...bad })).status, 400, JSON.stringify(bad));
    const c = await x.s.user("Casey"); assert.equal((await c.ask("counter", x.c1(2, "31"))).status, 404);
    const real = Date.now; try { Date.now = () => x.kick + 1; assert.match((await x.a.ask("counter", x.c1(2, "31"))).body.error, /started/); } finally { Date.now = real; }
    for (let i = 2; i <= 10; i++) await (i % 2 ? x.b : x.a).ok("counter", x.c1(i, String(i))); assert.match((await x.b.ask("counter", x.c1(11, "99"))).body.error, /as many counters/);
    await x.a.ok("unlink", { id: x.b.id }); assert.equal((await x.b.ask("counter", x.c1(12, "99"))).status, 409); assert.equal((await x.bet(x.a)).status, "void");
  });
  test("odds are kept only when they belong to the new line", async () => {
    const x = await open(); const snap = { line: "34.5", pA: 0.6, pB: 0.4, pPush: 0, provenance: "projection", fairLine: 30, source: "s", method: "m", model: "v", dataOrigin: "d", dataTime: null, takenAt: new Date().toISOString(), assumptions: [], confidence: "medium" };
    await x.b.ok("counter", { ...x.c1(1, "34.5"), snapshot: snap }); assert.equal((await x.bet(x.a)).snapshot!.pA, 0.6); await x.a.ok("counter", { ...x.c1(2, "31"), snapshot: snap }); const v = await x.bet(x.b); assert.equal(v.snapshot, null); assert.equal(v.remote!.counter!.pA, 0.6);
    await x.b.ok("act", { id: x.id, rev: 3, action: "decline" }); assert.equal((await x.bet(x.a)).voidReason, "Sam declined");
  });
});
