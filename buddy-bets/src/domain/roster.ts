import { parseDec, toNum } from "../engine/decimal.ts";
import { arr, cleanText, obj, oneOf } from "./schema.ts";
import { type Component, COMPONENT_IDS, type Position, POSITIONS } from "./stats.ts";
import { type Player, player, type Projection, projection, type Roster, roster } from "./types.ts";

/** Public team abbreviations, used only to recognise tokens in pasted text. */
export const TEAMS = ["ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE", "DAL", "DEN", "DET", "GB", "HOU", "IND", "JAX", "KC", "LAC", "LAR", "LV", "MIA", "MIN", "NE", "NO", "NYG", "NYJ", "PHI", "PIT", "SEA", "SF", "TB", "TEN", "WAS"];
const TEAM_SET = new Set([...TEAMS, "JAC", "WSH", "GNB", "KAN", "SFO", "NWE", "NOR", "TAM", "LVR", "FA"]);
const TEAM_FIX: Record<string, string> = { JAC: "JAX", WSH: "WAS", GNB: "GB", KAN: "KC", SFO: "SF", NWE: "NE", NOR: "NO", TAM: "TB", LVR: "LV" };
// The first few are common misreadings of QB, WR and TE in screenshots.
const POS_FIX: Record<string, Position> = { OB: "QB", "0B": "QB", VVR: "WR", "1E": "TE", "D/ST": "DST", DEF: "DST", "D/S": "DST", PK: "K", HB: "RB", FB: "RB", DE: "DL", DT: "DL", EDGE: "DL", CB: "DB", S: "DB", ILB: "LB", OLB: "LB" };
const SLOTS = new Set(["FLEX", "FLX", "W/R/T", "W/R", "R/W/T", "W/T", "SF", "SFLX", "SUPERFLEX", "OP", "BN", "BE", "BENCH", "IR", "TAXI"]);

export const MAX_ROWS = 300;
export const MAX_TEXT = 1_000_000;

export interface DraftRow {
  key: string; name: string; position: Position | ""; team: string; slot: string; playerId: string | null;
  comps: Projection["comps"]; opp: string; flags: string[];
  /** From matching against real players. */
  note?: string;
  /** Which team, when one screenshot shows two. */
  col?: number;
}
export interface ParseOutcome { rows: DraftRow[]; skipped: string[]; errors: string[]; owner: string }

let counter = 0;
export const blankRow = (p: Partial<DraftRow> = {}): DraftRow => ({ key: `r${++counter}`, name: "", position: "", team: "", slot: "", playerId: null, comps: {}, opp: "", flags: [], ...p });

export const nameKey = (n: string): string =>
  n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z0-9]+/g, "");
export const makePlayerId = (name: string, pos: Position): string => `p:${nameKey(name)}:${pos.toLowerCase()}`;

const asPos = (t: string): Position | null => (POSITIONS as readonly string[]).includes(t) ? (t as Position) : POS_FIX[t] ?? null;

/** Forgiving parser for text copied from (or read off) a roster page. */
export function parsePasted(text: string): ParseOutcome {
  if (text.length > MAX_TEXT) return { rows: [], skipped: [], errors: ["That's over 1 MB of text. Paste just the roster."], owner: "" };
  const rows: DraftRow[] = [];
  const skipped: string[] = [];
  let bench = false;
  let pending = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanText(raw, 300);
    if (!line) continue;
    if (/^(bench|reserves?|bench players)\b[:\s]*$/i.test(line)) { bench = true; pending = ""; continue; }
    if (/^(starters?|starting lineup|lineup|active)\b[:\s]*$/i.test(line)) { bench = false; pending = ""; continue; }
    let slot = "";
    let pos: Position | null = null;
    let team = "";
    let opp = "";
    let versus = false;
    const words: string[] = [];
    for (const tok of line.replace(/[()[\],;|•·\t]/g, " ").replace(/\s[-–—]\s|\s[-–—]|[-–—]\s/g, " ").split(/\s+/)) {
      const t = tok.replace(/[:.]+$/, "");
      if (!t || /^#?\d+[.)]?$/.test(tok)) continue;
      if (/^(vs|@|v|at)$/i.test(t) && words.length) { versus = true; continue; }
      const dash = /^([A-Z/]{1,4})-([A-Z/]{1,4})$/.exec(t);
      let used = true;
      for (const x of dash ? [dash[1], dash[2]] : [t.replace(/^@/, "")]) {
        const numbered = /^([A-Z/]{2,})\d$/.exec(x)?.[1];
        const u = numbered ?? x;
        const sf = u === "SF" && (words.length > 0 || dash);
        if (SLOTS.has(u) && !sf) slot = u === "BE" || u === "BENCH" ? "BN" : u;
        else if (TEAM_SET.has(u) && (words.length > 0 || pos)) { if (versus) opp ||= TEAM_FIX[u] ?? u; else team ||= TEAM_FIX[u] ?? u; }
        else if (asPos(u) && !(u === "S" && words.length)) { pos = asPos(u); if (!words.length && !slot) slot = pos!; }
        else if (TEAM_SET.has(u)) team ||= TEAM_FIX[u] ?? u;
        else used = false;
      }
      if (used) continue;
      if (/[\d%$]/.test(t) || /^(Q|O|D|IR|P|Proj|Final|Bye|pts|AM|PM|Sun|Mon|Thu|Sat|W|L)$/i.test(t)) continue;
      if (/^[\p{L}][\p{L}'’.-]*$/u.test(tok)) words.push(tok.replace(/,$/, ""));
    }
    const last = rows[rows.length - 1];
    if (!words.length) {
      if (last && ((pos && !last.position) || (team && !last.team && last.name))) {
        last.position ||= pos ?? "";
        last.team ||= team;
        last.opp ||= opp;
      } else if (slot || pos) pending = slot || pos!;
      else skipped.push(line);
      continue;
    }
    if (words.length === 1 && !pos && !team && !pending) { skipped.push(line); continue; }
    if (words.length > 5) { skipped.push(line); continue; }
    slot ||= pending;
    pending = "";
    const fromSlot = asPos(slot);
    rows.push(blankRow({ name: words.join(" ").slice(0, 60), position: pos ?? fromSlot ?? "", team, opp, slot: bench && slot !== "IR" ? "BN" : slot || pos || "" }));
    if (rows.length >= MAX_ROWS) { skipped.push("Anything past 300 players"); break; }
  }
  return { rows, skipped, errors: rows.length ? [] : ["No players found. Put one player on each line, like “WR Kez Arrowood NVA”."], owner: "" };
}

/** RFC 4180 style reader. Cells are only ever treated as text, never formulas. */
export function readCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\ufeff/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); out.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (quoted) throw new Error("A quoted cell never closes.");
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter((r) => r.some((c) => c.trim()));
}

const HEAD: Record<string, string> = {
  playername: "name", player: "name", name: "name", team: "team", nflteam: "team", position: "pos", pos: "pos", slot: "slot", lineupslot: "slot",
  playerid: "id", id: "id", owner: "owner", manager: "owner", opp: "opp", opponent: "opp",
};

export function parseCsv(text: string): ParseOutcome {
  const fail = (m: string): ParseOutcome => ({ rows: [], skipped: [], errors: [m], owner: "" });
  if (text.length > MAX_TEXT) return fail("That file is over 1 MB.");
  if (text.includes("\u0000")) return fail("That isn't a text file. Export the roster as CSV first.");
  let table: string[][];
  try { table = readCsv(text); } catch (e) { return fail((e as Error).message); }
  if (table.length < 2) return fail("The file needs a header row and at least one player.");
  if (table.length - 1 > MAX_ROWS) return fail(`The file has more than ${MAX_ROWS} rows.`);
  const cols = table[0].map((h) => {
    const k = h.trim().replace(/[\s_-]/g, "").toLowerCase();
    if (HEAD[k]) return HEAD[k];
    const m = /^(?:proj)?(.+?)(sd|spread)?$/.exec(k);
    const c = COMPONENT_IDS.find((x) => x.toLowerCase() === m?.[1]);
    return c ? `${m![2] ? "sd" : "mean"}:${c}` : "";
  });
  if (!cols.includes("name")) return fail("No player name column. Use the header playerName.");
  if (!cols.includes("pos")) return fail("No position column. Use the header position.");
  const rows: DraftRow[] = [];
  const errors: string[] = [];
  const skipped: string[] = [];
  let owner = "";
  table.slice(1).forEach((cells, i) => {
    const get = (k: string) => { const j = cols.indexOf(k); return j < 0 ? "" : cleanText((cells[j] ?? "").replace(/^'(?=[=+\-@])/, ""), 120); };
    const name = get("name").replace(/^[=+@-]+/, "").trim();
    if (!name) { skipped.push(`Row ${i + 2}: no player name`); return; }
    const posText = get("pos").toUpperCase();
    const r = blankRow({ name: name.slice(0, 60), position: asPos(posText) ?? "", team: get("team").toUpperCase().slice(0, 5), slot: get("slot").toUpperCase().slice(0, 10), opp: get("opp").toUpperCase().replace(/^(@|VS\.?\s*)/, "").slice(0, 5), playerId: get("id") || null });
    if (posText && !r.position) r.flags.push(`Unknown position “${posText.slice(0, 10)}”`);
    owner ||= get("owner");
    cols.forEach((c, j) => {
      const [kind, comp] = c.split(":") as [string, Component];
      const cell = (cells[j] ?? "").trim();
      if (!comp || !cell) return;
      const v = parseDec(cell);
      if (!v.ok) { errors.push(`Row ${i + 2}, ${table[0][j].trim()}: ${v.error}`); return; }
      const e = (r.comps[comp] ??= { mean: NaN, sd: null, sdAssumed: false });
      if (kind === "sd") e.sd = toNum(v.value); else e.mean = toNum(v.value);
    });
    for (const c of Object.keys(r.comps) as Component[]) if (Number.isNaN(r.comps[c]!.mean)) { delete r.comps[c]; errors.push(`Row ${i + 2}: ${c} has a spread but no projection.`); }
    rows.push(r);
  });
  return { rows, skipped, errors, owner };
}

/** Attach review flags: missing fields, duplicates, and names that could be two people. */
export function reviewRows(rows: DraftRow[], players: Record<string, Player>): DraftRow[] {
  const seen = new Map<string, number>();
  const known = Object.values(players);
  return rows.map((r) => {
    const flags: string[] = r.flags.filter((f) => f.startsWith("Unknown position") && !r.position);
    if (!r.name.trim()) flags.push("Needs a name");
    if (!r.position) flags.push("Needs a position");
    const nk = nameKey(r.name);
    if (nk && r.position) {
      const pid = r.playerId ?? makePlayerId(r.name, r.position);
      if (seen.has(pid)) flags.push("Duplicate, will be added once");
      seen.set(pid, 1);
    }
    const twins = nk ? known.filter((p) => nameKey(p.name) === nk && (p.position !== r.position || (p.team && r.team && p.team !== r.team))) : [];
    if (twins.length && r.position) flags.push(`Same name as ${twins[0].name} (${[twins[0].position, twins[0].team].filter(Boolean).join(", ")}). Check it's the right player`);
    if (r.note) flags.push(r.note);
    return { ...r, flags };
  });
}

export const blocking = (r: DraftRow): boolean => !r.name.trim() || !r.position;

/** Turn reviewed rows into players and slots, one entry per stable id. */
export function commitRows(rows: DraftRow[], players: Record<string, Player>, demo = false): { players: Player[]; slots: Roster["slots"]; ids: string[] } {
  const out = new Map<string, Player>();
  const slots: Roster["slots"] = [];
  const ids: string[] = [];
  for (const r of rows) {
    if (blocking(r)) throw new Error(`${r.name || "A row"} still needs a name or position.`);
    const pos = r.position as Position;
    const pid = r.playerId ? cleanText(r.playerId, 100).replace(/[^\w:.\- ]/g, "_") : makePlayerId(r.name, pos);
    ids.push(pid);
    if (out.has(pid)) continue;
    const old = players[pid];
    out.set(pid, player({ id: pid, name: r.name, position: pos, team: (r.team || old?.team || "").toUpperCase(), demo }));
    slots.push({ playerId: pid, slot: r.slot || pos });
  }
  return { players: [...out.values()], slots, ids };
}

const csvCell = (v: string): string => {
  const safe = /^[=+\-@\t]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function rosterToCsv(r: Roster, players: Record<string, Player>, projections: Record<string, Projection>, season: number, week: number): string {
  const used = COMPONENT_IDS.filter((c) => r.slots.some((s) => projections[`${s.playerId}|${season}|${week}`]?.comps[c]));
  const head = ["playerName", "team", "position", "slot", "playerId", "owner", "opponent", ...used.flatMap((c) => [c, `${c}_sd`])];
  const lines = r.slots.map((s) => {
    const p = players[s.playerId];
    const j = projections[`${s.playerId}|${season}|${week}`];
    return [p.name, p.team, p.position, s.slot, p.id, r.owner, j?.opp ?? "", ...used.flatMap((c) => [j?.comps[c]?.mean ?? "", j?.comps[c]?.sd ?? ""].map(String))].map(csvCell).join(",");
  });
  return [head.join(","), ...lines].join("\n") + "\n";
}

const rosterFile = obj({ kind: oneOf(["buddy-bets-roster"]), roster, players: arr(player, 60), projections: arr(projection, 400) });
export const exportRoster = (r: Roster, players: Record<string, Player>, projections: Record<string, Projection>): string =>
  JSON.stringify({ kind: "buddy-bets-roster", roster: r, players: r.slots.map((s) => players[s.playerId]), projections: Object.values(projections).filter((p) => r.slots.some((s) => s.playerId === p.playerId)) }, null, 2);
export function importRoster(text: string): { roster: Roster; players: Player[]; projections: Projection[] } {
  if (text.length > MAX_TEXT) throw new Error("That file is over 1 MB.");
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new Error("That file isn't valid JSON."); }
  const f = rosterFile(j);
  const ids = new Set(f.players.map((p) => p.id));
  if (f.roster.slots.some((s) => !ids.has(s.playerId))) throw new Error("The file lists a player it doesn't describe.");
  if (new Set(f.roster.slots.map((s) => s.playerId)).size !== f.roster.slots.length) throw new Error("The file lists a player twice.");
  return f;
}

/** Mean and sample spread from past games. Needs at least three. */
export function fromHistory(text: string): { ok: true; mean: number; sd: number; n: number } | { ok: false; error: string } {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  const v: number[] = [];
  for (const p of parts) { const r = parseDec(p); if (!r.ok) return { ok: false, error: r.error }; v.push(toNum(r.value)); }
  if (v.length < 3) return { ok: false, error: "Enter at least three past games." };
  if (v.length > 200) return { ok: false, error: "Enter 200 games or fewer." };
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1));
  return { ok: true, mean: Math.round(mean * 100) / 100, sd: Math.round(sd * 100) / 100, n: v.length };
}
