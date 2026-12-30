import { type DayRow, toRow } from "./gameday.ts";
import type { Challenge } from "./types.ts";

export interface Rivalry { season: number; win: number; loss: number; push: number; points: number; last: ("W" | "L" | "P")[]; trend: { week: number; at: number; total: number }[]; provisional: number; rows: DayRow[] }
/** You against one person in one season. Final results only, oldest first for the trend. */
export function rivalry(cs: Challenge[], me: string, buddy: string, season: number): Rivalry {
  const rows = cs.filter((c) => !c.demo && c.season === season && c.remote?.buddyId === buddy).flatMap((c) => { const r = toRow(c, me); return r ? [r] : []; });
  const done = rows.filter((r) => r.status === "final").sort((a, b) => a.week - b.week || Date.parse(a.c.createdAt) - Date.parse(b.c.createdAt) || a.id.localeCompare(b.id));
  const o: Rivalry = { season, win: 0, loss: 0, push: 0, points: 0, last: [], trend: [], provisional: rows.filter((r) => r.status === "provisional").length, rows: rows.sort((a, b) => b.week - a.week || b.updatedAt - a.updatedAt) };
  for (const r of done) {
    const k = r.outcome === "push" ? "P" : r.winnerId === me ? "W" : "L";
    if (k === "W") o.win++; else if (k === "L") o.loss++; else o.push++;
    o.points += r.viewerPoints;
    o.last = [...o.last, k as "W" | "L" | "P"].slice(-5);
    o.trend.push({ week: r.week, at: r.updatedAt, total: o.points });
  }
  return o;
}
/** The NFL season a date belongs to. A new one opens in August. */
export const seasonOf = (now: number): number => { const d = new Date(now); return d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; };
/** The week people are in by the calendar, for a first guess before the schedule loads. Weeks turn over on Tuesday. */
export function weekOf(now: number, last = 18): number {
  const y = seasonOf(now);
  const labor = 1 + ((8 - new Date(Date.UTC(y, 8, 1)).getUTCDay()) % 7);
  return Math.max(1, Math.min(last, Math.floor((now - Date.UTC(y, 8, labor + 1, 9)) / (7 * 864e5)) + 1));
}
