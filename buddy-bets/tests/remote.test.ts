import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createChallenge, exportChallenge, importChallenge, open } from "../src/domain/challenge.ts";
import { type Bet, fromBet, mergeBets, needsMe, proposalText, toTerms } from "../src/domain/remote.ts";
import { headToHead, standings } from "../src/domain/results.ts";
import { appState, type Challenge, emptyState } from "../src/domain/types.ts";

const who = (id: string) => ({ id, name: `Player ${id}`, position: "WR" as const, team: "NVA", projected: 50 });
const local = open(createChallenge({ season: 2026, week: 16, statId: "recYds", scoring: null, sideA: [who("a")], sideB: [who("b")], nameA: "You", nameB: "Friend", line: "29.5", points: 10, snapshot: null, demo: false }));
const lines = (a: string, b: string) => ({ a: { comps: { recYds: a }, total: null }, b: { comps: { recYds: b }, total: null } });
const bet = (m: Partial<Bet> = {}): Bet => ({ id: "x1", sender: "me", receiver: "sam", senderName: "Jordan", receiverName: "Sam", side: "A", state: "sent", rev: 1, created: 1e12, updated: 1e12, terms: JSON.parse(JSON.stringify(toTerms(local, "Jordan", "Sam", "A"))), proposal: null, result: null, log: [{ at: 1e12, by: "Jordan", type: "sent" }], ...m });
const offer = (a: string, b: string, by = "sam") => ({ kind: "result" as const, by, at: 1e12, lines: lines(a, b), source: "Box", reason: "" });

describe("shared challenges on the device", () => {
  test("both people see the same thing from their own side", () => { const a = fromBet(bet(), "me")!; const b = fromBet(bet(), "sam")!; assert.deepEqual([a.nameA, a.nameB, a.remote!.mine, a.remote!.buddy], ["Jordan", "Sam", "A", "Sam"]); assert.deepEqual([b.nameA, b.remote!.mine, b.remote!.buddy], ["Jordan", "B", "Jordan"]); assert.equal(needsMe(a), false); assert.equal(needsMe(b), true); const c = fromBet(bet({ side: "B" }), "me")!; assert.deepEqual([c.nameA, c.nameB], ["Sam", "Jordan"]); });
  test("a proposed result waits, a confirmed one counts for both", () => {
    const p = fromBet(bet({ state: "accepted", proposal: offer("60", "89") }), "me")!; assert.equal(p.status, "accepted"); assert.ok(needsMe(p)); assert.match(proposalText(p), /60 to 89\. Jordan wins/);
    const s = bet({ state: "settled", result: offer("60", "89") }); const [a, b] = [fromBet(s, "me")!, fromBet(s, "sam")!]; assert.equal(headToHead([a], "sam").win, 1); assert.equal(headToHead([b], "me").loss, 1); assert.equal(headToHead([a], "sam").myPoints, headToHead([b], "me").theirPoints); assert.equal(standings([a])[0].name, "Jordan");
    const old = fromBet(bet({ state: "settled", result: offer("60", "89"), proposal: offer("60", "95") }), "me")!; assert.equal(old.result!.outcome, "A"); assert.ok(needsMe(old));
  });
  test("tampered contents are dropped", () => {
    const t = bet().terms as Record<string, unknown>; for (const m of [{ line: "lots" }, { statId: "vibes" }, { sideB: t.sideA }, { sideA: [] }, { points: -5 }, { nameA: 5, sideA: "x" }]) { assert.equal(fromBet(bet({ terms: { ...t, ...m } }), "sam"), null, JSON.stringify(m)); }
    assert.equal(fromBet(bet({ terms: null }), "sam"), null); const old = fromBet(bet({ state: "settled", result: offer("", "89") }), "me")!; assert.deepEqual([old.status, old.result, old.remote!.state], ["accepted", null, "accepted"], "an unusable old result leaves the accepted challenge in place"); assert.equal(fromBet(bet({ state: "accepted", proposal: offer("x", "89") }), "me")!.remote!.proposal, null);
    const evil = fromBet(bet({ terms: { ...t, title: "<img src=x>\u202e", status: "settled", nameA: "Someone else" } }), "sam")!; assert.equal(evil.status, "open"); assert.equal(evil.nameA, "Jordan"); assert.ok(!evil.title.includes("\u202e"));
  });
  test("offers nobody took don't count", () => { const d = fromBet(bet({ state: "declined" }), "me")!; assert.equal(d.status, "void"); assert.equal(standings([d]).length, 0); });
  test("merging keeps local challenges and replaces shared ones", () => { const a = fromBet(bet(), "me")!; const b = fromBet(bet({ state: "accepted", rev: 2 }), "me")!; const one = mergeBets([local], [a], true); assert.deepEqual(one.map((c: Challenge) => c.id), ["net-x1", local.id]); const two = mergeBets(one, [b], false); assert.equal(two.length, 2); assert.equal(two[0].status, "accepted"); assert.deepEqual(mergeBets(two, [], false), two); assert.deepEqual(mergeBets(two, [], true), [local]); });
  test("saves with older data, and an exported copy isn't shared", () => { const s = { ...emptyState(), challenges: [{ ...local, remote: undefined }] }; assert.equal(appState(JSON.parse(JSON.stringify(s))).challenges[0].remote, null); assert.equal(importChallenge(exportChallenge(fromBet(bet(), "me")!)).remote, null); });
});
