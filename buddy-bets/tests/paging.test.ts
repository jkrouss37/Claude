// Runs the app's own sync code against the real API, with pages that fail partway.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createChallenge } from "../src/domain/challenge.ts";
import { toTerms } from "../src/domain/remote.ts";
import { server } from "./server.ts";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
test("a failed page keeps everything already here, carries on where it stopped, and only then tidies up", async () => {
  const s = server(); const x = await s.user("Jordan"); const y = await s.user("Sam", (await x.ok("sync")).me.invite);
  const p = (n: string) => ({ id: n, name: `Player ${n.toUpperCase()}`, position: "WR" as const, team: "AAA", projected: null });
  const body = JSON.stringify(toTerms(createChallenge({ season: 2026, week: 17, statId: "recYds", scoring: null, sideA: [p("a")], sideB: [p("b")], nameA: "Jordan", nameB: "Sam", line: "0", points: 1, snapshot: null, demo: false }), "Jordan", "Sam", "A"));
  const add = (id: string, at: number) => s.db.prepare("INSERT INTO bets (id, sender, receiver, side, state, terms, proposal, result, log, rev, created, updated) VALUES (?1, ?2, ?3, 'A', 'cancelled', ?4, NULL, NULL, '[]', 1, ?5, ?5)").bind(id, x.id, y.id, body, at);
  await s.db.batch(Array.from({ length: 901 }, (_, i) => add(`h${i}`, 1000 + i)));
  const g = globalThis as unknown as Record<string, unknown>; const bus = { addEventListener: () => {}, removeEventListener: () => {} };
  g.localStorage = mem(); g.sessionStorage = mem(); g.window = { ...bus, localStorage: g.localStorage, sessionStorage: g.sessionStorage }; g.document = { ...bus, hidden: false }; g.location = { protocol: "https:", hash: "", origin: "https://x", pathname: "/" };
  let fail = 0; let calls: Record<string, unknown>[] = [];
  const session = x as unknown as { token: string };
  g.fetch = async (u: string, o: { body: string; headers: Record<string, string> }) => { const b = JSON.parse(o.body) as Record<string, unknown>; calls.push(b); if (fail && calls.length === fail) throw new Error("offline"); const r = await s.call(u.replace("./api/", ""), b, o.headers.authorization?.slice(7)); return { ok: r.status === 200, status: r.status, json: async () => r.body }; };
  assert.ok(session.token); (g.localStorage as ReturnType<typeof mem>).setItem("buddy-bets.account", JSON.stringify({ id: x.id, name: "Jordan", token: session.token }));
  const { sync, currentSocial, forget } = await import("../src/net/social.ts"); const { getState } = await import("../src/state/store.ts");
  const have = () => getState().challenges.filter((c) => c.remote).length;
  await sync(); assert.equal(have(), 901); assert.equal(calls.length, 5); assert.ok(calls[0].paged && !calls[0].after && calls[4].after);

  // A new session: some history is gone from the server, and the third page fails.
  forget(); (g.localStorage as ReturnType<typeof mem>).setItem("buddy-bets.account", "x"); const { recover } = await import("../src/net/social.ts");
  const code = (x as unknown as { recovery: string }).recovery; await recover("Jordan", code); assert.equal(have(), 901);
  await s.db.prepare("DELETE FROM bets WHERE id IN ('h5', 'h800')").run(); forget(); await recover("Jordan", code); assert.equal(have(), 899, "a new sign-in matches the server");
  const { update } = await import("../src/state/store.ts"); const all = getState().challenges; forget(); update((v) => ({ ...v, challenges: all })); await s.db.prepare("DELETE FROM bets WHERE id = 'h7'").run();
  calls = []; fail = 4; await assert.rejects(recover("Jordan", code)); assert.equal(have(), 899, "nothing here is lost to a half-finished list"); assert.equal(currentSocial().offline, true);
  await s.db.prepare("UPDATE bets SET rev = 2, updated = ?1 WHERE id = 'h3'").bind(Date.now()).run(); await add("new", Date.now()).run();
  calls = []; fail = 0; await sync(); assert.equal(have(), 899, "h7 went and the new one came"); assert.ok(!getState().challenges.some((c) => c.id === "net-h7")); assert.equal(getState().challenges.find((c) => c.id === "net-h3")!.remote!.rev, 2, "changed while it was offline"); assert.ok(getState().challenges.some((c) => c.id === "net-new")); assert.ok(calls.length <= 5, `picked up partway: ${calls.length} requests`);
  calls = []; await sync(); assert.equal(calls.length, 1); assert.ok((calls[0].since as number) > 0, "only now does it ask for changes alone"); assert.equal(have(), 899);
  await y.ok("remove"); forget(); await recover("Jordan", code); assert.equal(have(), 0, "a buddy's deleted account takes its challenges with it");
  forget();
});
