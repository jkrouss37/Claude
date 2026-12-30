import { toRow } from "./gameday.ts";
import type { Challenge } from "./types.ts";

export interface Standing { name: string; win: number; loss: number; push: number; void: number; pending: number; points: number }

/** Declined and cancelled offers were never real challenges, so they don't count. */
export const unanswered = (c: Challenge): boolean => c.remote?.state === "declined" || c.remote?.state === "cancelled";

export interface HeadToHead { win: number; loss: number; push: number; myPoints: number; theirPoints: number; live: number }
/** Your record against one buddy, from challenges you both agreed on. */
export function headToHead(cs: Challenge[], buddyId: string): HeadToHead {
  const h: HeadToHead = { win: 0, loss: 0, push: 0, myPoints: 0, theirPoints: 0, live: 0 };
  for (const c of cs) {
    if (c.remote?.buddyId !== buddyId) continue;
    // Provisional results can still change, so they wait like the rest.
    if (c.status === "open" || c.status === "accepted" || toRow(c, "")?.status === "provisional") h.live++;
    else if (c.status === "push") h.push++;
    else if (c.status === "settled" && c.result) { if (c.result.outcome === c.remote.mine) { h.win++; h.myPoints += c.points; } else { h.loss++; h.theirPoints += c.points; } }
  }
  return h;
}

/** Records per person. Unsettled challenges are pending, never losses. */
export function standings(cs: Challenge[]): Standing[] {
  const m = new Map<string, Standing>();
  const row = (name: string) => {
    const k = name.trim().toLowerCase();
    if (!m.has(k)) m.set(k, { name: name.trim(), win: 0, loss: 0, push: 0, void: 0, pending: 0, points: 0 });
    return m.get(k)!;
  };
  for (const c of cs) {
    if (c.status === "draft" || unanswered(c)) continue;
    const a = row(c.nameA);
    const b = row(c.nameB);
    if (c.status === "void") { a.void++; b.void++; }
    else if (c.status === "push") { a.push++; b.push++; }
    else if (c.status === "settled" && c.result) {
      const [w, l] = c.result.outcome === "A" ? [a, b] : [b, a];
      w.win++; l.loss++; w.points += c.points;
    } else { a.pending++; b.pending++; }
  }
  return [...m.values()].sort((x, y) => y.points - x.points || y.win - x.win || x.loss - y.loss || x.name.localeCompare(y.name));
}

export function favoriteStats(cs: Challenge[]): { statId: string; n: number }[] {
  const m = new Map<string, number>();
  for (const c of cs) if (c.status !== "draft") m.set(c.statId, (m.get(c.statId) ?? 0) + 1);
  return [...m].map(([statId, n]) => ({ statId, n })).sort((a, b) => b.n - a.n || a.statId.localeCompare(b.statId)).slice(0, 5);
}
