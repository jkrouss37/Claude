import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { b64, encrypt, publicKey, quietFor, un64, vapid } from "../hosting/push.js";
import { createChallenge } from "../src/domain/challenge.ts";
import { toTerms } from "../src/domain/remote.ts";
import { server } from "./server.ts";

const jwkOf = async () => crypto.subtle.exportKey("jwk", ((await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair).privateKey);
const bytes = (s: string) => un64(s) as Uint8Array<ArrayBuffer>;
const terms = () => { const p = (n: string) => ({ id: n, name: n, position: "WR" as const, team: "NVA", projected: 50 }); return createChallenge({ season: 2026, week: 17, statId: "recYds", scoring: null, sideA: [p("a")], sideB: [p("b")], nameA: "A", nameB: "B", line: "1", points: 10, snapshot: null, demo: false }); };

describe("push messages", () => {
  test("encryption matches the worked example in RFC 8291", async () => {
    const pub = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
    const xy = bytes(pub);
    const k = { kty: "EC", crv: "P-256", x: b64(xy.slice(1, 33)), y: b64(xy.slice(33)) };
    const EC = { name: "ECDH", namedCurve: "P-256" };
    const pair = { publicKey: await crypto.subtle.importKey("jwk", k, EC, true, []), privateKey: await crypto.subtle.importKey("jwk", { ...k, d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" }, EC, true, ["deriveBits"]) };
    const out = await encrypt("When I grow up, I want to be a watermelon", "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg", { pair, salt: un64("DGv6ra1nlYgDCS1FRnbzlw") });
    assert.equal(b64(out), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  });
  test("the sender's signature checks out", async () => {
    const jwk = await jwkOf(); const h = await vapid("https://fcm.googleapis.com/fcm/send/x", jwk, "mailto:a@b.c"); const [, t, k] = /^vapid t=(.+), k=(.+)$/.exec(h)!; assert.equal(k, publicKey(jwk));
    const [a, b, s] = t.split("."); const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes(s), new TextEncoder().encode(`${a}.${b}`))); assert.equal(JSON.parse(new TextDecoder().decode(un64(b))).aud, "https://fcm.googleapis.com");
  });
  test("quiet hours, across midnight and by time zone", () => {
    const q = { from: "22:00", to: "08:00", tz: "America/New_York" }; assert.equal(quietFor(q, Date.parse("2026-12-30T04:00:00Z")), 9 * 3600e3); assert.equal(quietFor(q, Date.parse("2026-12-30T17:00:00Z")), 0); assert.equal(quietFor(null, 0), 0);
  });
});

describe("alerts on the server", () => {
  const setup = async () => {
    const hits: string[] = []; let status = 201;
    const s = server({ vapid: await jwkOf(), pushTestOrigin: "https://push.test", fetch: async (u: string) => { hits.push(u); return new Response("", { status: u.includes("gone") ? 410 : status }); } });
    const a = await s.user("Jordan"); const b = await s.user("Sam", (await a.ok("sync")).me.invite);
    const key = async () => b64((await crypto.subtle.exportKey("raw", ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair).publicKey)) as ArrayBuffer);
    const device = async (n: string) => ({ endpoint: `https://push.test/${n}`, p256dh: await key(), auth: b64(crypto.getRandomValues(new Uint8Array(16))) });
    const send = async (mid = Math.random().toString(36)) => (await a.ok("send", { to: b.id, side: "A", mid, terms: toTerms(terms(), "Jordan", "Sam", "A") })).id as string;
    return { s, a, b, hits, device, send, fail: (n: number) => { status = n; } };
  };
  test("each device hears once, however often the queue runs", async () => {
    const x = await setup(); await x.b.ok("push_on", await x.device("one")); await x.b.ok("push_on", await x.device("two"));
    const id = await x.send("m"); await x.send("m"); await Promise.all([x.s.tick(), x.s.tick()]); await x.s.tick(); assert.deepEqual([...x.hits].sort(), ["https://push.test/one", "https://push.test/two"]);
    await x.b.ok("act", { id, rev: 1, action: "accept" }); await x.s.tick(); assert.equal(x.hits.length, 2, "Jordan has no device"); assert.equal((await x.a.ok("sync")).inbox[0].title, "Sam accepted your challenge.");
  });
  test("failures don't touch the challenge, retries are bounded, dead devices are dropped", async () => {
    const x = await setup(); await x.b.ok("push_on", await x.device("one")); await x.b.ok("push_on", await x.device("gone")); x.fail(500); await x.send(); let t = Date.now();
    for (let i = 0; i < 12; i++) await x.s.tick(t += 3 * 3600e3 / 2); assert.ok(x.hits.filter((h) => h.endsWith("/one")).length <= 5); assert.equal(x.hits.filter((h) => h.endsWith("gone")).length, 1); assert.equal((await x.b.ok("sync")).bets.length, 1);
  });
  test("an offer taken back or already answered isn't announced; settings and quiet hours are respected", async () => {
    const x = await setup(); await x.b.ok("push_on", await x.device("one")); const id = await x.send(); await x.a.ok("act", { id, rev: 1, action: "cancel" }); await x.s.tick(); assert.equal(x.hits.length, 0);
    await x.b.ok("prefs_set", { on: { sent: false } }); await x.send(); await x.s.tick(); assert.equal(x.hits.length, 0);
    await x.b.ok("prefs_set", { on: {}, quiet: { from: "00:00", to: "23:59", tz: "UTC" } }); await x.send(); if (new Date().getUTCHours() !== 23) { await x.s.tick(); assert.equal(x.hits.length, 0); }
    assert.equal((await x.b.ask("prefs_set", { quiet: { from: "25:00", to: "1:00", tz: "UTC" } })).status, 400);
  });
  test("signing out, a new person on the same browser, and other addresses", async () => {
    const x = await setup(); const d = await x.device("one"); await x.b.ok("push_on", d); await x.a.ok("push_on", d); await x.send(); await x.s.tick(); assert.equal(x.hits.length, 0, "the browser now belongs to Jordan");
    await x.b.ok("push_on", d); await x.b.ok("signout"); await x.send(); await x.s.tick(); assert.equal(x.hits.length, 0);
    assert.equal((await x.a.ask("push_on", { ...d, endpoint: "http://169.254.169.254/x" })).status, 400);
  });
});
