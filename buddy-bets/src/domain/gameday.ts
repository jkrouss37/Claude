import { tally } from "./challenge.ts";
import { adjusted } from "./grade.ts";
import { myTurn } from "./remote.ts";
import { getStat } from "./stats.ts";
import type { Challenge } from "./types.ts";

/**
 * What the Game Day page shows, worked out from challenges already on hand.
 * Follows the reference model in the Phase 2 handoff; the app's own records
 * are turned into its shape by `toRow` and never stored twice.
 */
export type DayStatus = "open" | "accepted" | "in_play" | "awaiting_stats" | "provisional" | "final" | "void";
export interface DayRow { id: string; rev: number; season: number; week: number; demo: boolean; participants: string[]; status: DayStatus; awaiting: string | null; lockAt: number; statUpdatedAt: number; updatedAt: number; outcome: "win" | "push" | null; winnerId: string | null; viewerPoints: number; review: boolean; corrected: boolean; c: Challenge }

export function toRow(c: Challenge, me: string): DayRow | null {
  const r = c.remote;
  if (!r || r.state === "declined" || r.state === "cancelled") return null;
  const t = r.track;
  const status: DayStatus = r.state === "sent" ? "open" : r.state === "void" ? "void"
    : r.state === "accepted" ? (!t || t.state === "scheduled" ? "accepted" : t.state === "live" ? "in_play" : "awaiting_stats")
      : t && (t.state === "provisional" || (t.state === "review" && !t.kept && !t.suggest)) ? "provisional" : "final";
  const won = c.result && c.result.outcome !== "push" ? c.result.outcome === r.mine : null;
  return {
    id: c.id, rev: r.rev, season: c.season, week: c.week, demo: c.demo, participants: [me, r.buddyId], status, awaiting: r.state === "sent" ? (myTurn(c) ? me : r.buddyId) : null,
    lockAt: (r.state === "sent" ? r.closes : null) ?? t?.lock ?? NaN, statUpdatedAt: t?.updated ? Date.parse(t.updated) : NaN, updatedAt: Date.parse(c.updatedAt), review: t?.state === "review", corrected: c.audit.some((a) => a.type === "auto-correct") || c.audit.filter((a) => a.type === "confirm-result" || a.type === "auto-result").length > 1,
    outcome: c.result ? (c.result.outcome === "push" ? "push" : "win") : null, winnerId: won === null ? null : won ? me : r.buddyId, viewerPoints: won === null ? 0 : won ? c.points : -c.points, c,
  };
}

export function latestById(rows: DayRow[]): DayRow[] {
  const latest = new Map<string, DayRow>();
  for (const row of rows) { const old = latest.get(row.id); if (!old || row.rev > old.rev) latest.set(row.id, row); }
  return [...latest.values()];
}
export interface GameDay { actions: DayRow[]; upcoming: DayRow[]; progress: (DayRow & { stale: boolean })[]; recent: DayRow[]; record: { wins: number; losses: number; pushes: number; points: number }; activeCount: number }
/** `staleMs` depends on the feed: final stats come overnight, so half a day is normal. */
export function gameDay(rows: DayRow[], o: { viewerId: string; season: number; now: number; staleMs: number }): GameDay {
  const mine = latestById(rows).filter((c) => !c.demo && c.season === o.season && c.participants.includes(o.viewerId));
  const due = (c: DayRow) => (Number.isFinite(c.lockAt) ? c.lockAt : Infinity);
  const byDue = (a: DayRow, b: DayRow) => due(a) - due(b) || a.id.localeCompare(b.id) || 0;
  const soonest = (a: DayRow, b: DayRow) => (due(a) === due(b) ? a.id.localeCompare(b.id) : byDue(a, b));
  const recent = (a: DayRow, b: DayRow) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
  const record = { wins: 0, losses: 0, pushes: 0, points: 0 };
  for (const c of mine) if (c.status === "final") { if (c.outcome === "push") record.pushes++; else if (c.winnerId === o.viewerId) record.wins++; else record.losses++; record.points += c.viewerPoints; }
  return {
    actions: mine.filter((c) => c.status === "open" && c.awaiting === o.viewerId && o.now < due(c)).sort(soonest),
    upcoming: mine.filter((c) => c.status === "accepted").sort(soonest),
    progress: mine.filter((c) => c.status === "in_play" || c.status === "awaiting_stats").map((c) => ({ ...c, stale: !Number.isFinite(c.statUpdatedAt) || o.now - c.statUpdatedAt > o.staleMs })).sort(soonest),
    recent: mine.filter((c) => ["final", "void", "provisional"].includes(c.status)).sort(recent), record,
    activeCount: mine.filter((c) => ["accepted", "in_play", "awaiting_stats"].includes(c.status)).length,
  };
}
/** Final totals with the line shown on side A, where it was applied. */
export function resultLine(c: Challenge): string {
  if (!c.result) return "";
  const t = tally(c, c.result.lines);
  return t.ok ? `A ${adjusted(c, c.result.totalA)} against B ${c.result.totalB} ${getStat(c.statId).unit}` : "";
}

/** The week people are playing now, from real kickoffs. Null once the season's games are done. */
export function currentWeek(slate: { week: number; kickoff: string }[], now: number): { week: number; next: number | null } | null {
  const ahead = slate.map((g) => ({ week: g.week, at: Date.parse(g.kickoff) })).sort((a, b) => a.at - b.at).filter((g) => g.at + 5 * 3600e3 > now);
  if (!ahead.length) return null;
  return { week: ahead[0].week, next: ahead.find((g) => g.at > now)?.at ?? null };
}

/* ---------- quick challenge ---------- */

export interface Candidate { buddyId: string; eligible: boolean; season: number; week: number; stat: string; scoring: string; sideA: string[]; sideB: string[]; lockAt: number; pricedAt: number; lineA: number; pA: number; pB: number; pPush: number; confidence: "low" | "medium" | "high" }
const CONF = { low: 0, medium: 1, high: 2 };
export const pairKey = (c: Pick<Candidate, "season" | "week" | "stat" | "sideA" | "sideB">): string => [c.season, c.week, c.stat, [[...c.sideA].sort().join(","), [...c.sideB].sort().join(",")].sort().join("|")].join("/");
/** Good evidence first, then balance, then variety. It never looks at what people tap. */
export function rankSuggestions<T extends Candidate>(candidates: T[], o: { buddyId: string; now: number; limit?: number; favoriteStat?: string; maxAgeMs?: number; existingKeys?: string[] }): (T & { key: string })[] {
  const used = new Set(o.existingKeys ?? []);
  const best = new Map<string, { c: T; k: string; score: number; ps: string[] }>();
  for (const c of candidates) {
    const ps = [...c.sideA, ...c.sideB];
    if (c.buddyId !== o.buddyId || !c.eligible || !c.sideA.length || !c.sideB.length || !(c.lockAt > o.now) || c.pricedAt > o.now || o.now - c.pricedAt > (o.maxAgeMs ?? 864e5) || !Number.isFinite(c.lineA)) continue;
    if (![c.pA, c.pB, c.pPush].every((p) => p >= 0 && p <= 1) || Math.abs(c.pA + c.pB + c.pPush - 1) > 1e-8 || c.pA + c.pB <= 0 || new Set(ps).size !== ps.length) continue;
    const k = pairKey(c);
    if (used.has(k)) continue;
    const score = 3 * CONF[c.confidence] + 2 * (1 - 2 * Math.abs(c.pA / (c.pA + c.pB) - 0.5)) - c.pPush + (o.favoriteStat === c.stat ? 0.5 : 0);
    if (!best.has(k) || score > best.get(k)!.score) best.set(k, { c, k, score, ps });
  }
  const left = [...best.values()];
  const out: (T & { key: string })[] = [];
  const kinds = new Set<string>();
  const players = new Set<string>();
  while (left.length && out.length < (o.limit ?? 5)) {
    const worth = (e: (typeof left)[number]) => e.score + (kinds.has(e.c.stat) ? 0 : 1) - 0.35 * e.ps.filter((p) => players.has(p)).length;
    left.sort((a, b) => worth(b) - worth(a) || a.k.localeCompare(b.k));
    const e = left.shift()!;
    kinds.add(e.c.stat);
    e.ps.forEach((p) => players.add(p));
    out.push({ ...e.c, key: e.k });
  }
  return out;
}
