import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Candidate, currentWeek, type DayRow, gameDay, latestById, pairKey, rankSuggestions } from "../src/domain/gameday.ts";
import type { Challenge } from "../src/domain/types.ts";

const row = (id: string, p: Partial<DayRow> = {}): DayRow => ({ id, rev: 1, season: 2026, week: 17, demo: false, participants: ["a", "b"], status: "open", awaiting: "a", lockAt: 3000, statUpdatedAt: NaN, updatedAt: 0, outcome: null, winnerId: null, viewerPoints: 0, review: false, corrected: false, c: {} as Challenge, ...p });
const day = (rows: DayRow[]) => gameDay(rows, { viewerId: "a", season: 2026, now: 2000, staleMs: 100 });
describe("game day", () => {
  test("only the newest revision counts, so a correction flips the record once", () => { assert.deepEqual(day([row("x", { status: "final", outcome: "win", winnerId: "a", viewerPoints: 10 }), row("x", { rev: 2, status: "final", outcome: "win", winnerId: "b", viewerPoints: -10 })]).record, { wins: 0, losses: 1, pushes: 0, points: -10 }); assert.equal(latestById([row("x", { rev: 2 }), row("x")])[0].rev, 2); });
  test("outsiders, samples, other seasons and expired offers are left out", () => { assert.deepEqual(day([row("one"), row("late", { lockAt: 2000 }), row("demo", { demo: true }), row("out", { participants: ["c", "d"] }), row("old", { season: 2025 })]).actions.map((x) => x.id), ["one"]); });
  test("freshness, counts and order", () => { const r = day([row("p", { status: "in_play", statUpdatedAt: 1800 }), row("f", { status: "awaiting_stats", statUpdatedAt: 1960 }), row("s", { status: "accepted" }), row("n", { lockAt: NaN }), row("x", { lockAt: 2500 })]); assert.equal(r.activeCount, 3); assert.deepEqual(r.progress.map((x) => [x.id, x.stale]), [["f", false], ["p", true]]); assert.deepEqual(r.actions.map((x) => x.id), ["x", "n"]); });
  test("void and provisional results stay out of the record", () => { const r = day([row("p", { status: "provisional", winnerId: "a", outcome: "win", viewerPoints: 10 }), row("v", { status: "void" }), row("z", { status: "final", outcome: "push" })]); assert.deepEqual(r.record, { wins: 0, losses: 0, pushes: 1, points: 0 }); assert.equal(r.recent.length, 3); });
  test("the current week comes from kickoffs, and the off-season says so", () => { const slate = [{ week: 16, kickoff: "2026-12-29T01:15:00Z" }, { week: 17, kickoff: "2027-01-01T01:15:00Z" }]; assert.equal(currentWeek(slate, Date.parse("2026-12-29T03:00:00Z"))!.week, 16); assert.equal(currentWeek(slate, Date.parse("2026-12-30T00:00:00Z"))!.week, 17); assert.equal(currentWeek(slate, Date.parse("2027-02-01T00:00:00Z")), null); });
});
describe("quick challenge order", () => {
  const m = (p: Partial<Candidate> = {}): Candidate => ({ buddyId: "b", eligible: true, season: 2026, week: 17, stat: "recYds", scoring: "ppr", sideA: ["p1"], sideB: ["p2"], lockAt: 3000, pricedAt: 1500, lineA: 29.5, pA: 0.5, pB: 0.5, pPush: 0, confidence: "medium", ...p });
  const o = { buddyId: "b", now: 2000, maxAgeMs: 2000 };
  test("the same pairing turned round is one suggestion, and better evidence wins", () => { const r = rankSuggestions([m(), m({ sideA: ["p2"], sideB: ["p1"], lineA: -29.5, confidence: "high" }), m({ stat: "rushYds", sideA: ["p3", "p4"], sideB: ["p5"] })], o); assert.deepEqual([r.length, r[0].lineA], [2, -29.5]); });
  test("ineligible, wrong buddy, locked, stale, repeated player and broken odds are dropped", () => { assert.deepEqual(rankSuggestions([m({ eligible: false }), m({ buddyId: "c" }), m({ lockAt: 1999 }), m({ pricedAt: -1 }), m({ pricedAt: 2001 }), m({ sideA: ["p1", "p2"] }), m({ pA: NaN }), m({ pA: 1, pB: 1 })], o), []); });
  test("offers already out are left out, either way round", () => { assert.deepEqual(rankSuggestions([m()], { ...o, existingKeys: [pairKey(m({ sideA: ["p2"], sideB: ["p1"] }))] }), []); });
  test("variety: one player doesn't fill the list", () => { const r = rankSuggestions([m(), m({ sideB: ["p3"] }), m({ sideB: ["p4"] }), m({ sideA: ["p8"], sideB: ["p9"], stat: "rushYds", pA: 0.45, pB: 0.55 })], { ...o, limit: 2 }); assert.equal(r[1].stat, "rushYds"); });
});
