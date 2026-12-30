import { useSyncExternalStore } from "react";
import type { AppState, Player, Projection, Roster } from "../domain/types.ts";
import { currentSocial, type SharedTeam, useSocial } from "../net/social.ts";
import { useApp } from "./store.ts";

/**
 * Teams buddies share with you. They live in memory only: never in saved data,
 * backups or exports, and they're gone the moment a sync says so.
 */
export const isShared = (rosterId: string | null | undefined): boolean => !!rosterId?.startsWith("buddy:");
let extra: Record<string, Projection> = {};
const subs = new Set<() => void>();
export function setExtra(p: Record<string, Projection>): void { extra = p; memo = null; subs.forEach((f) => f()); }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

let memo: { s: AppState; shared: SharedTeam[]; extra: Record<string, Projection>; out: AppState } | null = null;
/** Your own data plus what buddies share, for reading only. */
export function withShared(s: AppState, shared: SharedTeam[] = currentSocial().shared): AppState {
  if (!shared.length) return s;
  if (memo && memo.s === s && memo.shared === shared && memo.extra === extra) return memo.out;
  const players: Record<string, Player> = {};
  for (const t of shared) for (const p of t.players) players[p.id] = { id: p.id, name: p.name, position: p.position, team: p.team, demo: false };
  const rosters: Roster[] = shared.map((t) => ({ id: t.key, name: t.name, owner: t.ownerName, league: "", season: t.season, week: t.week, scoring: t.scoring, slots: t.players.map((p) => ({ playerId: p.id, slot: p.slot })), importedAt: new Date(t.updated).toISOString(), source: "import", demo: false, link: null }));
  const out = { ...s, players: { ...players, ...s.players }, rosters: [...s.rosters, ...rosters], projections: { ...extra, ...s.projections } };
  memo = { s, shared, extra, out };
  return out;
}
export function useAll(): AppState {
  const s = useApp();
  const { shared } = useSocial();
  useSyncExternalStore(subscribe, () => extra);
  return withShared(s, shared);
}
