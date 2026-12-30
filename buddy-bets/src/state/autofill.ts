import { useEffect, useSyncExternalStore } from "react";
import { estimateWeek, findPlayer, type Finder } from "../domain/nfl.ts";
import { type AppState, projKey } from "../domain/types.ts";
import { loadNfl } from "../providers/nfl.ts";
import { useSocial } from "../net/social.ts";
import { setExtra, withShared } from "./shared.ts";
import { getState, update, useApp } from "./store.ts";

export interface FillStatus { state: "idle" | "loading" | "ready" | "error"; message: string; throughWeek: number | null; /** player id -> why there's no estimate */ missing: Record<string, string> }
let status: FillStatus = { state: "idle", message: "", throughWeek: null, missing: {} };
const subs = new Set<() => void>();
const set = (s: Partial<FillStatus>): void => { status = { ...status, ...s }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useFill = (): FillStatus => useSyncExternalStore(subscribe, () => status);

/** Real rostered players whose week has no numbers, or older numbers from stats. */
function wanting(s: AppState, newerThan: string | null): string[] {
  const ids = new Set(s.rosters.filter((r) => !r.demo).flatMap((r) => r.slots.map((x) => x.playerId)));
  return [...ids].filter((id) => {
    const p = s.players[id];
    if (!p || p.demo || !["QB", "RB", "WR", "TE", "K"].includes(p.position)) return false;
    const j = s.projections[projKey(id, s.season, s.week)];
    return !j || !Object.keys(j.comps).length || (j.origin === "stats" && !!newerThan && j.updatedAt < newerThan);
  });
}

/** Never touches numbers that were typed or imported. */
export function fill(s: AppState, f: Finder): { state: AppState; missing: Record<string, string> } {
  const missing: Record<string, string> = {};
  const projections = { ...s.projections };
  let changed = false;
  for (const id of wanting(s, f.data.fetchedAt)) {
    const p = s.players[id];
    const m = findPlayer(f, p.name, p.position, p.team);
    if (!m || "ambiguous" in m) { missing[id] = m ? `${p.name} matches more than one player. Add his team.` : `${p.name} isn't in this season's stats.`; continue; }
    const e = estimateWeek(f.data, m.player, id, s.week, f.data.fetchedAt);
    if (!e.ok) { missing[id] = e.why; continue; }
    projections[projKey(id, s.season, s.week)] = e.projection;
    changed = true;
  }
  return { state: changed ? { ...s, projections } : s, missing };
}

export function useAutoFill(): void {
  const mine = useApp();
  const { shared } = useSocial();
  const s = withShared(mine, shared);
  useEffect(() => {
    if (!wanting(s, null).length && status.state !== "idle") return undefined;
    if (!s.rosters.some((r) => !r.demo)) return undefined;
    let live = true;
    if (status.state !== "ready") set({ state: "loading", message: "Getting this season's stats" });
    loadNfl(s.season).then((f) => {
      if (!live) return;
      const base = getState();
      const all = withShared(base);
      const r = fill(all, f);
      set({ state: "ready", message: "", throughWeek: f.data.throughWeek, missing: r.missing });
      if (r.state === all) return;
      // Numbers for a buddy's players stay in memory with the team they came from.
      const own = new Set(base.rosters.flatMap((x) => x.slots.map((y) => y.playerId)));
      const fresh = Object.entries(r.state.projections).filter(([k, v]) => v !== all.projections[k]);
      const keep = fresh.filter(([, v]) => own.has(v.playerId));
      const rest = fresh.filter(([, v]) => !own.has(v.playerId));
      if (rest.length) setExtra({ ...Object.fromEntries(Object.entries(all.projections).filter(([k]) => !base.projections[k])), ...Object.fromEntries(rest) });
      if (keep.length) update((x) => ({ ...x, projections: { ...x.projections, ...Object.fromEntries(keep) } }));
    }).catch((e: Error) => { if (live) set({ state: "error", message: e.name === "TypeError" ? "Couldn't reach the season stats. Check your connection." : e.message }); });
    return () => { live = false; };
  }, [mine.rosters, mine.players, shared, s.season, s.week]);
}
export const retryFill = (): void => { set({ state: "idle" }); update((s) => ({ ...s, rosters: [...s.rosters] })); };
