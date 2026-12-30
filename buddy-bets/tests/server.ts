import { api, FEATURES, tick } from "../hosting/api.js";
import { sign } from "../hosting/grade.js";
import { localDb } from "../scripts/local-db.mjs";
import type { FeedGame } from "../src/domain/grade.ts";

export const SECRET = "test-secret";
/** A whole Buddy Bets server in memory, with made-up people. */
export function server(more: object = {}, flags: string[] = FEATURES) {
  const db = localDb();
  const env = { flags: new Set(flags), ingestSecret: SECRET, correctionDays: 7, contact: "mailto:test@example.com", vapid: null, fetch: async () => new Response("", { status: 500 }), ...more };
  const call = async (name: string, body: object = {}, token = "", headers: Record<string, string> = {}, raw?: string) => {
    const r = await api(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: raw ?? JSON.stringify(body) }), db, name, env);
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  const user = async (name: string, invite?: string) => { await db.prepare("DELETE FROM limits").run(); const r = await call("signup", { name, ...(invite ? { invite } : {}) }); if (r.status !== 200) throw new Error(JSON.stringify(r)); return { ...(r.body as { id: string; name: string; token: string; recovery: string }), ask: (n: string, b: object = {}) => call(n, b, r.body.token as string), ok: async (n: string, b: object = {}) => { const x = await call(n, b, r.body.token as string); if (x.status !== 200) throw new Error(`${n}: ${x.status} ${x.body.error}`); return x.body; } }; };
  const signed = async (name: string, body: object) => { const raw = JSON.stringify({ sent: Date.now(), ...body }); return call(name, {}, "", { "x-bb-signature": await sign(SECRET, `${name}\n${raw}`) }, raw); };
  const feed = (...games: FeedGame[]) => signed("ingest", { source: "test feed", games });
  return { db, env, call, user, signed, feed, tick: (now?: number) => tick(db, env, now) };
}
export type User = Awaited<ReturnType<ReturnType<typeof server>["user"]>>;
