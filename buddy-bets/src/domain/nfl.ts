import { type Component, type Position, relevantComponents, type StatDefinition } from "./stats.ts";
import { type DraftRow, nameKey } from "./roster.ts";
import type { Projection } from "./types.ts";

/**
 * Season stats from nflverse (CC BY 4.0), cut down to what the app uses.
 * Everything in this file is pure: src/providers/nfl.ts does the downloading.
 */
export type Line = Partial<Record<Component, number>>;
export interface NflPlayer { id: string; name: string; position: Position; team: string; roster: string; /** Same person at Sleeper, when known. */ sleeper?: string }
export interface NflGame { week: number; opp: string; line: Line }
export interface NflData {
  season: number; fetchedAt: string;
  /** Last week with player stats in it. */
  throughWeek: number;
  players: NflPlayer[]; games: Record<string, NflGame[]>;
  /** week -> team -> opponent */
  schedule: Record<number, Record<string, string>>;
  /** Games with their kickoff in UTC, when the schedule has times. */
  slate: { id: string; week: number; home: string; away: string; kickoff: string }[];
  /** week -> player id -> Out, Doubtful or Questionable */
  injuries: Record<number, Record<string, string>>;
}

export const fixTeam = (t: string): string => (t === "LA" ? "LAR" : t);
export const POS: Record<string, Position> = { QB: "QB", RB: "RB", FB: "RB", WR: "WR", TE: "TE", K: "K" };

function cells(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let i = 0;
  while (i <= line.length) {
    if (line[i] === '"') {
      let s = "";
      i++;
      for (;;) {
        const j = line.indexOf('"', i);
        if (j < 0) { s += line.slice(i); i = line.length; break; }
        s += line.slice(i, j);
        i = j + 1;
        if (line[i] === '"') { s += '"'; i++; } else break;
      }
      out.push(s);
      i++;
    } else {
      const j = line.indexOf(",", i);
      if (j < 0) { out.push(line.slice(i)); break; }
      out.push(line.slice(i, j));
      i = j + 1;
    }
  }
  return out;
}

export function table(csv: string, need: string[]): (f: (get: (k: string) => string) => void) => void {
  const lines = csv.split(/\r?\n/);
  const head = cells(lines[0] ?? "");
  const at = new Map(head.map((h, i) => [h, i]));
  const gone = need.filter((n) => !at.has(n));
  if (gone.length) throw new Error(`The stats file has changed and is missing ${gone.slice(0, 3).join(", ")}.`);
  return (f) => { for (let i = 1; i < lines.length; i++) if (lines[i]) { const c = cells(lines[i]); f((k) => c[at.get(k)!] ?? ""); } };
}

/** NFL schedules are printed in US Eastern time. Daylight time runs from the second Sunday of March to the first of November. */
export function etToUtc(day: string, time: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day);
  const t = /^(\d{1,2}):(\d\d)$/.exec(time);
  if (!m || !t) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const sunday = (month: number, nth: number) => { const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay(); return 1 + ((7 - first) % 7) + (nth - 1) * 7; };
  const summer = (mo > 3 && mo < 11) || (mo === 3 && d >= sunday(3, 2)) || (mo === 11 && d < sunday(11, 1));
  return new Date(Date.UTC(y, mo - 1, d, Number(t[1]) + (summer ? 4 : 5), Number(t[2]))).toISOString();
}

export const COLS: [Component, string[]][] = [
  ["passYds", ["passing_yards"]], ["passTD", ["passing_tds"]], ["comp", ["completions"]], ["att", ["attempts"]], ["int", ["passing_interceptions"]],
  ["rushYds", ["rushing_yards"]], ["rushTD", ["rushing_tds"]], ["car", ["carries"]], ["recYds", ["receiving_yards"]], ["recTD", ["receiving_tds"]], ["rec", ["receptions"]], ["tgt", ["targets"]],
  ["fumLost", ["sack_fumbles_lost", "rushing_fumbles_lost", "receiving_fumbles_lost"]], ["fg", ["fg_made"]], ["xp", ["pat_made"]],
];

export function buildNfl(raw: { /** Null before a season's first stats are out. */ stats: string | null; games: string; rosters: string; injuries: string | null }, season: number, fetchedAt: string): NflData {
  const out: NflData = { season, fetchedAt, throughWeek: 0, players: [], games: {}, schedule: {}, slate: [], injuries: {} };
  const latest = new Map<string, NflPlayer & { week: number }>();
  table(raw.rosters, ["gsis_id", "full_name", "position", "team", "status", "week"])((g) => {
    const position = POS[g("position")];
    const id = g("gsis_id");
    const week = Number(g("week")) || 0;
    if (!position || !id || (latest.get(id)?.week ?? -1) > week) return;
    latest.set(id, { id, name: g("full_name"), position, team: fixTeam(g("team")), roster: g("status"), week, ...(g("sleeper_id") ? { sleeper: g("sleeper_id") } : {}) });
  });
  if (raw.stats !== null) table(raw.stats, ["player_id", "player_display_name", "position", "team", "opponent_team", "week", "season_type", ...COLS.flatMap(([, c]) => c)])((g) => {
    const position = POS[g("position")];
    if (!position || g("season_type") !== "REG") return;
    const id = g("player_id");
    const week = Number(g("week"));
    const line: Line = {};
    const show = relevantComponents(position);
    for (const [c, cols] of COLS) if (show.includes(c)) line[c] = cols.reduce((t, k) => t + (Number(g(k)) || 0), 0);
    (out.games[id] ??= []).push({ week, opp: fixTeam(g("opponent_team")), line });
    out.throughWeek = Math.max(out.throughWeek, week);
    if (!latest.has(id)) latest.set(id, { id, name: g("player_display_name"), position, team: fixTeam(g("team")), roster: "", week });
  });
  for (const v of Object.values(out.games)) v.sort((a, b) => a.week - b.week);
  out.players = [...latest.values()].map(({ week: _week, ...p }) => p);
  table(raw.games, ["season", "week", "game_type", "away_team", "home_team"])((g) => {
    if (Number(g("season")) !== season) return;
    const kickoff = etToUtc(g("gameday"), g("gametime"));
    if (g("game_id") && kickoff) out.slate.push({ id: g("game_id"), week: Number(g("week")), home: fixTeam(g("home_team")), away: fixTeam(g("away_team")), kickoff });
    if (g("game_type") !== "REG") return;
    const w = (out.schedule[Number(g("week"))] ??= {});
    const a = fixTeam(g("away_team"));
    const h = fixTeam(g("home_team"));
    w[a] = h;
    w[h] = a;
  });
  if (raw.injuries) table(raw.injuries, ["week", "gsis_id", "report_status"])((g) => { if (g("report_status")) (out.injuries[Number(g("week"))] ??= {})[g("gsis_id")] = g("report_status"); });
  return out;
}

/* ---------- finding players by name ---------- */

const last = (n: string): string => { const w = n.replace(/[.,]/g, "").split(/\s+/).filter((x) => !/^(jr|sr|ii|iii|iv|v)$/i.test(x)); return nameKey(w.slice(1).join(" ")); };

export interface Finder { data: NflData; full: Map<string, NflPlayer[]>; short: Map<string, NflPlayer[]>; keys: string[]; played: (id: string) => number }
export function makeFinder(data: NflData): Finder {
  const full = new Map<string, NflPlayer[]>();
  const short = new Map<string, NflPlayer[]>();
  const put = (m: Map<string, NflPlayer[]>, k: string, p: NflPlayer) => { if (k) m.set(k, [...(m.get(k) ?? []), p]); };
  for (const p of data.players) { put(full, nameKey(p.name), p); put(short, nameKey(p.name)[0] + last(p.name), p); }
  return { data, full, short, keys: [...full.keys()], played: (id) => data.games[id]?.length ?? 0 };
}

function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); low = Math.min(low, cur[j]); }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

export type Match = { player: NflPlayer; how: "exact" | "initial" | "close"; other?: NflPlayer } | { ambiguous: NflPlayer[] } | null;

function narrow(c: NflPlayer[], pos: string, team: string, f: Finder): NflPlayer[] {
  let r = c;
  for (const t of [(p: NflPlayer) => !pos || p.position === pos, (p: NflPlayer) => !team || p.team === team]) { const x = r.filter(t); if (x.length) r = x; }
  if (r.length > 1) { const active = r.filter((p) => f.played(p.id) > 0); if (active.length) r = active; }
  return r;
}

const workload = (d: NflData, id: string): number => (d.games[id] ?? []).reduce((t, g) => t + (g.line.att ?? 0) + (g.line.car ?? 0) + (g.line.tgt ?? 0) + (g.line.fg ?? 0), 0);
const checkNote = (m: Exclude<Match, null | { ambiguous: NflPlayer[] }>, read: string): string =>
  m.other ? `Check this one. It could also be ${m.other.name} (${m.other.position}, ${m.other.team})` : m.how === "close" ? `Read as “${read}”` : "";

export function findPlayer(f: Finder, name: string, pos = "", team = ""): Match {
  const k = nameKey(name);
  if (k.length < 3) return null;
  const pickOne = (c: NflPlayer[] | undefined, how: "exact" | "initial" | "close", strict: boolean): Match => {
    if (!c?.length) return null;
    const r = narrow(c, pos, team, f);
    if (strict && r.length === 1 && ((pos && r[0].position !== pos) || (team && r[0].team !== team && !(pos && r[0].position === pos)))) return null;
    if (r.length === 1) return { player: r[0], how };
    // Two real players can share an initial, last name, position and team.
    // Take a clear starter over a rarely used one, and tell the person.
    const [a, b] = [...r].sort((x, y) => workload(f.data, y.id) - workload(f.data, x.id));
    return workload(f.data, a.id) >= 2.5 * Math.max(1, workload(f.data, b.id)) ? { player: a, how, other: b } : { ambiguous: r };
  };
  const exact = pickOne(f.full.get(k), "exact", false);
  if (exact) return exact;
  if (/^[A-Za-z]\.?\s*[A-Z]/.test(name.trim()) && /^[A-Za-z](\.|\s)/.test(name.trim())) {
    const w = name.trim().replace(/^([A-Za-z])\.?\s*/, "$1 ");
    const ini = pickOne(f.short.get(w[0].toLowerCase() + nameKey(w.slice(2))), "initial", true);
    if (ini) return ini;
  }
  if (k.length < 7) return null;
  const max = k.length >= 11 ? 2 : 1;
  let best = max + 1;
  let hits: NflPlayer[] = [];
  for (const x of f.keys) {
    const d = distance(k, x, Math.min(max, best));
    if (d < best) { best = d; hits = [...f.full.get(x)!]; } else if (d === best && d <= max) hits.push(...f.full.get(x)!);
  }
  return best <= max ? pickOne(hits, "close", true) : null;
}

/**
 * The one NFL player this must be, or null. Settling and sharing need certainty,
 * so a close spelling or a second candidate is a no.
 */
export function exactPlayer(f: Finder, p: { name: string; position: string; team: string }): NflPlayer | null {
  const m = findPlayer(f, p.name, p.position, p.team);
  return m && "player" in m && m.how === "exact" && !m.other && m.player.position === p.position && (!p.team || m.player.team === p.team) ? m.player : null;
}
/** Tie a challenge to real players and games, so it can settle itself. */
export function autoFor(f: Finder, c: { week: number; season: number; demo: boolean; sideA: { id: string; name: string; position: string; team: string }[]; sideB: { id: string; name: string; position: string; team: string }[] }): { v: 1; players: Record<string, { nfl: string; game: string }> } | null {
  if (c.demo || c.season !== f.data.season) return null;
  const players: Record<string, { nfl: string; game: string }> = {};
  for (const p of [...c.sideA, ...c.sideB]) {
    const x = exactPlayer(f, p);
    const g = x && f.data.slate.find((y) => y.week === c.week && (y.home === x.team || y.away === x.team));
    if (!x || !g) return null;
    players[p.id] = { nfl: x.id, game: g.id };
  }
  return { v: 1, players };
}

/** Correct names, positions and teams against this season's players. */
export function matchRows(f: Finder, rows: DraftRow[]): DraftRow[] {
  return rows.map((r) => {
    if (!r.name.trim() || r.position === "DST" || r.playerId?.startsWith("demo-")) return r;
    const m = findPlayer(f, r.name, r.position, r.team);
    if (!m) return { ...r, note: ["DL", "LB", "DB"].includes(r.position) ? "" : `Not found among ${f.data.season} players, so no stats will fill in` };
    if ("ambiguous" in m) return { ...r, note: `Could be ${m.ambiguous.slice(0, 3).map((p) => `${p.name} (${p.position}, ${p.team})`).join(" or ")}. Add the team or full name` };
    const p = m.player;
    return { ...r, name: p.name, position: p.position, team: p.team, slot: r.slot === r.position ? p.position : r.slot || p.position, note: checkNote(m, r.name) };
  });
}

export interface Scan { rows: DraftRow[]; twoTeams: boolean }
const SLOT = /^(QB|RB|WR|TE|K|FLEX|FLX|W\/?R\/?T|WRT|SF|SFLEX|OP|BN|BE|BENCH|IR|DST|D\/ST|DEF)\d?$/;
const HINT_TEAM = /^(ARI|ATL|BAL|BUF|CAR|CHI|CIN|CLE|DAL|DEN|DET|GB|HOU|IND|JAX|JAC|KC|LAC|LAR|LA|LV|MIA|MIN|NE|NO|NYG|NYJ|PHI|PIT|SEA|SF|TB|TEN|WAS|WSH)$/;
const TEAM_ALIAS: Record<string, string> = { JAC: "JAX", LA: "LAR", WSH: "WAS" };

/**
 * Find players anywhere in messy screenshot text. It looks for names from this
 * season's list, so icons, scores and headings around them don't matter.
 */
export function scanText(f: Finder, text: string, make: (p: Partial<DraftRow>) => DraftRow): Scan {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/[|()[\]{}<>~_=*•·©®™"“”,;:]/g, " ").replace(/\s+[-–—]+\s+|\s[-–—]|[-–—]\s/g, " ").trim());
  const words = lines.map((l) => l.split(/\s+/).filter(Boolean));
  const found: { row: DraftRow; line: number; col: number }[] = [];
  const seen = new Set<string>();
  let bench = false;
  let pending = "";
  words.forEach((w, n) => {
    if (w.length <= 3 && /^(bench|reserves?)$/i.test(w[0] ?? "")) { bench = true; pending = ""; return; }
    if (w.length <= 3 && /^starters?$/i.test(w[0] ?? "")) { bench = false; pending = ""; return; }
    const near = [...w, ...(words[n + 1] ?? [])];
    let col = 0;
    let hit = false;
    for (let i = 0; i < w.length; i++) {
      for (const size of [3, 2, 1]) {
        const part = w.slice(i, i + size);
        if (part.length < size || !/^[A-Za-z]/.test(part[0]) || part.some((x) => /\d/.test(x)) || (size > 1 && (SLOT.test(part[0]) || SLOT.test(part[part.length - 1])))) continue;
        if (size === 1 && !/^[A-Z]\.[A-Z][a-z'’-]+/.test(part[0])) continue;
        // Hints for this name sit after it, on the same line or the next one.
        const after = [...w.slice(i + size), ...(words[n + 1] ?? [])];
        const team = after.map((x) => x.toUpperCase()).find((x) => HINT_TEAM.test(x)) ?? "";
        const pos = near.map((x) => x.replace(/\d$/, "")).filter((x) => /^(QB|RB|WR|TE|K)$/.test(x));
        const hint = pos.length === 1 || new Set(pos).size === 1 ? pos[0] : "";
        const m = findPlayer(f, part.join(" "), hint, TEAM_ALIAS[team] ?? team);
        if (!m || ("player" in m && m.how === "close" && size === 1)) continue;
        if ("player" in m && m.how === "close" && part.join("").length < 9) continue;
        const p = "player" in m ? m.player : null;
        const id = p?.id ?? part.join(" ").toLowerCase();
        hit = true;
        if (!seen.has(id)) {
          seen.add(id);
          const lead = w.slice(0, i).find((x) => SLOT.test(x))?.replace(/\d$/, "") ?? pending;
          const slot = bench ? (lead === "IR" ? "IR" : "BN") : /^(BE|BENCH|BN)$/.test(lead) ? "BN" : /^(FLX|W\/?R\/?T|WRT)$/.test(lead) ? "FLEX" : /^(SFLEX|OP)$/.test(lead) ? "SF" : lead;
          found.push({ line: n, col, row: p
            ? make({ name: p.name, position: p.position, team: p.team, slot: slot && !/^(DST|D\/ST|DEF)$/.test(slot) ? slot : p.position, note: "player" in m! ? checkNote(m, part.join(" ")) : "" })
            : make({ name: part.join(" "), position: (hint as Position) || "", team: TEAM_ALIAS[team] ?? team, slot: slot || hint }) });
        }
        col++;
        i += size - 1;
        break;
      }
    }
    const only = w.length <= 2 && w.some((x) => SLOT.test(x)) && !hit;
    pending = only ? w.find((x) => SLOT.test(x))!.replace(/\d$/, "") : hit ? "" : pending;
  });
  const pairs = found.filter((x) => x.col === 1).length;
  const twoTeams = pairs >= 3 && pairs >= found.length * 0.3;
  return { twoTeams, rows: found.map((x) => ({ ...x.row, col: x.col > 0 ? 1 : 0 })) };
}

/** Combine passes over one picture: the fullest leads, others add who it missed. */
export function mergeScans(scans: Scan[]): Scan {
  const good = (s: Scan) => s.rows.filter((r) => r.position && r.team && !/^[A-Z]\.? /.test(r.name)).length;
  const [lead, ...rest] = [...scans].sort((a, b) => Number(b.twoTeams) - Number(a.twoTeams) || good(b) - good(a));
  if (!lead) return { rows: [], twoTeams: false };
  const id = (r: DraftRow) => `${nameKey(r.name)}|${r.position}`;
  const have = new Set(lead.rows.map(id));
  const extra = lead.twoTeams ? [] : rest.flatMap((s) => s.rows).filter((r) => r.position && r.team && !/^[A-Z]\.? /.test(r.name) && !have.has(id(r)) && have.add(id(r)));
  // A half-read name is noise once another pass has resolved the same last name.
  const lasts = new Set(extra.map((r) => last(r.name)));
  return { twoTeams: lead.twoTeams, rows: [...lead.rows.filter((r) => !(/^[A-Z]\.? /.test(r.name) && lasts.has(last(r.name)))), ...extra] };
}

export interface Teams { rows: DraftRow[]; /** The other side of a matchup, once a picture has shown one. */ rest: DraftRow[] | null }
const rowId = (r: DraftRow): string => `${nameKey(r.name)}|${r.position}`;
const overlap = (a: DraftRow[], b: DraftRow[] | null): number => { const ids = new Set((b ?? []).map(rowId)); return a.filter((r) => ids.has(rowId(r))).length; };

function addRows(to: DraftRow[], more: DraftRow[], not: DraftRow[] | null): DraftRow[] {
  const out = to.filter((r) => r.name.trim());
  const taken = new Set((not ?? []).map(rowId));
  for (const r of more) {
    const i = out.findIndex((x) => rowId(x) === rowId(r));
    // A scrolled screenshot often repeats players. Keep the more telling slot.
    if (i >= 0) { if ((!out[i].slot || out[i].slot === out[i].position) && r.slot && r.slot !== r.position) out[i] = { ...out[i], slot: r.slot }; } else if (!taken.has(rowId(r))) out.push(r);
  }
  return out;
}

/**
 * Add one more picture to what's been read so far. Overlapping players decide
 * which team a picture belongs to; `flipped` breaks ties after a side switch.
 */
export function joinScan(now: Teams, scan: Scan, flipped = false): Teams {
  const two = scan.twoTeams || (!!now.rest && scan.rows.some((r) => r.col));
  let mine = two ? scan.rows.filter((r) => !r.col) : scan.rows;
  let theirs = two ? scan.rows.filter((r) => r.col) : [];
  const straight = overlap(mine, now.rows) + overlap(theirs, now.rest);
  const crossed = overlap(mine, now.rest) + overlap(theirs, now.rows);
  if (crossed > straight || (two && crossed === straight && flipped)) [mine, theirs] = [theirs, mine];
  const rows = addRows(now.rows, mine, now.rest);
  return { rows, rest: now.rest || theirs.length ? addRows(now.rest ?? [], theirs, rows) : null };
}

/* ---------- estimating a week from past games ---------- */

export const WINDOW = 10;
export const HALF_LIFE = 6;
export const MIN_GAMES = 3;

/**
 * estimate = a + b * recent average;  variance = phi * estimate.
 * Fitted on every 2025 regular-season game after a player's third, then checked
 * on 2026 through week 16. See scripts/fit-projections.py.
 */
export const FIT: Partial<Record<Position, Partial<Record<Component, [a: number, b: number, phi: number]>>>> = {
  QB: { passYds: [106.3, 0.498, 30.5], comp: [10.55, 0.435, 2.6], att: [16.88, 0.42, 3.6], passTD: [0.904, 0.361, 1], int: [0.532, 0.141, 1], rushYds: [5.77, 0.649, 16.5], car: [0.97, 0.714, 1.45], rushTD: [0.099, 0.443, 1], fumLost: [0.15, 0, 1] },
  RB: { rushYds: [7.23, 0.856, 23], car: [1.27, 0.897, 2.6], rushTD: [0.221, 0.383, 1.12], recYds: [4.18, 0.679, 21], rec: [0.377, 0.766, 1.3], tgt: [0.411, 0.796, 1.38], recTD: [0.082, 0.218, 1], fumLost: [0.037, 0.078, 1] },
  WR: { recYds: [6.85, 0.791, 27], rec: [0.381, 0.833, 1.38], tgt: [0.606, 0.847, 1.56], recTD: [0.109, 0.44, 1], fumLost: [0.018, 0, 1] },
  TE: { recYds: [6.34, 0.806, 20], rec: [0.545, 0.812, 1.25], tgt: [0.673, 0.841, 1.27], recTD: [0.118, 0.391, 1], fumLost: [0.015, 0.1, 1] },
  K: { fg: [1.57, 0.077, 1], xp: [1.219, 0.445, 1] },
};

export const recentGames = (d: NflData, id: string, beforeWeek: number, n = WINDOW): NflGame[] => (d.games[id] ?? []).filter((g) => g.week < beforeWeek).slice(-n);

export function weighted(games: NflGame[], c: Component): number {
  let t = 0;
  let w = 0;
  games.forEach((g, i) => { const k = 0.5 ** ((games.length - 1 - i) / HALF_LIFE); t += k * (g.line[c] ?? 0); w += k; });
  return w ? t / w : 0;
}

const r2 = (x: number): number => Math.round(x * 100) / 100;

export function weekStatus(d: NflData, p: NflPlayer, week: number): Projection["status"] {
  if (d.schedule[week] && !d.schedule[week][p.team]) return "bye";
  const i = d.injuries[week]?.[p.id];
  if (i === "Out") return "inactive";
  // Reserve and released players only matter for games that haven't been played.
  if (week > d.throughWeek && ["RES", "CUT", "RET", "SUS", "PUP", "NFI"].includes(p.roster)) return "inactive";
  return i === "Doubtful" || i === "Questionable" ? "questionable" : "active";
}

export type Estimated = { ok: true; projection: Projection; games: number } | { ok: false; why: string };

/** A projection for one week, from games before that week only. */
export function estimateWeek(d: NflData, p: NflPlayer, playerId: string, week: number, at: string): Estimated {
  const g = recentGames(d, p.id, week);
  const fit = FIT[p.position];
  const base = { playerId, season: d.season, week, opp: d.schedule[week]?.[p.team] ?? "", status: weekStatus(d, p, week), origin: "stats" as const, updatedAt: at };
  if (!fit || g.length < MIN_GAMES) return { ok: false, why: `${p.name} has played ${g.length} game${g.length === 1 ? "" : "s"} this season. Estimates need at least ${MIN_GAMES}.` };
  const comps: Projection["comps"] = {};
  for (const [c, [a, b, phi]] of Object.entries(fit) as [Component, [number, number, number]][]) {
    const mean = Math.max(0.01, a + b * weighted(g, c));
    comps[c] = { mean: r2(mean), sd: phi === 1 ? null : r2(Math.sqrt(phi * mean)), sdAssumed: false };
  }
  return { ok: true, games: g.length, projection: { ...base, comps } };
}

/** The last few totals for a plain stat, newest first. */
export function recentTotals(d: NflData, id: string, stat: StatDefinition, beforeWeek: number, n = 5): number[] | null {
  if (stat.aggregate !== "sum" || stat.components.some((c) => c === "longRec" || c === "longRush" || c === "sacks" || c === "tackles")) return null;
  const g = recentGames(d, id, beforeWeek, n);
  return g.length ? g.map((x) => stat.components.reduce((t, c) => t + (x.line[c] ?? 0), 0)).reverse() : null;
}

/** What a player really did in one week, if his team's stats are in. */
export const weekLine = (d: NflData, id: string, week: number): Line | null => d.games[id]?.find((g) => g.week === week)?.line ?? null;
