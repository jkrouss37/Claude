import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { buildNfl, estimateWeek, FIT, findPlayer, joinScan, makeFinder, matchRows, mergeScans, recentTotals, scanText, weekLine, weekStatus } from "../src/domain/nfl.ts";
import { blankRow } from "../src/domain/roster.ts";
import { type Component, getStat } from "../src/domain/stats.ts";
import { type AppState, emptyState } from "../src/domain/types.ts";
import { dec } from "../src/engine/decimal.ts";
import { reachChance } from "../src/engine/price.ts";
import { source } from "../scripts/sources.mjs";
import { pl } from "./helpers.ts";

// Real, trimmed nflverse files saved December 29, 2026 (stats through week 16).
const file = (n: string) => gunzipSync(readFileSync(new URL(`./fixtures/nfl/${n}.csv.gz`, import.meta.url))).toString("utf8");
const data = buildNfl({ stats: file("stats-2026"), games: file("games"), rosters: file("rosters-2026"), injuries: file("injuries-2026") }, 2026, "2026-12-29T18:00:00Z");
const f = makeFinder(data);
const get = (n: string, p = "", t = "") => { const m = findPlayer(f, n, p, t); return m && "player" in m ? m.player : null; };

describe("season stats", () => {
  test("files load, Rams use one code, schedule and byes line up", () => { assert.equal(data.throughWeek, 16); assert.equal(Object.keys(data.schedule[17]).length, 32); assert.ok(data.schedule[17].LAR && !data.schedule[17].LA); const p = get("Ja'Marr Chase")!; assert.equal(weekStatus({ ...data, schedule: { 17: { BUF: "MIA" } } }, p, 17), "bye"); });
  test("a changed file is refused, not misread", () => { assert.throws(() => buildNfl({ stats: "a,b\n1,2", games: file("games"), rosters: file("rosters-2026"), injuries: null }, 2026, ""), /has changed/); });
  test("names: exact, initials, suffixes, misreads, unknown", () => {
    assert.equal(get("J. Chase", "WR", "CIN")?.name, "Ja'Marr Chase"); assert.equal(get("Kenneth Walker", "RB")?.name, "Kenneth Walker III"); assert.equal(get("Jahrnyr Gibbs", "RB", "DET")?.name, "Jahmyr Gibbs"); assert.equal(get("Testy McPass"), null); assert.equal(get("J. Chase", "QB", "BUF"), null);
    const m = findPlayer(f, "B. Robinson", "RB", "ATL"); assert.ok(m && "player" in m); assert.equal(m.player.name, "Bijan Robinson"); assert.equal(m.other?.name, "Brian Robinson");
    const r = matchRows(f, [blankRow({ name: "Justin Jeferson", position: "WR", slot: "WR" }), blankRow({ name: "Nobody Here", position: "WR" })]); assert.equal(r[0].name, "Justin Jefferson"); assert.match(r[0].note!, /Read as/); assert.match(r[1].note!, /Not found/);
  });
  test("messy screen text finds players and ignores the rest", () => {
    const s = scanText(f, "9:41 5G 82%\nMy Squad\nQB @ Josh Allen 22.4\nQB - BUF vs MIA\nFLEX © Amon-Ra St. Brown 17.5\nWR - DET\nBench\nWR Zay Flowers 13.0\nBAL", blankRow); assert.equal(s.twoTeams, false);
    assert.deepEqual(s.rows.map((r) => [r.name, r.slot]), [["Josh Allen", "QB"], ["Amon-Ra St. Brown", "FLEX"], ["Zay Flowers", "BN"]]);
    const two = scanText(f, "J. Allen QB J. Burrow\nBUF QB 22 CIN QB 14\nJ. Gibbs RB D. Henry\nDET RB 19 BAL RB 14\nJ. Chase WR J. Jefferson\nCIN WR 18 MIN WR 12", blankRow); assert.equal(two.twoTeams, true); assert.deepEqual(two.rows.filter((r) => r.col).map((r) => r.name), ["Joe Burrow", "Derrick Henry", "Justin Jefferson"]);
    assert.equal(mergeScans([scanText(f, "Josh Allen BUF", blankRow), scanText(f, "Josh Allen BUF\nCeeDee Lamb DAL", blankRow)]).rows.length, 2); assert.equal(scanText(f, "Loading\nSettings\nTrade Block", blankRow).rows.length, 0);
  });
  test("several pictures join without repeats, onto the right team", () => {
    const scan = (x: string) => scanText(f, x, blankRow); const names = (r: { name: string }[] | null) => (r ?? []).map((x) => x.name); const none = { rows: [], rest: null };
    const top = scan("QB Josh Allen BUF\nWR CeeDee Lamb DAL\nWR Zay Flowers BAL"); const low = scan("WR CeeDee Lamb DAL\nBN Zay Flowers BAL\nBN Tony Pollard TEN");
    const one = joinScan(joinScan(none, top), low); assert.deepEqual(names(one.rows), ["Josh Allen", "CeeDee Lamb", "Zay Flowers", "Tony Pollard"]); assert.equal(one.rest, null); assert.equal(one.rows[2].slot, "BN");
    assert.deepEqual(names(joinScan(one, low).rows), names(one.rows));
    const duel = scan("J. Allen QB J. Burrow\nBUF QB 22 CIN QB 14\nJ. Gibbs RB D. Henry\nDET RB 19 BAL RB 14\nJ. Chase WR J. Jefferson\nCIN WR 18 MIN WR 12"); assert.ok(duel.twoTeams);
    const both = joinScan(none, duel); assert.deepEqual(names(both.rest), ["Joe Burrow", "Derrick Henry", "Justin Jefferson"]);
    const theirs = joinScan(both, scan("RB Derrick Henry BAL\nBN Malik Nabers NYG")); assert.ok(names(theirs.rest).includes("Malik Nabers")); assert.equal(theirs.rows.length, 3);
    const late = joinScan(joinScan(none, scan("QB Joe Burrow CIN\nBN Malik Nabers NYG")), duel); assert.ok(names(late.rows).includes("Justin Jefferson")); assert.ok(names(late.rest).includes("Josh Allen"));
    assert.equal(names(joinScan(both, duel, true).rows)[0], "Josh Allen");
  });
  test("estimates use only earlier games and need three", () => {
    const p = get("Ja'Marr Chase")!; const e = estimateWeek(data, p, "x", 10, "2026-12-29T18:00:00Z"); assert.ok(e.ok); const cut = { ...data, games: { ...data.games, [p.id]: data.games[p.id].filter((g) => g.week < 10) } }; assert.deepEqual(estimateWeek(cut, p, "x", 10, "2026-12-29T18:00:00Z"), e);
    assert.equal(estimateWeek(data, p, "x", 2, "").ok, false); assert.equal(weekLine(data, p.id, 16)!.recYds, 30); assert.equal(recentTotals(data, p.id, getStat("recYds"), 17, 1)![0], 30); assert.equal(recentTotals(data, p.id, getStat("longRec"), 17), null);
  });
  test("estimates hold up on 2026 games they never saw", () => {
    for (const [pos, c] of [["WR", "recYds"], ["RB", "rushYds"], ["TE", "recYds"], ["QB", "passYds"], ["WR", "rec"]] as [("WR" | "RB" | "TE" | "QB"), Component][]) {
      const z: number[] = [];
      for (const p of data.players.filter((x) => x.position === pos)) for (const g of data.games[p.id] ?? []) {
        const e = estimateWeek(data, p, "x", g.week, ""); if (!e.ok) continue; const v = e.projection.comps[c]!; if (v.mean < (c === "passYds" ? 180 : c === "rec" ? 3 : 35)) continue; z.push((g.line[c]! - v.mean) / (v.sd ?? Math.sqrt(v.mean)));
      }
      const m = z.reduce((a, b) => a + b, 0) / z.length; const sd = Math.sqrt(z.reduce((a, b) => a + (b - m) ** 2, 0) / z.length); assert.ok(z.length > 100 && Math.abs(m) < 0.25 && sd > 0.8 && sd < 1.2, `${pos} ${c} n=${z.length} mean=${m.toFixed(2)} sd=${sd.toFixed(2)}`);
    }
    assert.ok(FIT.WR!.recYds);
  });
});

describe("filling in and reaching", () => {
  test("typed numbers are never replaced", async () => {
    Object.assign(globalThis, { window: { addEventListener() {}, localStorage: null }, document: { addEventListener() {} } }); const { fill } = await import("../src/state/autofill.ts");
    const s: AppState = emptyState(); for (const [id, name] of [["a", "Ja'Marr Chase"], ["b", "Justin Jefferson"], ["c", "Nobody Here"]]) s.players[id] = { id, name, position: "WR", team: "", demo: false };
    s.rosters = [{ id: "r", name: "R", owner: "Me", league: "", season: 2026, week: 17, scoring: "ppr", slots: ["a", "b", "c"].map((playerId) => ({ playerId, slot: "WR" })), importedAt: data.fetchedAt, source: "manual", demo: false, link: null }];
    s.projections["b|2026|17"] = { playerId: "b", season: 2026, week: 17, opp: "", status: "active", origin: "manual", updatedAt: data.fetchedAt, comps: { recYds: { mean: 99, sd: 30, sdAssumed: false } } };
    const r = fill(s, f); assert.equal(r.state.projections["a|2026|17"].origin, "stats"); assert.equal(r.state.projections["a|2026|17"].opp, "BAL"); assert.equal(r.state.projections["b|2026|17"].comps.recYds!.mean, 99); assert.match(r.missing.c, /isn't in this season/);
  });
  test("chance of reaching a total falls as the total rises", () => { const p = pl("a", { recYds: [70, 40] }); const s = getStat("recYds"); const v = ["-50", "40", "70", "100", "400"].map((x) => reachChance(p, s, null, dec(x))!); for (let i = 1; i < v.length; i++) assert.ok(v[i] < v[i - 1]); assert.ok(v[0] > 0.99); assert.equal(reachChance(p, getStat("passYds"), null, dec("1")), null); });
  test("only known stats files can be passed through", () => { assert.match(source("stats-2026.csv.gz")!, /stats_player_week_2026/); for (const n of ["../x", "stats-1999.csv.gz", "secrets.csv.gz", "stats-2026.csv.gz/../x"]) assert.equal(source(n), null); });
});
