import { buildNfl, type Finder, makeFinder, type NflData } from "../domain/nfl.ts";

/**
 * Loads nflverse season files through this site's own /data path, so the
 * browser never contacts another company. The trimmed result is kept on the
 * device and refreshed a few times a day.
 */
const CACHE = "bb-nfl-2";
try { void caches.delete("bb-nfl-1"); } catch { /* no cache storage here */ }
const FRESH_MS = 6 * 3600e3;
let held: { season: number; finder: Finder; at: number } | null = null;
let pending: { season: number; p: Promise<Finder> } | null = null;

async function gunzip(url: string): Promise<string> {
  const r = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (!r.ok) throw Object.assign(new Error(r.status === 404 ? "There are no stats for that season yet." : "The stats source isn't answering."), { missing: r.status === 404 });
  const b = await r.arrayBuffer();
  // Some hosts unpack .gz files on the way, so look before unpacking.
  const head = new Uint8Array(b, 0, 2);
  const packed = head[0] === 0x1f && head[1] === 0x8b;
  return packed ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text() : new TextDecoder().decode(b);
}
const keyFor = (season: number) => `./data/trimmed-${season}.json`;

async function readCache(season: number): Promise<NflData | null> {
  try { const r = await (await caches.open(CACHE)).match(keyFor(season)); return r ? ((await r.json()) as NflData) : null; } catch { return null; }
}

export function loadNfl(season: number): Promise<Finder> {
  if (held?.season === season && Date.now() - held.at < FRESH_MS) return Promise.resolve(held.finder);
  if (pending?.season === season) return pending.p;
  const p = (async () => {
    if (!location.protocol.startsWith("http")) throw new Error("Player stats need the website. This saved copy can't load them.");
    const old = await readCache(season);
    let data = old;
    if (!old || Date.now() - Date.parse(old.fetchedAt) > FRESH_MS) {
      try {
        const [stats, games, rosters, injuries] = await Promise.all([
          gunzip(`./data/stats-${season}.csv.gz`).catch((e: { missing?: boolean }) => { if (e.missing) return null; throw e; }), gunzip("./data/games.csv.gz"), gunzip(`./data/rosters-${season}.csv.gz`), gunzip(`./data/injuries-${season}.csv.gz`).catch(() => null),
        ]);
        data = buildNfl({ stats, games, rosters, injuries }, season, new Date().toISOString());
        try { await (await caches.open(CACHE)).put(keyFor(season), new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } })); } catch { /* kept in memory only */ }
      } catch (e) { if (!old) throw e; }
    }
    const finder = makeFinder(data!);
    held = { season, finder, at: Date.now() };
    return finder;
  })();
  pending = { season, p };
  void p.finally(() => { pending = null; }).catch(() => {});
  return p;
}
export const heldNfl = (season: number): Finder | null => (held?.season === season ? held.finder : null);
