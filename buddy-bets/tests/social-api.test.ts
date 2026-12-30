import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { api, LIMITS } from "../hosting/api.js";
import { createChallenge } from "../src/domain/challenge.ts";
import { localDb } from "../scripts/local-db.mjs";

const who = (n: string, t: string) => ({ id: `${n}-wr`, name: `Player ${n.toUpperCase()}`, position: "WR", team: t, projected: null });
/** A complete made-up challenge, and complete final stats for it. */
const T = (line = "3") => ({ ...createChallenge({ season: 2026, week: 17, statId: "recYds", scoring: null, sideA: [who("x", "AAA")], sideB: [who("y", "BBB")] as never, nameA: "Jordan", nameB: "Sam", line, points: 10, snapshot: null, demo: false } as never), remote: undefined });
const L = (x: number) => ({ "x-wr": { total: null, comps: { recYds: String(x) } }, "y-wr": { total: null, comps: { recYds: "50" } } });

type Body = Record<string, unknown>;
interface Me { id: string; name: string; token: string; recovery: string }
const site = () => {
  const db = localDb();
  const call = async (name: string, body: Body = {}, token = "", ip = "1.1.1.1") => {
    const r = await api(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }), db, name);
    return { status: r.status, body: (await r.json()) as Record<string, never> & { error?: string } };
  };
  const join = async (name: string, invite?: string, ip = name) => { const r = await call("signup", { name, invite }, "", ip); assert.equal(r.status, 200, r.body.error ?? ""); return r.body as unknown as Me; };
  const sync = async (m: Me, since = 0) => (await call("sync", { since }, m.token)).body as unknown as { me: { invite: string }; buddies: { id: string; name: string }[]; asks: { id: string; name: string; mine: boolean }[]; bets: { id: string; state: string; rev: number; proposal: Body | null; result: Body | null; log: Body[]; terms: Body }[]; now: number };
  return { db, call, join, sync };
};
const pairUp = async () => { const s = site(); const a = await s.join("Jordan"); const b = await s.join("Sam", (await s.sync(a)).me.invite); return { ...s, a, b }; };

describe("usernames", () => {
  test("rules, uniqueness and reserved names", async () => { const s = site(); await s.join("Jordan"); for (const [n, code] of [["jordan", 409], ["ab", 400], ["has space", 400], ["<b>x</b>", 400], ["admin", 409], ["x".repeat(21), 400]] as const) assert.equal((await s.call("signup", { name: n }, "", n)).status, code, n); });
  test("recovery works, wrong codes don't, secrets are stored hashed", async () => {
    const s = site(); const a = await s.join("Jordan"); assert.equal((await s.call("recover", { name: "Jordan", recovery: "wrong-code" })).status, 403); const r = await s.call("recover", { name: " JORDAN ", recovery: a.recovery.toUpperCase() }); assert.equal(r.status, 200); assert.equal((await s.call("sync", {}, (r.body as unknown as Me).token)).status, 200);
    const dump = JSON.stringify([(await s.db.prepare("SELECT * FROM users").bind().all()).results, (await s.db.prepare("SELECT * FROM sessions").bind().all()).results, (await s.db.prepare("SELECT * FROM limits").bind().all()).results]); assert.ok(!dump.includes(a.token) && !dump.includes(a.recovery.replace(/-/g, "")) && !dump.includes("1.1.1.1"));
    const n = (await s.call("recovery", {}, a.token)).body as unknown as { recovery: string }; assert.equal((await s.call("recover", { name: "Jordan", recovery: a.recovery })).status, 403); assert.equal((await s.call("recover", { name: "Jordan", recovery: n.recovery })).status, 200);
  });
  test("sign-ups and guesses are limited", async () => { const s = site(); for (let i = 0; i < LIMITS.signupsPerIp; i++) await s.join(`user${i}`, undefined, "same"); assert.equal((await s.call("signup", { name: "onemore" }, "", "same")).status, 429); let last = 0; for (let i = 0; i <= LIMITS.triesPerIp; i++) last = (await s.call("recover", { name: "user1", recovery: "nope" }, "", "same")).status; assert.equal(last, 429); });
  test("bad requests and sessions are refused", async () => { const s = site(); for (const n of ["sync", "send", "act"]) assert.equal((await s.call(n)).status, 401); assert.equal((await s.call("constructor")).status, 404); assert.equal((await api(new Request("http://x/"), s.db, "sync")).status, 405); const a = await s.join("Jordan"); await s.call("signout", {}, a.token); assert.equal((await s.call("sync", {}, a.token)).status, 401); });
});

describe("linking", () => {
  test("an invite links both people; a reset link stops working", async () => { const { sync, a, b, call } = await pairUp(); assert.equal((await sync(a)).buddies[0].name, "Sam"); assert.equal((await sync(b)).buddies[0].name, "Jordan"); const old = (await sync(a)).me.invite; assert.equal((await call("peek", { code: old })).status, 200); await call("invite", {}, a.token); assert.equal((await call("peek", { code: old })).status, 404); assert.equal((await call("link", { code: (await sync(a)).me.invite }, a.token)).status, 400); });
  test("a username request needs a yes from the other person", async () => {
    const s = site(); const a = await s.join("Jordan"); const b = await s.join("Sam"); assert.equal((await s.call("ask", { name: "sam" }, a.token)).status, 200); assert.equal((await s.sync(a)).buddies.length, 0); assert.equal((await s.call("answer", { id: b.id, yes: true }, a.token)).status, 409); assert.deepEqual((await s.sync(b)).asks.map((x) => [x.name, x.mine]), [["Jordan", false]]);
    assert.equal((await s.call("send", { to: b.id, side: "A", terms: T() }, a.token)).status, 403); await s.call("answer", { id: a.id, yes: true }, b.token); assert.equal((await s.sync(a)).buddies.length, 1); assert.equal((await s.call("ask", { name: "ghost" }, a.token)).status, 404);
  });
  test("asking back is a yes, and no removes the request", async () => { const s = site(); const a = await s.join("Jordan"); const b = await s.join("Sam"); const c = await s.join("Lee"); await s.call("ask", { name: "Sam" }, a.token); await s.call("ask", { name: "Jordan" }, b.token); assert.equal((await s.sync(a)).buddies.length, 1); await s.call("ask", { name: "Jordan" }, c.token); await s.call("answer", { id: c.id, yes: false }, a.token); assert.equal((await s.sync(c)).asks.length, 0); });
});

describe("shared challenges", () => {
  test("send, accept, agree on a result, correct it", async () => {
    const { a, b, call, sync } = await pairUp(); assert.equal((await call("send", { to: b.id, side: "A", terms: T() }, a.token)).status, 200);
    const get = async (m: Me) => (await sync(m)).bets[0]; const act = async (m: Me, action: string, data?: Body) => { const x = await get(m); return (await call("act", { id: x.id, rev: x.rev, action, data }, m.token)).status; };
    assert.equal(await act(a, "accept"), 409); assert.equal(await act(b, "cancel"), 409); assert.equal(await act(b, "accept"), 200); assert.equal(await act(a, "propose", { kind: "result", lines: { x: 1 } }), 400, "nonsense is refused"); assert.equal((await get(a)).state, "accepted"); assert.equal(await act(b, "decline"), 409);
    assert.equal(await act(a, "confirm"), 409); assert.equal(await act(a, "propose", { kind: "result", lines: L(1) }), 200); assert.equal(await act(a, "confirm"), 409); assert.equal((await get(b)).state, "accepted");
    assert.equal(await act(b, "propose", { kind: "result", lines: L(2) }), 200); assert.equal(await act(a, "confirm"), 200); assert.equal((await get(b)).state, "settled"); assert.deepEqual((await get(b)).result!.lines, L(2));
    assert.equal(await act(b, "propose", { kind: "void" }), 409); assert.equal(await act(b, "propose", { kind: "result", lines: L(3), reason: "r" }), 200); assert.deepEqual((await get(a)).result!.lines, L(2)); assert.equal(await act(a, "reject"), 200); assert.deepEqual((await get(a)).result!.lines, L(2)); assert.equal((await get(a)).log[0].by, "Jordan");
  });
  test("voiding takes both people; old copies can't overwrite", async () => { const { a, b, call, sync } = await pairUp(); await call("send", { to: b.id, side: "B", terms: T() }, a.token); const x = (await sync(b)).bets[0]; await call("act", { id: x.id, rev: x.rev, action: "accept" }, b.token); assert.equal((await call("act", { id: x.id, rev: x.rev, action: "propose", data: { kind: "void" } }, a.token)).status, 409); await call("act", { id: x.id, rev: 2, action: "propose", data: { kind: "void", reason: "Rain" } }, a.token); await call("act", { id: x.id, rev: 3, action: "confirm" }, b.token); assert.equal((await sync(a)).bets[0].state, "void"); });
  test("strangers can't see or touch a challenge", async () => { const { a, b, call, sync, join } = await pairUp(); const c = await join("Lee"); await call("send", { to: b.id, side: "A", terms: T() }, a.token); const x = (await sync(a)).bets[0]; assert.equal((await sync(c)).bets.length, 0); assert.equal((await call("act", { id: x.id, rev: 1, action: "accept" }, c.token)).status, 404); assert.equal((await call("send", { to: a.id, side: "A", terms: T() }, c.token)).status, 403); });
  test("size and daily limits", async () => { const { a, b, call } = await pairUp(); assert.equal((await call("send", { to: b.id, side: "A", terms: { x: "y".repeat(25000) } }, a.token)).status, 413); assert.equal((await call("send", { to: b.id, side: "A", terms: [] }, a.token)).status, 400); let s = 200; for (let i = 0; i <= LIMITS.sendsPerDay && s === 200; i++) s = (await call("send", { to: b.id, side: "A", terms: T() }, a.token)).status; assert.equal(s, 429); });
  test("unlinking cancels what's unanswered; deleting removes everything", async () => { const { a, b, call, sync, db } = await pairUp(); await call("send", { to: b.id, side: "A", terms: T() }, a.token); await call("unlink", { id: a.id }, b.token); assert.equal((await sync(a)).bets[0].state, "cancelled"); assert.equal((await sync(a)).buddies.length, 0); await call("remove", {}, a.token); assert.equal((await sync(b)).bets.length, 0); assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM users").bind().first() as { n: number }).n, 1); });
  test("sync only sends what changed", async () => { const { a, b, call, sync } = await pairUp(); await call("send", { to: b.id, side: "A", terms: T() }, a.token); const now = (await sync(a)).now; assert.equal((await sync(a, now + 5000)).bets.length, 0); assert.equal((await sync(a, now - 60000)).bets.length, 1); });
});
