import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { resetSleeper } from "../hosting/sleeper.js";
import { buildNfl, makeFinder } from "../src/domain/nfl.ts";
import { mergeLineup, mustAsk, readLeagues, readLineup, readTeams, readUser, syncEvery } from "../src/domain/sleeper.ts";
import type { TeamLink } from "../src/domain/types.ts";
import { server } from "./server.ts";

const gz = (n: string) => gunzipSync(readFileSync(new URL(`./fixtures/nfl/${n}.csv.gz`, import.meta.url))).toString();
const f = makeFinder(buildNfl({ stats: gz("stats-2026"), games: gz("games"), rosters: gz("rosters-2026"), injuries: null }, 2026, "2026-12-29T00:00:00Z"));
const js = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/sleeper/${n}.json`, import.meta.url), "utf8"));
const L = "league_900000000000000001";
const [league, rosters, users] = [js(L), js(`${L}_rosters`), js(`${L}_users`)];
const name = (x: ReturnType<typeof readLineup>, id: string) => x.players.find((p) => p.id === id)?.name;
const changed = (g: (r: any) => void) => { const c = structuredClone(rosters); g(c[0]); return c; };

describe("reading a Sleeper league", () => {
  test("people, leagues and teams, with co-managers and unowned teams", () => {
    assert.deepEqual(readUser(js("user_testmanager")), { id: "100000000000000001", name: "TestManager" }); assert.equal(readUser(null), null); assert.equal(readLeagues(js("user_100000000000000001_leagues_nfl_2026"))[0].name, "Fixture League"); assert.deepEqual(readLeagues(null), []);
    const t = readTeams(rosters, users, "100000000000000001"); assert.deepEqual(t.map((x) => [x.name, x.mine]), [["Fixture Falcons", true], ["Team OtherManager", true], ["Team 3", false]]); assert.equal(t[2].owner, "No manager"); assert.throws(() => readTeams([], users, "1"), /didn't send/);
  });
  test("lineup order, an empty slot, reserve, defense, scoring and an unknown player", () => {
    const x = readLineup(league, rosters, "1", f);
    assert.deepEqual(x.slots.map((s) => [name(x, s.playerId), s.slot]), [["Josh Allen", "QB"], ["James Cook", "RB"], ["Ja'Marr Chase", "WR"], ["CeeDee Lamb", "WR"], ["Trey McBride", "TE"], ["Brandon Aubrey", "K"], ["DET defense", "DST"], ["Puka Nacua", "BN"], ["Derrick Henry", "IR"]]);
    assert.equal(x.empty, 1); assert.deepEqual(x.unknown, [{ id: "999999", slot: "BN" }]); assert.equal(x.scoring, "half"); assert.deepEqual(x.differs, ["6 per passing TD"]); assert.throws(() => readLineup(league, rosters, "3", f), /no players/); assert.throws(() => readLineup(league, null, "1", f), /isn't in the league/);
  });
  test("a trade, a bench move and a pickup arrive; changes made here stay", () => {
    const old = readLineup(league, rosters, "1", f); const id = (n: string) => old.players.find((p) => p.name === n)!.id;
    const now = readLineup(league, changed((r) => { r.players = r.players.filter((p: string) => p !== "6786").concat("7547"); r.starters[3] = "9493"; }), "1", f);
    const plain = mergeLineup({ slots: old.slots }, old.slots, now, String); assert.deepEqual(plain.changes, ["Added Amon-Ra St. Brown", "Dropped p:ceedeelamb:wr", "Started Puka Nacua"]); assert.equal(plain.kept.length, 0);
    const mine = old.slots.filter((s) => s.playerId !== id("Derrick Henry")).map((s) => (s.playerId === id("James Cook") ? { ...s, slot: "BN" } : s)).concat({ playerId: "p:handadded:wr", slot: "WR" });
    const m = mergeLineup({ slots: mine }, old.slots, now, String); const at = (p: string) => m.slots.find((s) => s.playerId === p)?.slot;
    assert.equal(at(id("James Cook")), "BN"); assert.equal(at(id("Derrick Henry")), undefined); assert.equal(at("p:handadded:wr"), "WR"); assert.equal(at(id("Puka Nacua")), "WR"); assert.equal(m.kept.length, 3);
  });
  test("a new season, a new manager or a missing team waits for a person", () => {
    const link = { season: 2026, rosterId: "1", ownerId: "100000000000000001" } as TeamLink; assert.equal(mustAsk(link, league, rosters), ""); assert.match(mustAsk(link, { ...league, season: "2027" }, rosters), /new season/); assert.match(mustAsk(link, league, changed((r) => { r.owner_id = "5"; })), /new manager/); assert.match(mustAsk(link, null, rosters), /no longer/); assert.match(mustAsk({ ...link, rosterId: "9" }, league, rosters), /isn't in the league/);
  });
  test("refresh pace", () => { const k = ["2027-01-03T18:00:00Z"]; assert.equal(syncEvery(k, Date.parse("2027-01-03T16:00:00Z")), 900000); assert.equal(syncEvery(k, Date.parse("2027-01-02T16:00:00Z")), 21600000); });
});

describe("the Sleeper door", () => {
  test("fixed addresses only, one lookup shared, slowing down, errors", async () => {
    resetSleeper(); const urls: string[] = []; let reply = () => new Response(JSON.stringify(rosters));
    const s = server({ fetch: async (u: string) => { urls.push(u); return reply(); } }); const a = await s.user("Ann"); const b = await s.user("Ben");
    await Promise.all([a.ok("sleeper", { what: "rosters", league: "123" }), b.ok("sleeper", { what: "rosters", league: "123" })]); assert.deepEqual(urls, ["https://api.sleeper.app/v1/league/123/rosters"]);
    for (const bad of [{ what: "user", name: "../players/nfl" }, { what: "rosters", league: "1/../2" }, { what: "constructor" }, { what: "players" }]) assert.equal((await a.ask("sleeper", bad)).status, 400);
    assert.equal((await s.call("sleeper", { what: "league", league: "1" })).status, 401);
    reply = () => new Response("oops <html>"); assert.equal((await a.ask("sleeper", { what: "league", league: "7" })).status, 502); reply = () => new Response("", { status: 429 }); assert.equal((await a.ask("sleeper", { what: "league", league: "8" })).status, 429); const n = urls.length; assert.equal((await a.ask("sleeper", { what: "league", league: "9" })).status, 429); assert.equal(urls.length, n, "it waits before asking again"); resetSleeper();
  });
});
