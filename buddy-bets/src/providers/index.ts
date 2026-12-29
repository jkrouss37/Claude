import type { MarketQuote } from "../engine/market.ts";
import type { DraftRow } from "../domain/roster.ts";
import type { FinalLine, Projection } from "../domain/types.ts";

/**
 * Contracts for authorized data sources. Nothing here talks to a live service:
 * the working paths today are file import, paste, manual entry and demo data.
 * A real adapter belongs behind a server that holds its credentials.
 */
export type ProviderErrorCode = "unauthorized" | "rate_limited" | "timeout" | "not_found" | "bad_data" | "unavailable";
export class ProviderError extends Error {
  code: ProviderErrorCode;
  retryAfterMs: number | null;
  constructor(code: ProviderErrorCode, message: string, retryAfterMs: number | null = null) { super(message); this.code = code; this.retryAfterMs = retryAfterMs; }
}
export interface ProviderInfo { id: string; name: string; mode: "mock" | "import" | "live"; /** Oldest data the provider will vouch for. */ maxAgeMs: number | null }
export interface Fetched<T> { data: T; fetchedAt: string; asOf: string; source: ProviderInfo }
export interface Ask { season: number; week: number; signal?: AbortSignal }

export interface RosterProvider { info: ProviderInfo; listRosters(a: Ask): Promise<Fetched<{ externalId: string; name: string; owner: string; rows: DraftRow[] }[]>> }
export interface ProjectionProvider { info: ProviderInfo; getProjections(a: Ask & { playerIds: string[] }): Promise<Fetched<Projection[]>> }
export interface OddsProvider { info: ProviderInfo; getQuotes(a: Ask & { statId: string; sideA: string[]; sideB: string[] }): Promise<Fetched<MarketQuote[]>> }
export interface ResultsProvider { info: ProviderInfo; getFinals(a: Ask & { playerIds: string[] }): Promise<Fetched<Record<string, FinalLine>>> }

export interface GuardOptions { timeoutMs: number; minIntervalMs: number; cacheMs: number; now?: () => number }

/** Timeout, spacing, caching and freshness checks shared by every adapter. */
export function guard<A extends Ask, T>(info: ProviderInfo, call: (a: A) => Promise<Fetched<T>>, o: GuardOptions): (a: A) => Promise<Fetched<T>> {
  const clock = o.now ?? Date.now;
  const cache = new Map<string, { at: number; v: Fetched<T> }>();
  let last = -Infinity;
  return async (a) => {
    const { signal, ...rest } = a;
    const key = JSON.stringify(rest);
    const hit = cache.get(key);
    if (hit && clock() - hit.at < o.cacheMs) return hit.v;
    const wait = last + o.minIntervalMs - clock();
    if (wait > 0) throw new ProviderError("rate_limited", `${info.name} is being asked too often.`, wait);
    last = clock();
    const stop = new AbortController();
    signal?.addEventListener("abort", () => stop.abort());
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const v = await Promise.race([
        call({ ...a, signal: stop.signal }),
        new Promise<never>((_, no) => { timer = setTimeout(() => { stop.abort(); no(new ProviderError("timeout", `${info.name} took too long to answer.`)); }, o.timeoutMs); }),
      ]);
      const age = clock() - Date.parse(v.asOf);
      if (Number.isNaN(age)) throw new ProviderError("bad_data", `${info.name} sent data with no time on it.`);
      if (info.maxAgeMs !== null && age > info.maxAgeMs) throw new ProviderError("bad_data", `${info.name} sent out-of-date data.`);
      cache.set(key, { at: clock(), v });
      return v;
    } finally { clearTimeout(timer); }
  };
}

const MOCK: ProviderInfo = { id: "demo", name: "Demo data", mode: "mock", maxAgeMs: null };
/** Seeded stand-in for a projection feed, used by tests and the demo. */
export const mockProjections = (all: Projection[]): ProjectionProvider => ({
  info: MOCK,
  getProjections: (a) => {
    const t = new Date().toISOString();
    return Promise.resolve({ data: all.filter((p) => p.season === a.season && p.week === a.week && a.playerIds.includes(p.playerId)), fetchedAt: t, asOf: t, source: MOCK });
  },
});
export const mockOdds = (all: MarketQuote[]): OddsProvider => ({
  info: MOCK,
  getQuotes: (a) => { const t = new Date().toISOString(); return Promise.resolve({ data: all.filter((q) => q.statId === a.statId && q.week === a.week && q.season === a.season), fetchedAt: t, asOf: t, source: MOCK }); },
});
export const mockResults = (all: Record<string, FinalLine>): ResultsProvider => ({
  info: MOCK,
  getFinals: (a) => { const t = new Date().toISOString(); return Promise.resolve({ data: Object.fromEntries(a.playerIds.filter((i) => all[i]).map((i) => [i, all[i]])), fetchedAt: t, asOf: t, source: MOCK }); },
});
