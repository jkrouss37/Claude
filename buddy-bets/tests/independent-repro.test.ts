/*
 * Independent audit of 54de579d. Run from buddy-bets:
 * node --test --test-reporter=spec tests/independent-repro.test.ts
 * These tests assert desired behavior and are intentionally red on the audited release.
 * Uses made-up players, in-memory DB, and a simulated feed only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createChallenge } from "../src/domain/challenge.ts";
import { fromBet, mergeBets, toTerms } from "../src/domain/remote.ts";
import type { FeedGame } from "../src/domain/grade.ts";
import { server } from "./server.ts";

const H = 3600e3;
const D = H * 24;
const G = "2026_17_AAA_BBB";
const p = { id: "player-a", name: "Player A", position: "WR" as const, team: "AAA", projected: 50 };
const q = { id: "player-b", name: "Player B", position: "WR" as const, team: "BBB", projected: 50 };
const auto = { v: 1, players: { [p.id]: { nfl: "00-0000001", game: G }, [q.id]: { nfl: "00-0000002", game: G } } };
const game = (kick: number, at: number, yards?: [number, number]): FeedGame => ({
  id: G, season: 2026, week: 17, type: "REG", away: "AAA", home: "BBB", kickoff: new Date(kick).toISOString(),
  asOf: new Date(at).toISOString(), status: yards ? "final" : "scheduled", complete: !!yards,
  players: yards ? { "00-0000001": { n: p.name, p: p.position, t: p.team, s: { recYds: yards[0] } },
    "00-0000002": { n: q.name, p: q.position, t: q.team, s: { recYds: yards[1] } } } : {},
});
const at = async <T>(n: number, fn: () => Promise<T>): Promise<T> => {
  const orig = Date.now;
  try { Date.now = () => n; return await fn(); } finally { Date.now = orig; }
};
async function fixture() {
  const now = Date.now(), kick = now + H;
  const s = server(), a = await s.user("Jordan"), b = await s.user("Sam", (await a.ok("sync")).me.invite);
  const c = createChallenge({ season: 2026, week: 17, statId: "recYds", scoring: null, sideA: [p], sideB: [q],
    nameA: "Jordan", nameB: "Sam", line: "0", points: 10, snapshot: null, demo: false });
  const terms = toTerms(c, "Jordan", "Sam", "A");
  const publish = (when: number, yards?: [number, number]) => at(when, async () => {
    assert.equal((await s.feed(game(kick, when, yards))).status, 200);
  });
  const send = (mapping: object | null = auto) => a.ok("send", { to: b.id, side: "A", terms, ...(mapping ? { auto: mapping } : {}) });
  const bet = async (id: string) => (await a.ok("sync", { since: 0 })).bets.find((x: any) => x.id === id);
  return { now, kick, s, a, b, terms, publish, send, bet };
}

test("BB-AUDIT-01 final result cannot be overwritten by a second post-window correction", async () => {
  const x = await fixture();
  await x.publish(x.now);
  const offer = await x.send();
  assert.equal(offer.auto, true);
  await x.b.ok("act", { id: offer.id, rev: 1, action: "accept" });
  await x.publish(x.kick + 4 * H, [100, 90]);
  const late = x.kick + 16 * D;
  await x.publish(late, [100, 90]);
  assert.equal((await x.bet(offer.id)).track.state, "final");
  await x.publish(late + 1000, [100, 101]);
  let b = await x.bet(offer.id);
  assert.equal(b.track.state, "review");
  assert.equal(fromBet(b, x.a.id)?.result?.outcome, "A");
  await x.publish(late + 2000, [100, 102]);
  b = await x.bet(offer.id);
  assert.equal(fromBet(b, x.a.id)?.result?.outcome, "A",
    `Final A was changed to ${fromBet(b, x.a.id)?.result?.outcome}, track=${b.track.state}, without confirmation`);
  assert.equal(b.track.state, "review");
  assert.equal((await x.a.ok("ledger", { id: offer.id })).entries.length, 1);
});

test("BB-AUDIT-02 a known completed game cannot become an unlocked manual offer", async () => {
  const x = await fixture();
  await x.publish(x.kick + 4 * H, [100, 90]);
  const status = await at(x.kick + 5 * H, async () => {
    const out = await x.a.ask("send", { to: x.b.id, side: "A", terms: x.terms, auto });
    if (out.status !== 200) return out.status;
    assert.equal(out.body.auto, false);
    const r = await x.b.ask("act", { id: out.body.id, rev: 1, action: "accept" });
    return r.status;
  });
  assert.ok(status === 400 || status === 409, `Expected a closed offer; actual HTTP ${status}`);
});

test("BB-AUDIT-03 invalid result lines cannot settle a shared challenge", async () => {
  const x = await fixture();
  const offer = await x.send(null);
  await x.b.ok("act", { id: offer.id, rev: 1, action: "accept" });
  const proposal = await x.a.ask("act", { id: offer.id, rev: 2, action: "propose", data: { kind: "result", lines: {}, source: "TV", reason: "" } });
  if (proposal.status === 400 || proposal.status === 409) return;
  assert.equal(proposal.status, 200);
  const confirm = await x.b.ask("act", { id: offer.id, rev: 3, action: "confirm" });
  const b = await x.bet(offer.id);
  const ledger = await x.a.ok("ledger", { id: offer.id });
  assert.notEqual(b.state, "settled", `HTTP ${confirm.status}, state=${b.state}, outcome=${ledger.entries[0]?.outcome}, client=${fromBet(b, x.a.id)}`);
  assert.equal(ledger.entries.length, 0);
});

test("BB-AUDIT-04 full sync retains all shared challenges beyond the 500-row page", async () => {
  const x = await fixture();
  // Seed history directly to model an active account over time, without rate-limit abuse.
  const base = x.now - D;
  for (let i = 0; i < 501; i++) {
    await x.s.db.prepare("INSERT INTO bets (id,sender,receiver,side,state,terms,proposal,result,log,rev,created,updated) VALUES (?1,?2,?3,'A','cancelled',?4,NULL,NULL,'[]',1,?5,?5)")
      .bind(`history-${i}`, x.a.id, x.b.id, JSON.stringify(x.terms), base + i).run();
  }
  const full = await x.a.ok("sync", { since: 0 });
  const again = await x.a.ok("sync", { since: full.now - 5000 });
  const prior = (await x.s.db.prepare("SELECT COUNT(*) AS n FROM bets").first())!.n;
  const received = new Set([...full.bets, ...again.bets].map((b: any) => b.id));
  const old = { ...full.bets.at(-1), id: "history-0" };
  const merged = mergeBets([fromBet(old, x.a.id)!], full.bets.map((b: any) => fromBet(b, x.a.id)!).filter(Boolean), true);
  assert.equal(received.size, prior, `server has ${prior}, full+delta has ${received.size}, old cached challenge retained=${merged.some(b => b.id === "net-history-0")}`);
});

test("BB-AUDIT-05 failed game download does not block healthy game files", async () => {
  const x = await fixture();
  const first = { ...game(x.kick, x.now), id: "2026_17_CCC_DDD", away: "CCC", home: "DDD" };
  const second = game(x.kick, x.now);
  const hash = async (g: FeedGame) => {
    const { asOf: _, ...body } = g;
    const raw = JSON.stringify(body);
    return { raw, h: [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)))].map(b => b.toString(16).padStart(2, "0")).join("").slice(0,24) };
  };
  const f = await hash(first), g = await hash(second);
  Object.assign(x.s.env, { statsUrl: "https://files.test", fetch: async (u: string) => {
    if (u.endsWith("index.json")) return new Response(JSON.stringify({ v: 1, at: new Date(x.now).toISOString(), source: "fixture", games: { [first.id]: f.h, [second.id]: g.h } }));
    if (u.endsWith(`${first.id}.json`)) return new Response("", { status: 503 });
    return new Response(g.raw);
  } });
  for (let i = 0; i < 6; i++) await x.s.tick(x.now + i * 300000);
  const row = await x.s.db.prepare("SELECT id FROM games WHERE id = ?1").bind(second.id).first();
  assert.ok(row, "Healthy second game was never ingested in six cron ticks because the first game returns 503");
});
