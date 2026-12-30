// Sends NFL schedules and final stats to the server, which grades what depends on them.
// Run it on a timer (see hosting/README.md). Needs INGEST_SECRET and SITE_URL; NFL_DIR reads saved files instead.
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { buildFeed } from "../src/domain/feed.ts";
import { source } from "./sources.mjs";

const { INGEST_SECRET: secret, SITE_URL: site, NFL_DIR: dir } = process.env;
if (!secret || !site) { console.error("Set INGEST_SECRET and SITE_URL."); process.exit(1); }
const now = new Date();
const season = Number(process.env.SEASON ?? (now.getUTCMonth() < 2 ? now.getUTCFullYear() - 1 : now.getUTCFullYear()));
async function csv(name: string): Promise<string | null> {
  if (dir) return readFile(`${dir}/${name}`).then((b) => gunzipSync(b).toString()).catch(() => null);
  const r = await fetch(source(name)!, { signal: AbortSignal.timeout(60_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${name}: the stats source answered ${r.status}`);
  return gunzipSync(Buffer.from(await r.arrayBuffer())).toString();
}
async function post(name: string, body: object): Promise<{ changed?: number; stale?: number; left?: number }> {
  const raw = JSON.stringify({ sent: Date.now(), ...body });
  const r = await fetch(`${site!.replace(/\/$/, "")}/api/${name}`, { method: "POST", headers: { "content-type": "application/json", "x-bb-signature": createHmac("sha256", secret!).update(`${name}\n${raw}`).digest("hex") }, body: raw });
  const j = (await r.json()) as { error?: string };
  if (!r.ok) throw new Error(`${name}: ${r.status} ${j.error ?? ""}`);
  return j as { changed?: number };
}
const asOf = now.toISOString();
const games = await csv("games.csv.gz");
if (!games) throw new Error("No schedule. Nothing was changed.");
const stats = await csv(`stats-${season}.csv.gz`);
// Last two weeks for corrections, this one, and the next so offers can lock.
const all = buildFeed({ games, stats }, season, Array.from({ length: 22 }, (_, i) => i + 1), asOf);
const past = Math.max(0, ...all.filter((g) => Date.parse(g.kickoff) < now.getTime()).map((g) => g.week));
const send = all.filter((g) => g.week >= past - 2 && g.week <= past + 2);
let changed = 0; let left = 0;
for (let i = 0; i < send.length; i += 4) { const r = await post("ingest", { source: "nflverse", games: send.slice(i, i + 4) }); changed += r.changed ?? 0; left = r.left ?? 0; }
for (let i = 0; left && i < 200; i++) left = (await post("grade", {})).left ?? 0;
console.log(`${send.length} games sent for ${season}, ${changed} changed, ${left} challenges still waiting.`);
