/** League rules, version 1. Pure, so the server, the app and the tests share them. */
export const RULES_VERSION = 1;
export const RULES = [
  "One ranked matchup per person each week, all for the same points.",
  "A win is 1, a push is 0.5 and a loss is 0. Byes, declined, unanswered and void matchups don't count.",
  "Only final results count. Results still open to stat corrections are marked provisional and left out.",
  "Ranked by standings points, then wins. If exactly two people are tied and have played, the winner between them ranks higher. Otherwise they share the rank.",
  "A loss or a push ends a winning streak. Byes and voids skip it.",
];

/** Everyone meets everyone before anyone repeats. An odd group rotates one bye a week. */
export function rotate(ids: string[], round: number): [string, string | null][] {
  const list: (string | null)[] = ids.length % 2 ? [...ids, null] : [...ids];
  const n = list.length;
  if (n < 2) return [];
  const turn = ((round % (n - 1)) + (n - 1)) % (n - 1);
  const [fixed, ...rest] = list;
  const spun = [...rest.slice(rest.length - turn), ...rest.slice(0, rest.length - turn)];
  const row = [fixed, ...spun];
  const out: [string, string | null][] = [];
  for (let i = 0; i < n / 2; i++) {
    const [x, y] = [row[i], row[n - 1 - i]];
    if (x === null) out.push([y!, null]); else out.push([x, y]);
  }
  return out;
}

export interface Entry { week: number; a: string; b: string | null; /** Winner's id, "push", or null while undecided or not counted. */ winner: string | null; final: boolean }
export interface LeagueRow { id: string; rank: number; played: number; win: number; loss: number; push: number; score: number; streak: number; best: number; last: ("W" | "L" | "P")[] }

/** Always rebuilt from the results in week order, so a correction can't be counted twice. */
export function leagueTable(entries: Entry[], ids: string[]): LeagueRow[] {
  const rows = new Map<string, LeagueRow>(ids.map((id) => [id, { id, rank: 0, played: 0, win: 0, loss: 0, push: 0, score: 0, streak: 0, best: 0, last: [] }]));
  const counted = entries.filter((e) => e.final && e.winner && e.b && rows.has(e.a) && rows.has(e.b)).sort((x, y) => x.week - y.week);
  for (const e of counted) for (const id of [e.a, e.b!]) {
    const r = rows.get(id)!;
    const o = e.winner === "push" ? "P" : e.winner === id ? "W" : "L";
    r.played++;
    if (o === "W") { r.win++; r.score += 1; r.streak++; r.best = Math.max(r.best, r.streak); } else { r.streak = 0; if (o === "P") { r.push++; r.score += 0.5; } else r.loss++; }
    r.last = [...r.last, o as "W" | "L" | "P"].slice(-5);
  }
  const list = [...rows.values()].sort((x, y) => y.score - x.score || y.win - x.win);
  for (let i = 0; i < list.length;) {
    let j = i;
    while (j < list.length && list[j].score === list[i].score && list[j].win === list[i].win) j++;
    const tied = list.slice(i, j);
    if (tied.length === 2) {
      const [x, y] = tied;
      const met = counted.filter((e) => (e.a === x.id && e.b === y.id) || (e.a === y.id && e.b === x.id));
      const edge = met.reduce((n, e) => n + (e.winner === x.id ? 1 : e.winner === y.id ? -1 : 0), 0);
      if (edge < 0) { list[i] = y; list[i + 1] = x; }
      list[i].rank = i + 1;
      list[i + 1].rank = edge === 0 ? i + 1 : i + 2;
    } else for (const r of tied) r.rank = i + 1;
    i = j;
  }
  return list;
}

/** One person's finished record against each opponent. */
export function rivalries(entries: Entry[], me: string): { id: string; win: number; loss: number; push: number }[] {
  const m = new Map<string, { id: string; win: number; loss: number; push: number }>();
  for (const e of entries) {
    if (!e.final || !e.winner || !e.b || (e.a !== me && e.b !== me)) continue;
    const id = e.a === me ? e.b : e.a;
    const r = m.get(id) ?? { id, win: 0, loss: 0, push: 0 };
    if (e.winner === "push") r.push++; else if (e.winner === me) r.win++; else r.loss++;
    m.set(id, r);
  }
  return [...m.values()].sort((x, y) => y.win + y.loss + y.push - (x.win + x.loss + x.push));
}

export interface Scored extends Entry { state: string; scoreA?: string | null; scoreB?: string | null; line?: string; lineOn?: "a" | "b" }
export interface Recap {
  week: number; played: number; provisional: number;
  /** Rank before and after, final results only. `from` is null in a first week. */
  moves: { id: string; from: number | null; to: number }[];
  /** Smallest gap after the line. Everyone in a week plays the same stat, so gaps compare fairly. */
  closest: { a: string; b: string; gap: number; winner: string; final: boolean } | null;
  /** Best total before any line. No players are named, so nobody's roster shows. */
  top: { ids: string[]; total: number; final: boolean } | null;
  streaks: { id: string; n: number }[];
  bests: { id: string; total: number; before: number }[];
}
/** One week in review, always worked out again from the results, so corrections flow through. */
export function weekRecap(all: Scored[], ids: string[], week: number, statOf: (week: number) => string): Recap | null {
  const list = all.filter((m) => m.week === week && m.state === "settled" && m.b && m.winner);
  if (!list.length) return null;
  const total = (m: Scored, id: string): number | null => { const v = m.a === id ? m.scoreA : m.b === id ? m.scoreB : null; return v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v); };
  const upTo = (w: number) => all.filter((m) => m.week <= w);
  const after = leagueTable(upTo(week), ids);
  const before = leagueTable(upTo(week - 1), ids);
  const had = before.some((r) => r.played);
  const round = (n: number) => Math.round(n * 1000) / 1000;
  let closest: Recap["closest"] = null;
  let top: Recap["top"] = null;
  const bests: Recap["bests"] = [];
  for (const m of list) {
    const [x, y] = [total(m, m.a), total(m, m.b!)];
    if (x === null || y === null) continue;
    const line = Number(m.line ?? 0);
    const gap = round(Math.abs(x + (m.lineOn === "a" ? line : 0) - y - (m.lineOn === "b" ? line : 0)));
    if (m.winner !== "push" && (!closest || gap < closest.gap)) closest = { a: m.a, b: m.b!, gap, winner: m.winner!, final: m.final };
    for (const [id, v] of [[m.a, x], [m.b!, y]] as [string, number][]) {
      if (!top || v > top.total) top = { ids: [id], total: v, final: m.final }; else if (v === top.total) top = { ids: [...top.ids, id], total: v, final: top.final && m.final };
      // A personal best needs an earlier final week with the same stat to beat.
      const past = all.filter((p) => p.week < week && p.final && p.state === "settled" && statOf(p.week) === statOf(week)).map((p) => total(p, id)).filter((n): n is number => n !== null);
      if (m.final && past.length && v > Math.max(...past)) bests.push({ id, total: v, before: Math.max(...past) });
    }
  }
  return {
    week, played: list.length, provisional: list.filter((m) => !m.final).length, closest, top, bests,
    moves: after.filter((r) => r.played).map((r) => { const old = before.find((x) => x.id === r.id); return { id: r.id, from: had && old?.played ? old.rank : null, to: r.rank }; }),
    streaks: after.filter((r) => r.streak >= 2 && list.some((m) => m.final && m.winner === r.id)).map((r) => ({ id: r.id, n: r.streak })),
  };
}
