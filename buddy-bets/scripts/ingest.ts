// Sends NFL schedules and final stats to the server, which grades what depends on them.
// Run it on a timer (see hosting/README.md). With STATS_OUT it writes plain files for the site to read and needs no key.
// Otherwise it needs INGEST_SECRET and SITE_URL. NFL_DIR reads saved files instead of downloading.
import { createHash, createHmac } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { addRosters, applyMarks, buildFeed, checkSchedule, readMarks } from "../src/domain/feed.ts";
import { source } from "./sources.mjs";

const { INGEST_SECRET: secret, SITE_URL: site, NFL_DIR: dir, STATS_OUT: out } = process.env;
if (!out && (!secret || !site)) { console.error("Set INGEST_SECRET and SITE_URL."); process.exit(1); }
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
if (!stats && games.split("\n").some((l) => l.startsWith(`${season}_01_`) && Date.parse(l.split(",").find((v) => /^\d{4}-\d\d-\d\d$/.test(v)) ?? "") < now.getTime() - 3 * 864e5)) throw new Error("The season has started but its stats are missing. Nothing was changed.");
// Last two weeks for corrections, this one, and the next so offers can lock.
const all = buildFeed({ games, stats }, season, Array.from({ length: 22 }, (_, i) => i + 1), asOf);
if (!dir) checkSchedule(all);
const past = Math.max(0, ...all.filter((g) => Date.parse(g.kickoff) < now.getTime()).map((g) => g.week));
const rosters = await csv(`rosters-${season}.csv.gz`);
if (!rosters) throw new Error("No rosters. Nothing was changed.");
addRosters(all, rosters, past);
// Postponed, suspended and cancelled come from the owner's list, because nflverse doesn't say.
const marks = readMarks(await readFile(process.env.STATUS_FILE ?? new URL("../hosting/game-status.json", import.meta.url), "utf8"));
for (const w of applyMarks(all, marks, season, asOf)) console.log(`::warning::${w}`);
const send = all.filter((g) => g.week >= past - 2 && g.week <= past + 2);
if (out) {
  await mkdir(`${out}/games`, { recursive: true });
  const list: Record<string, string> = {};
  // Nearest games first, so what people are waiting on is read first.
  for (const g of [...send].sort((a, b) => Math.abs(Date.parse(a.kickoff) - now.getTime()) - Math.abs(Date.parse(b.kickoff) - now.getTime()))) {
    const { asOf: _when, ...rest } = g;
    const text = JSON.stringify(rest);
    list[g.id] = createHash("sha256").update(text).digest("hex").slice(0, 24);
    await writeFile(`${out}/games/${g.id}.json`, text);
  }
  if (!send.length) throw new Error("No games found. Nothing was changed.");
  await writeFile(`${out}/index.json`, JSON.stringify({ v: 1, at: asOf, source: "nflverse", season, games: list }));
  console.log(`${send.length} games written for ${season}, ${send.filter((g) => g.complete).length} with full stats.`);
  process.exit(0);
}
let changed = 0; let left = 0;
for (let i = 0; i < send.length; i += 4) { const r = await post("ingest", { source: "nflverse", games: send.slice(i, i + 4) }); changed += r.changed ?? 0; left = r.left ?? 0; }
for (let i = 0; left && i < 200; i++) left = (await post("grade", {})).left ?? 0;
console.log(`${send.length} games sent for ${season}, ${changed} changed, ${left} challenges still waiting.`);
