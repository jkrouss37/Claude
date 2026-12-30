import { useEffect } from "react";
import { mergeLineup, mustAsk, readLineup, SleeperError, syncEvery } from "../domain/sleeper.ts";
import type { Roster, TeamLink } from "../domain/types.ts";
import { ask, useSocial } from "../net/social.ts";
import { loadNfl } from "../providers/nfl.ts";
import { getState, update } from "./store.ts";

export const lookup = async (what: "user" | "leagues" | "league" | "users" | "rosters", body: object): Promise<unknown> => (await ask<{ data: unknown }>("sleeper", { what, ...body })).data;
const patch = (id: string, f: (r: Roster) => Roster): void => update((s) => ({ ...s, rosters: s.rosters.map((r) => (r.id === id ? f(r) : r)) }));
const note = (id: string, p: Partial<TeamLink>): void => patch(id, (r) => (r.link ? { ...r, link: { ...r.link, ...p } } : r));
const running = new Set<string>();

/** Refresh one imported team. On any trouble the last good lineup stays, with the reason beside it. */
export async function syncTeam(id: string): Promise<void> {
  const link = getState().rosters.find((r) => r.id === id)?.link;
  if (!link || link.stopped || running.has(id)) return;
  running.add(id);
  try {
    const [league, rosters, f] = await Promise.all([lookup("league", { league: link.leagueId }), lookup("rosters", { league: link.leagueId }), loadNfl(link.season)]);
    const why = mustAsk(link, league, rosters);
    if (why) { note(id, { problem: why, stopped: true }); return; }
    const now = readLineup(league, rosters, link.rosterId, f, Object.fromEntries(Object.entries(link.named).flatMap(([k, v]) => { const p = f.data.players.find((x) => x.id === v); return p ? [[k, p]] : []; })));
    const r = getState().rosters.find((x) => x.id === id);
    if (!r?.link) return;
    const s = getState();
    const m = mergeLineup(r, r.link.base, now, (p) => s.players[p]?.name ?? "a player");
    const same = JSON.stringify(m.slots) === JSON.stringify(r.slots);
    update((x) => ({ ...x, players: { ...x.players, ...Object.fromEntries(now.players.filter((p) => !x.players[p.id] || x.players[p.id].team !== p.team).map((p) => [p.id, p])) }, rosters: x.rosters.map((y) => (y.id === id && y.link ? { ...y, slots: same ? y.slots : m.slots, link: { ...y.link, base: now.slots, syncedAt: new Date().toISOString(), changes: m.changes.length ? m.changes : y.link.changes, problem: now.unknown.length ? `${now.unknown.length} player${now.unknown.length > 1 ? "s" : ""} on Sleeper couldn't be matched, so add ${now.unknown.length > 1 ? "them" : "him"} by hand.` : "" } } : y)) }));
  } catch (e) { note(id, { problem: e instanceof SleeperError || e instanceof Error ? e.message.slice(0, 200) : "Couldn't refresh from Sleeper." }); if (e instanceof SleeperError) return; throw e; } finally { running.delete(id); }
}
export const resetTeam = (id: string): void => patch(id, (r) => (r.link ? { ...r, slots: r.link.base } : r));
/** Stops refreshing and keeps the team as an ordinary one. */
export const disconnectTeam = (id: string): void => patch(id, (r) => ({ ...r, link: null }));

/** Refresh stale teams on opening and while the app stays open. */
export function useTeamSync(): void {
  const { me, features } = useSocial();
  const on = !!me && features.includes("sleeper");
  useEffect(() => {
    if (!on) return undefined;
    const run = () => {
      if (document.hidden) return;
      const due = getState().rosters.filter((r) => r.link && !r.link.stopped);
      if (due.length) void loadNfl(getState().season).then((f) => { const every = syncEvery(f.data.slate.map((g) => g.kickoff), Date.now()); for (const r of due) if (Date.now() - Date.parse(r.link!.syncedAt) > every) void syncTeam(r.id).catch(() => {}); }).catch(() => {});
    };
    run();
    const t = setInterval(run, 5 * 60e3);
    document.addEventListener("visibilitychange", run);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", run); };
  }, [on]);
}
