import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEMO_A, DEMO_B, withDemo, withoutDemo } from "../src/data/demo.ts";
import { accept, correct, createChallenge, decline, editDraft, exportChallenge, importChallenge, neededFor, type NewChallenge, open, settle, shareText, snapshot, tally, voidChallenge } from "../src/domain/challenge.ts";
import { BACKUP_KEY, exportBackup, load, parseBackup, save, STORAGE_KEY } from "../src/domain/persist.ts";
import { favoriteStats, standings } from "../src/domain/results.ts";
import { commitRows, exportRoster, fromHistory, importRoster, makePlayerId, parseCsv, parsePasted, reviewRows, rosterToCsv } from "../src/domain/roster.ts";
import { defaultCustom, exactScore, PRESETS, scaledScorer, scoringError } from "../src/domain/scoring.ts";
import { getStat, STATS } from "../src/domain/stats.ts";
import { pick, suggest } from "../src/domain/suggest.ts";
import { emptyState, type FinalLine, projKey } from "../src/domain/types.ts";
import { dec, decStr } from "../src/engine/decimal.ts";
import { buildModel, priceLine } from "../src/engine/price.ts";
import { guard, mockProjections, ProviderError } from "../src/providers/index.ts";
import { byPoints, fantasyPoints, rosterPlayers } from "../src/state/select.ts";
import { good, input, pl } from "./helpers.ts";

const who = (id: string, position: "QB" | "WR" | "RB" = "WR") => ({ id, name: `Player ${id}`, position, team: "NVA", projected: 50 });
const base: NewChallenge = { season: 2026, week: 17, statId: "recYds", scoring: null, sideA: [who("a")], sideB: [who("b")], nameA: "Jordan", nameB: "Sam", line: "29.5", points: 10, snapshot: null, demo: false };
const yds = (a: string, b: string): Record<string, FinalLine> => ({ a: { comps: { recYds: a }, total: null }, b: { comps: { recYds: b }, total: null } });
const accepted = (m: Partial<NewChallenge> = {}) => accept(open(createChallenge({ ...base, ...m })));
class Mem { m = new Map<string, string>(); full = false; getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { if (this.full) throw new Error("quota"); this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }

describe("roster order", () => {
  test("most projected fantasy points first, by the roster's scoring, with missing numbers last", () => {
    const s = withDemo(emptyState());
    const r = s.rosters[0];
    const key = (i: number) => projKey(r.slots[i].playerId, s.season, s.week);
    const put = (i: number, comps: Record<string, number>, status: "active" | "bye" = "active") => { s.projections[key(i)] = { ...s.projections[key(i)], status, comps: Object.fromEntries(Object.entries(comps).map(([c, mean]) => [c, { mean, sd: 1, sdAssumed: false }])) }; };
    put(0, { recYds: 100, rec: 2 }); put(1, { recYds: 50, rec: 9 }); put(2, { recYds: 200 }, "bye"); put(3, {}); put(4, { fumLost: 1 });
    const list = r.slots.slice(0, 5);
    const order = (k: "ppr" | "standard") => byPoints(s, list, k).map((x) => list.indexOf(x));
    assert.deepEqual(order("ppr"), [1, 0, 2, 4, 3]);
    assert.deepEqual(order("standard"), [0, 1, 2, 4, 3]);
    assert.equal(fantasyPoints(s, list[0].playerId, "ppr"), 12); assert.equal(fantasyPoints(s, list[3].playerId, "ppr"), null);
    assert.deepEqual(list, r.slots.slice(0, 5), "saved order is untouched");
  });
});

describe("scoring", () => {
  test("PPR presets and exact totals", () => {
    const line = { recYds: dec(104), rec: dec(7), recTD: dec(1), fumLost: dec(1) };
    assert.equal(decStr(exactScore(PRESETS.ppr, line)), "21.4"); assert.equal(decStr(exactScore(PRESETS.half, line)), "17.9"); assert.equal(decStr(exactScore(PRESETS.standard, line)), "14.4");
    assert.equal(decStr(exactScore(PRESETS.ppr, { passYds: dec(287), passTD: dec(2), int: dec(1) })), "17.48");
  });
  test("negative yards and points", () => { assert.equal(decStr(exactScore(PRESETS.ppr, { rushYds: dec(-4), fumLost: dec(1) })), "-2.4"); });
  test("bonuses apply at the threshold in simulation and settlement alike", () => {
    const r = { ...defaultCustom(), bonuses: [{ component: "recYds" as const, threshold: 100, points: 3 }] };
    assert.equal(decStr(exactScore(r, { recYds: dec(100) })), "13"); assert.equal(decStr(exactScore(r, { recYds: dec(99) })), "9.9");
    const f = scaledScorer(r, ["recYds"]); assert.equal(f([100]), 130000); assert.equal(f([99]), 99000);
  });
  test("weights that would break exactness are refused", () => { assert.ok(scoringError({ ...defaultCustom(), weights: { recYds: 0.123456 } })); assert.equal(scoringError(defaultCustom()), null); });
  test("every stat has a unit, definition and settlement rule; TD families stay distinct", () => {
    for (const s of STATS) assert.ok(s.unit && s.definition && s.settlement && s.positions.length && s.components.length);
    assert.deepEqual(getStat("offTD").components, ["rushTD", "recTD"]); assert.deepEqual(getStat("passRushTD").components, ["passTD", "rushTD"]); assert.match(getStat("anyTD").definition, /Passing TDs don't count/);
  });
});

describe("roster import", () => {
  test("common pasted layouts", () => {
    const r = parsePasted("Starters\nQB Dax Hollenbeck DAL\nTobin Vale (RB - KC)\nKez Arrowood, WR, NYG vs SF\nTE1: Rory O'Pemberline-Smith Jr. BUF 12.4\nFLEX Jalen Thistle WR MIA\nBench\nSilas Quarrant WR GB");
    assert.deepEqual(r.rows.map((x) => [x.name, x.position, x.team, x.slot]), [["Dax Hollenbeck", "QB", "DAL", "QB"], ["Tobin Vale", "RB", "KC", "RB"], ["Kez Arrowood", "WR", "NYG", "WR"], ["Rory O'Pemberline-Smith Jr.", "TE", "BUF", "TE"], ["Jalen Thistle", "WR", "MIA", "FLEX"], ["Silas Quarrant", "WR", "GB", "BN"]]);
    assert.equal(r.rows[2].opp, "SF");
  });
  test("stacked layout: slot, name, team on separate lines", () => { const r = parsePasted("QB\nDax Hollenbeck\nDAL - QB\nRB\nTobin Vale\nKC - RB\nBN\nMarcus Oyelle\nSEA - RB"); assert.deepEqual(r.rows.map((x) => [x.name, x.position, x.team, x.slot]), [["Dax Hollenbeck", "QB", "DAL", "QB"], ["Tobin Vale", "RB", "KC", "RB"], ["Marcus Oyelle", "RB", "SEA", "BN"]]); });
  test("misread position labels from screenshots", () => { const r = parsePasted("OB Dax Hollenbeck BUF\nVVR Kez Arrowood MIA"); assert.deepEqual(r.rows.map((x) => [x.name, x.position]), [["Dax Hollenbeck", "QB"], ["Kez Arrowood", "WR"]]); });
  test("junk is skipped, not turned into players", () => { const r = parsePasted("12:45\n48%\nLoading\n"); assert.equal(r.rows.length, 0); assert.ok(r.errors.length); });
  test("CSV with quotes, projections and an owner", () => {
    const r = parseCsv('playerName,team,position,slot,playerId,owner,recYds,recYds_sd\n"Arrowood, Kez",NVA,WR,WR,x1,Sam,58,30\n=HYPERLINK("x"),NVA,WR,BN,,Sam,,\n');
    assert.equal(r.rows[0].name, "Arrowood, Kez"); assert.equal(r.rows[0].playerId, "x1"); assert.deepEqual(r.rows[0].comps.recYds, { mean: 58, sd: 30, sdAssumed: false }); assert.equal(r.owner, "Sam"); assert.ok(!r.rows[1].name.startsWith("="));
  });
  test("malformed CSV gives useful errors", () => {
    assert.match(parseCsv("a,b\n1,2").errors[0], /playerName/); assert.match(parseCsv("playerName,team\nX,Y").errors[0], /position/); assert.match(parseCsv('playerName,position\n"x,WR').errors[0], /never closes/);
    assert.match(parseCsv("playerName,position,recYds\nKez A,WR,lots").errors[0], /Row 2/); assert.match(parseCsv("x".repeat(1_000_001)).errors[0], /1 MB/); assert.match(parseCsv("a\u0000b\n1").errors[0], /isn't a text file/);
  });
  test("dedupes by stable id and flags lookalikes", () => {
    const rows = parsePasted("WR Kez Arrowood NYG\nWR Kez Arrowood NYG").rows; assert.equal(commitRows(rows, {}).slots.length, 1); assert.match(reviewRows(rows, {})[1].flags.join(), /Duplicate/);
    const known = { z: { id: "z", name: "Kez Arrowood Jr.", position: "TE" as const, team: "KC", demo: false } }; assert.match(reviewRows(rows, known)[0].flags.join(), /right player/);
    assert.equal(makePlayerId("D'André Swyft II", "RB"), makePlayerId("dandre swyft", "RB")); assert.throws(() => commitRows([{ ...rows[0], position: "" }], {}));
  });
  test("roster JSON and CSV round trips; bad files rejected", () => {
    const s = withDemo(emptyState()); const r = s.rosters[0]; const back = importRoster(exportRoster(r, s.players, s.projections)); assert.deepEqual(back.roster, r); assert.equal(back.projections.length, 8);
    const csv = parseCsv(rosterToCsv(r, s.players, s.projections, 2026, 17)); assert.equal(csv.rows.length, 8); assert.equal(csv.errors.length, 0); assert.deepEqual(csv.rows[3].comps.recYds, { mean: 58, sd: 30, sdAssumed: false });
    for (const t of ["{", "[]", '{"kind":"other"}', JSON.stringify({ kind: "buddy-bets-roster", roster: { ...r, week: 99 }, players: [], projections: [] })]) assert.throws(() => importRoster(t));
  });
  test("past games give a mean and spread", () => { const h = fromHistory("40, 60 80"); assert.ok(h.ok && h.mean === 60 && h.sd === 20); assert.equal(fromHistory("4, 5").ok, false); assert.equal(fromHistory("4, x, 5").ok, false); });
});

describe("suggestions", () => {
  const s = withDemo(emptyState());
  const side = (id: string, bench: boolean) => rosterPlayers(s, id, bench);
  const o = { categories: null, shape: null, custom: defaultCustom(), fantasyStat: "fpPPR", limit: 12 };
  test("deterministic, valid, varied and includes groups", () => {
    const run = () => pick(suggest(side(DEMO_A, false), side(DEMO_B, false), o), "best", 12); const a = run(); assert.deepEqual(a, run()); assert.equal(a.length, 12);
    assert.ok(a.some((x) => x.sideA.length + x.sideB.length === 3)); assert.ok(a.some((x) => x.sideA.length + x.sideB.length === 2)); assert.ok(new Set(a.map((x) => x.statId)).size >= 4);
    for (const x of a) assert.ok(!x.sideA.some((i) => x.sideB.includes(i)));
  });
  test("bench filter", () => { const has = (b: boolean) => suggest(side(DEMO_A, b), side(DEMO_B, b), o).some((x) => x.key.includes("silasquarrant")); assert.equal(has(false), false); assert.equal(has(true), true); });
  test("inactive players and unsupported stats never appear", () => { const all = suggest(side(DEMO_A, true), side(DEMO_B, true), o); assert.ok(all.every((x) => !x.key.includes("owenbrakefield"))); assert.ok(all.filter((x) => x.statId === "recYds").every((x) => !x.key.includes(":qb"))); assert.ok(all.filter((x) => x.statId === "passYds").every((x) => x.sideA.length === 1)); });
  test("no projections, no suggestions", () => { assert.equal(suggest([pl("a", {}, "WR", { origin: null })], [pl("b", { recYds: [50, 20] })], o).length, 0); });
  test("every pick can be priced by the engine", () => {
    const by = new Map([...side(DEMO_A, true), ...side(DEMO_B, true)].map((p) => [p.id, p]));
    for (const x of pick(suggest(side(DEMO_A, false), side(DEMO_B, false), o), "best", 12)) { const m = good(buildModel(input(x.sideA.map((i) => by.get(i)!), x.sideB.map((i) => by.get(i)!), x.statId, { draws: 5000 }))); const q = priceLine(m, dec(x.line)).qA!; assert.ok(q > 0.3 && q < 0.7, `${x.key} ${q}`); }
  });
});

describe("challenges", () => {
  test("settles both signs and a whole-line push", () => {
    assert.equal(settle(accepted(), yds("60", "89"), "Box score").result!.outcome, "A"); assert.equal(settle(accepted(), yds("60", "90"), "Box score").result!.outcome, "B");
    assert.equal(settle(accepted({ line: "-7.75" }), yds("97", "90"), "x").result!.outcome, "B"); assert.equal(settle(accepted({ line: "-7.75" }), yds("98", "90"), "x").result!.outcome, "A");
    const p = settle(accepted({ line: "30" }), yds("60", "90"), "x"); assert.equal(p.status, "push"); assert.equal(settle(accepted(), yds("-3", "0"), "x").result!.totalA, "-3");
  });
  test("fractional fantasy pushes are exact", () => { const c = accepted({ statId: "fpPPR", scoring: PRESETS.ppr, line: "0.1" }); const l = { a: { comps: {}, total: "12.2" }, b: { comps: {}, total: "12.3" } }; assert.equal(settle(c, l, "x").status, "push"); });
  test("blank or invalid finals are errors, never zeros", () => { for (const v of ["", "4.5", "abc"]) { const t = tally(accepted(), yds(v, "10")); assert.equal(t.ok, false); } assert.throws(() => settle(accepted(), yds("", "10"), "x")); assert.throws(() => settle(accepted(), yds("1", "2"), " ")); assert.equal(tally(accepted({ statId: "rec" }), { a: { comps: { rec: "-1" }, total: null }, b: { comps: { rec: "2" }, total: null } }).ok, false); });
  test("needed inputs follow position and scoring", () => { const c = accepted({ statId: "fpStd", scoring: PRESETS.standard }); assert.ok(!neededFor(c, who("a")).includes("rec")); assert.ok(neededFor(c, who("q", "QB")).includes("passYds")); });
  test("status rules and locking", () => {
    const d = createChallenge(base); assert.equal(d.status, "draft"); assert.throws(() => accept(d)); const o = open(d); assert.throws(() => editDraft(o, base)); assert.equal(decline(o).status, "draft");
    const a = accept(o); assert.throws(() => editDraft(a, base)); assert.throws(() => decline(a)); assert.throws(() => voidChallenge(a, " ")); assert.equal(voidChallenge(a, "Postponed").status, "void");
    const s = settle(a, yds("1", "2"), "x"); assert.throws(() => settle(s, yds("1", "2"), "x")); const r = createChallenge({ ...base, line: "31.5" }, s); assert.equal(r.revision, 2); assert.equal(r.revisionOf, s.id); assert.equal(s.line, "29.5");
  });
  test("corrections are logged with the old and new result", () => { const s = settle(accepted(), yds("60", "89"), "Live box"); const c = correct(s, yds("60", "91"), "Official", "Stat correction"); assert.equal(c.result!.outcome, "B"); assert.equal(c.audit.length, s.audit.length + 1); assert.match(c.audit.at(-1)!.note, /Was 60 to 89.*Stat correction/); assert.throws(() => correct(s, yds("1", "2"), "x", "")); });
  test("the price snapshot survives new projections", () => {
    const A = pl("a", { recYds: [58, 30] }); const B = pl("b", { recYds: [88, 37] }); const m = good(buildModel(input([A], [B], "recYds"))); const c = accepted({ snapshot: snapshot(m, priceLine(m, dec("29.5"))) }); const frozen = JSON.stringify(c.snapshot);
    A.comps.recYds!.mean = 120; const m2 = good(buildModel(input([A], [B], "recYds"))); assert.notEqual(priceLine(m2, dec("29.5")).pA, c.snapshot!.pA); assert.equal(JSON.stringify(c.snapshot), frozen);
  });
  test("export, import and tampering", () => {
    const s = settle(accepted(), yds("60", "89"), "x"); const back = importChallenge(exportChallenge(s)); assert.equal(back.audit.at(-1)!.type, "imported"); assert.deepEqual({ ...back, audit: s.audit }, s);
    const j = JSON.parse(exportChallenge(s)); const bad = (f: (c: Record<string, unknown>) => void) => { const k = structuredClone(j); f(k.challenge); return JSON.stringify(k); };
    for (const t of ["{", "{}", "null", bad((c) => { c.line = "lots"; }), bad((c) => { (c.result as { outcome: string }).outcome = "B"; }), bad((c) => { c.status = "paid"; }), bad((c) => { c.sideB = c.sideA; }), bad((c) => { c.statId = "vibes"; }), bad((c) => { c.result = null; })]) assert.throws(() => importChallenge(t));
    assert.equal(importChallenge(bad((c) => { c.nameA = "Jo\u202erdan\u0000"; })).nameA, "Jo rdan");
  });
  test("share text has no money and labels estimates", () => { const t = shareText(accepted(), "american"); assert.match(t, /bragging points\. No money/); assert.doesNotMatch(t, /\$|payout|stake/i); });
  test("standings keep pending apart from losses", () => {
    const cs = [settle(accepted(), yds("60", "89"), "x"), settle(accepted({ line: "30" }), yds("60", "90"), "x"), accepted(), voidChallenge(accepted(), "r"), createChallenge(base)];
    const j = standings(cs).find((x) => x.name === "Jordan")!; assert.deepEqual([j.win, j.loss, j.push, j.void, j.pending, j.points], [1, 0, 1, 1, 1, 10]); const sam = standings(cs).find((x) => x.name === "Sam")!; assert.deepEqual([sam.win, sam.loss, sam.points], [0, 1, 0]); assert.equal(favoriteStats(cs)[0].n, 4);
  });
});

describe("storage", () => {
  test("round trip, full storage and no storage", () => { const m = new Mem(); const s = withDemo(emptyState()); assert.equal(save(m, s), null); assert.deepEqual(load(m).state, s); m.full = true; assert.match(save(m, s)!, /full or blocked/); assert.equal(load(null).status, "unavailable"); assert.ok(save(null, s)); });
  test("corrupt data is set aside, not destroyed", () => { const m = new Mem(); m.setItem(STORAGE_KEY, '{"version":2,"players":'); const r = load(m); assert.equal(r.status, "recovered"); assert.equal(m.getItem(BACKUP_KEY), '{"version":2,"players":'); });
  test("version 1 data migrates", () => { const c = accepted(); const v1 = { ...emptyState(), version: 1, bench: undefined, challenges: [{ ...c, line: 29.5, audit: undefined, revision: undefined, revisionOf: undefined, voidReason: undefined }] }; const m = new Mem(); m.setItem(STORAGE_KEY, JSON.stringify(v1) as string); const r = load(m); assert.equal(r.status, "ok", String(r.note)); assert.equal(r.state.version, 2); assert.equal(r.state.challenges[0].line, "29.5"); assert.equal(r.state.challenges[0].audit[0].type, "migrated"); });
  test("backup import validates", () => { const s = withDemo(emptyState()); assert.deepEqual(parseBackup(exportBackup(s)), s); assert.throws(() => parseBackup("nope")); assert.throws(() => parseBackup('{"version":99}')); assert.throws(() => parseBackup('{"version":2,"players":{"__proto__x":1}}')); });
  test("removing the demo leaves real data alone", () => { const s0 = emptyState(); s0.players.r = { id: "r", name: "Real One", position: "WR", team: "KC", demo: false }; const s = withoutDemo(withDemo(s0)); assert.deepEqual(Object.keys(s.players), ["r"]); assert.equal(s.rosters.length, 0); assert.equal(s.quotes.length, 0); });
});

describe("providers", () => {
  test("mock data, caching, spacing, timeout and freshness", async () => {
    const s = withDemo(emptyState()); const p = mockProjections(Object.values(s.projections)); const id = Object.values(s.projections)[0].playerId; let t = Date.now(); let calls = 0;
    const g = guard(p.info, (a: { season: number; week: number; playerIds: string[] }) => { calls++; return p.getProjections(a); }, { timeoutMs: 50, minIntervalMs: 1000, cacheMs: 500, now: () => t });
    const ask = { season: 2026, week: 17, playerIds: [id] }; assert.equal((await g(ask)).data[0], s.projections[projKey(id, 2026, 17)]); await g(ask); assert.equal(calls, 1);
    await assert.rejects(g({ ...ask, week: 16 }), (e: ProviderError) => e.code === "rate_limited" && e.retryAfterMs! > 0); t += 5000;
    const slow = guard(p.info, () => new Promise<never>(() => {}), { timeoutMs: 10, minIntervalMs: 0, cacheMs: 0 }); await assert.rejects(slow({ season: 2026, week: 1 }), (e: ProviderError) => e.code === "timeout");
    const old = guard({ ...p.info, maxAgeMs: 1000 }, () => Promise.resolve({ data: 1, fetchedAt: "", asOf: "2020-01-01T00:00:00Z", source: p.info }), { timeoutMs: 100, minIntervalMs: 0, cacheMs: 0 }); await assert.rejects(old({ season: 2026, week: 1 }), (e: ProviderError) => e.code === "bad_data");
  });
});
