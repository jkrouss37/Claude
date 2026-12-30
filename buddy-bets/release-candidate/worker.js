// src/engine/decimal.ts
var MAX_LEN = 40;
var norm = (n, s) => {
  while (s > 0 && n % 10n === 0n) {
    n /= 10n;
    s--;
  }
  return { n, s };
};
function parseDec(input) {
  const t = input.trim().replace(/[\u2212\u2013\u2014]/g, "-").replace(/,/g, "");
  if (!t) return { ok: false, error: "Enter a number, such as +29.5 or -7.75." };
  if (t.length > MAX_LEN) return { ok: false, error: `Use ${MAX_LEN} characters or fewer.` };
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d{1,2}))?$/i.exec(t);
  if (!m || !m[2] && !m[3]) return { ok: false, error: `\u201C${t}\u201D isn't a number.` };
  const frac = m[3] ?? "";
  let n = BigInt((m[2] || "0") + frac);
  let s = frac.length - Number(m[4] ?? 0);
  if (s < 0) {
    n *= 10n ** BigInt(-s);
    s = 0;
  }
  if (m[1] === "-") n = -n;
  return { ok: true, value: norm(n, s) };
}
function dec(v) {
  const r = parseDec(String(v));
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
var ZERO = { n: 0n, s: 0 };
var neg = (a) => ({ n: -a.n, s: a.s });
function add(a, b) {
  const s = Math.max(a.s, b.s);
  return norm(a.n * 10n ** BigInt(s - a.s) + b.n * 10n ** BigInt(s - b.s), s);
}
var sub = (a, b) => add(a, neg(b));
var mul = (a, b) => norm(a.n * b.n, a.s + b.s);
var sign = (a) => a.n > 0n ? 1 : a.n < 0n ? -1 : 0;
var cmp = (a, b) => sign(sub(a, b));
var isInt = (a) => norm(a.n, a.s).s === 0;
function decStr(a) {
  const { n, s } = norm(a.n, a.s);
  const abs = (n < 0n ? -n : n).toString().padStart(s + 1, "0");
  const body = s ? `${abs.slice(0, -s)}.${abs.slice(-s)}` : abs;
  return n < 0n ? `-${body}` : body;
}
var signed = (a) => sign(a) > 0 ? `+${decStr(a)}` : decStr(a);

// src/domain/stats.ts
var COMPONENTS = {
  passYds: { label: "Passing yards", unit: "yds", kind: "yards", hint: 65 },
  passTD: { label: "Passing TDs", unit: "TD", kind: "count" },
  comp: { label: "Completions", unit: "comp", kind: "count" },
  att: { label: "Pass attempts", unit: "att", kind: "count" },
  int: { label: "Interceptions thrown", unit: "INT", kind: "count" },
  rushYds: { label: "Rushing yards", unit: "yds", kind: "yards", hint: 28 },
  rushTD: { label: "Rushing TDs", unit: "TD", kind: "count" },
  car: { label: "Carries", unit: "car", kind: "count" },
  recYds: { label: "Receiving yards", unit: "yds", kind: "yards", hint: 30 },
  recTD: { label: "Receiving TDs", unit: "TD", kind: "count" },
  rec: { label: "Receptions", unit: "rec", kind: "count" },
  tgt: { label: "Targets", unit: "tgt", kind: "count" },
  fumLost: { label: "Fumbles lost", unit: "fum", kind: "count" },
  sacks: { label: "Sacks", unit: "sacks", kind: "half" },
  tackles: { label: "Tackles", unit: "tkl", kind: "count" },
  fg: { label: "Field goals made", unit: "FG", kind: "count" },
  xp: { label: "Extra points made", unit: "XP", kind: "count" },
  longRec: { label: "Longest reception", unit: "yds", kind: "yards", hint: 11 },
  longRush: { label: "Longest rush", unit: "yds", kind: "yards", hint: 8 }
};
var COMPONENT_IDS = Object.keys(COMPONENTS);
var POSITIONS = ["QB", "RB", "WR", "TE", "K", "DST", "DL", "LB", "DB"];
var SKILL = ["QB", "RB", "WR", "TE"];
var CATCH = ["RB", "WR", "TE"];
var IDP = ["DL", "LB", "DB"];
var OFFICIAL = "Final box-score value. Overtime counts.";
var FANTASY_SCALE = 1e4;
function st(id3, label, short, category, unit, components, positions, step2, definition, more = {}) {
  return { id: id3, label, short, category, unit, components, positions, step: step2, definition, settlement: OFFICIAL, aggregate: "sum", scale: 1, ...more };
}
var FANTASY_COMPS = COMPONENT_IDS.filter((c) => c !== "longRec" && c !== "longRush");
var fantasy = (id3, label, short, rule, d) => st(
  id3,
  label,
  short,
  "Fantasy",
  "pts",
  FANTASY_COMPS,
  [...SKILL, "K", ...IDP],
  0.5,
  `${d} Each player is scored on their own, then the side is added up.`,
  { aggregate: "fantasy", rule, scale: FANTASY_SCALE, settlement: "Points from final stats and the scoring rules saved with the challenge." }
);
var STATS = [
  fantasy("fpPPR", "Fantasy points, full PPR", "PPR points", "ppr", "One point per reception."),
  fantasy("fpHalf", "Fantasy points, half PPR", "Half-PPR points", "half", "Half a point per reception."),
  fantasy("fpStd", "Fantasy points, standard", "Standard points", "standard", "No points for receptions."),
  fantasy("fpCustom", "Fantasy points, your scoring", "Custom points", "custom", "Uses the weights and bonuses in your scoring settings."),
  st("passYds", "Passing yards", "Pass yds", "Passing", "yds", ["passYds"], ["QB"], 5, "Gross passing yards; sack yardage isn't subtracted. Can be negative."),
  st("passTD", "Passing TDs", "Pass TDs", "Passing", "TD", ["passTD"], ["QB"], 0.5, "Touchdown passes thrown."),
  st("comp", "Completions", "Completions", "Passing", "comp", ["comp"], ["QB"], 1, "Completed passes."),
  st("att", "Pass attempts", "Attempts", "Passing", "att", ["att"], ["QB"], 1, "Passes thrown, not counting sacks."),
  st("int", "Interceptions thrown", "INTs", "Passing", "INT", ["int"], ["QB"], 0.5, "Passes intercepted. The higher total wins, so more is \u201Cbetter\u201D here."),
  st("rushYds", "Rushing yards", "Rush yds", "Rushing", "yds", ["rushYds"], ["QB", "RB"], 5, "Net rushing yards. Can be negative."),
  st("rushTD", "Rushing TDs", "Rush TDs", "Rushing", "TD", ["rushTD"], ["QB", "RB"], 0.5, "Touchdowns scored on a rush."),
  st("car", "Carries", "Carries", "Rushing", "car", ["car"], ["QB", "RB"], 1, "Rushing attempts."),
  st("recYds", "Receiving yards", "Rec yds", "Receiving", "yds", ["recYds"], CATCH, 5, "Receiving yards. Can be negative."),
  st("recTD", "Receiving TDs", "Rec TDs", "Receiving", "TD", ["recTD"], CATCH, 0.5, "Touchdown catches."),
  st("rec", "Receptions", "Receptions", "Receiving", "rec", ["rec"], CATCH, 1, "Passes caught."),
  st("tgt", "Targets", "Targets", "Receiving", "tgt", ["tgt"], CATCH, 1, "Passes thrown to the player."),
  st("scrim", "Scrimmage yards (rushing + receiving)", "Scrimmage yds", "Combined", "yds", ["rushYds", "recYds"], [...SKILL], 5, "Rushing yards plus receiving yards. Passing yards don't count."),
  st("passRushYds", "Passing + rushing yards", "Pass+rush yds", "Combined", "yds", ["passYds", "rushYds"], ["QB"], 5, "Passing yards plus the player's own rushing yards."),
  st("offTD", "Total offensive TDs", "Off. TDs", "Combined", "TD", ["rushTD", "recTD"], [...SKILL], 0.5, "Rushing plus receiving touchdowns. Passing, return and defensive touchdowns don't count."),
  st("passRushTD", "Passing + rushing TDs", "Pass+rush TDs", "Combined", "TD", ["passTD", "rushTD"], ["QB"], 0.5, "Touchdowns thrown plus touchdowns run in. Receiving touchdowns don't count."),
  st("touches", "Total touches", "Touches", "Combined", "tch", ["car", "rec"], [...SKILL], 1, "Carries plus receptions."),
  st(
    "anyTD",
    "Players to score a TD",
    "TD scorers",
    "Other",
    "scorers",
    ["rushTD", "recTD"],
    [...SKILL],
    0.5,
    "Counts players on the side with at least one rushing or receiving TD. Passing TDs don't count, and a second TD adds nothing.",
    { aggregate: "scorers" }
  ),
  st("longRec", "Longest reception", "Long rec", "Other", "yds", ["longRec"], CATCH, 1, "The single longest catch by anyone on the side. Not added together.", { aggregate: "max" }),
  st("longRush", "Longest rush", "Long rush", "Other", "yds", ["longRush"], ["QB", "RB"], 1, "The single longest run by anyone on the side. Not added together.", { aggregate: "max" }),
  st("fumLost", "Fumbles lost", "Fum lost", "Other", "fum", ["fumLost"], [...SKILL], 0.5, "Fumbles recovered by the opponent."),
  st("fg", "Field goals made", "FGs", "Other", "FG", ["fg"], ["K"], 0.5, "Field goals made from any distance."),
  st("xp", "Extra points made", "XPs", "Other", "XP", ["xp"], ["K"], 0.5, "Extra-point kicks made."),
  st("sacks", "Sacks", "Sacks", "Other", "sacks", ["sacks"], IDP, 0.5, "Individual sacks. Half sacks count as 0.5.", { scale: 2 }),
  st("tackles", "Tackles", "Tackles", "Other", "tkl", ["tackles"], IDP, 1, "Solo plus assisted tackles.")
];
var BY_ID = new Map(STATS.map((s) => [s.id, s]));
function getStat(id3) {
  const s = BY_ID.get(id3);
  if (!s) throw new Error(`Unknown stat: ${id3}`);
  return s;
}
var isStat = (id3) => BY_ID.has(id3);
var relevantComponents = (pos) => {
  if (pos === "QB") return ["passYds", "passTD", "comp", "att", "int", "rushYds", "rushTD", "car", "longRush", "fumLost"];
  if (pos === "RB") return ["rushYds", "rushTD", "car", "recYds", "recTD", "rec", "tgt", "longRush", "longRec", "fumLost"];
  if (pos === "WR" || pos === "TE") return ["recYds", "recTD", "rec", "tgt", "longRec", "rushYds", "rushTD", "car", "fumLost"];
  if (pos === "K") return ["fg", "xp"];
  if (pos === "DST") return [];
  return ["tackles", "sacks"];
};

// src/domain/scoring.ts
var base = (name2, rec) => ({
  name: name2,
  weights: { passYds: 0.04, passTD: 4, int: -2, rushYds: 0.1, rushTD: 6, recYds: 0.1, recTD: 6, rec, fumLost: -2, fg: 3, xp: 1 },
  bonuses: []
});
var PRESETS = { standard: base("Standard", 0), half: base("Half PPR", 0.5), ppr: base("Full PPR", 1) };
function scoringError(rule) {
  const bad = (v) => !Number.isFinite(v) || Math.abs(v) > 100 || Math.abs(v * 1e4 - Math.round(v * 1e4)) > 1e-6;
  for (const [k, v] of Object.entries(rule.weights))
    if (bad(v)) return `${COMPONENTS[k].label}: use a value from -100 to 100 with up to 4 decimals.`;
  for (const b of rule.bonuses)
    if (bad(b.points) || !Number.isFinite(b.threshold)) return "Each bonus needs a threshold and points.";
  return null;
}
function exactScore(rule, vals) {
  let s = ZERO;
  for (const [c, v] of Object.entries(vals)) s = add(s, mul(v, dec(rule.weights[c] ?? 0)));
  for (const b of rule.bonuses) {
    const v = vals[b.component];
    if (v && cmp(v, dec(b.threshold)) >= 0) s = add(s, dec(b.points));
  }
  return s;
}

// src/domain/schema.ts
var SchemaError = class extends Error {
  path;
  constructor(path, msg) {
    super(path ? `${path}: ${msg}` : msg);
    this.path = path;
  }
};
var cleanText = (s, max = 200) => (
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
);
var str = (max = 200, min = 0) => (v, p = "") => {
  if (typeof v !== "string") throw new SchemaError(p, "expected text");
  const t = cleanText(v, max);
  if (t.length < min) throw new SchemaError(p, "can't be empty");
  return t;
};
var num = (min = -1e9, max = 1e9) => (v, p = "") => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new SchemaError(p, "expected a number");
  if (v < min || v > max) throw new SchemaError(p, `must be between ${min} and ${max}`);
  return v;
};
var int = (min, max) => (v, p = "") => {
  const n = num(min, max)(v, p);
  if (!Number.isInteger(n)) throw new SchemaError(p, "expected a whole number");
  return n;
};
var bool = (v, p = "") => {
  if (typeof v !== "boolean") throw new SchemaError(p, "expected true or false");
  return v;
};
var oneOf = (opts) => (v, p = "") => {
  if (typeof v !== "string" || !opts.includes(v)) throw new SchemaError(p, `expected one of ${opts.slice(0, 8).join(", ")}`);
  return v;
};
var iso = (v, p = "") => {
  if (typeof v !== "string" || v.length > 40 || Number.isNaN(Date.parse(v))) throw new SchemaError(p, "expected a date and time");
  return v;
};
var nullable = (x) => (v, p = "") => v === null || v === void 0 ? null : x(v, p);
var withDefault = (x, d) => (v, p = "") => v === void 0 ? d() : x(v, p);
var arr = (x, max) => (v, p = "") => {
  if (!Array.isArray(v)) throw new SchemaError(p, "expected a list");
  if (v.length > max) throw new SchemaError(p, `has more than ${max} entries`);
  return v.map((e, i) => x(e, `${p}[${i}]`));
};
var SAFE_KEY = /^(?!__proto__$|constructor$|prototype$)[\w:|.\- ']{1,120}$/;
var record = (x, max, keys) => (v, p = "") => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new SchemaError(p, "expected an object");
  const e = Object.entries(v);
  if (e.length > max) throw new SchemaError(p, `has more than ${max} entries`);
  const out2 = {};
  for (const [k, val] of e) {
    if (!SAFE_KEY.test(k) || keys && !keys.includes(k)) throw new SchemaError(p, `unexpected key \u201C${k.slice(0, 30)}\u201D`);
    if (val !== void 0) out2[k] = x(val, `${p}.${k}`);
  }
  return out2;
};
var obj = (shape) => (v, p = "") => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new SchemaError(p, "expected an object");
  const out2 = {};
  for (const k of Object.keys(shape)) out2[k] = shape[k](v[k], p ? `${p}.${k}` : k);
  return out2;
};

// src/domain/types.ts
var SCHEMA_VERSION = 2;
var id = str(120, 1);
var statId = (v, p = "") => {
  if (typeof v !== "string" || !isStat(v)) throw new SchemaError(p, "isn't a stat Buddy Bets knows");
  return v;
};
var decimalText = (v, p = "") => {
  const t = str(40, 1)(v, p);
  const r = parseDec(t);
  if (!r.ok) throw new SchemaError(p, r.error);
  return t;
};
var scoringRule = (v, p = "") => {
  const r = obj({
    name: str(40),
    weights: record(num(-100, 100), 40, COMPONENT_IDS),
    bonuses: arr(obj({ component: oneOf(COMPONENT_IDS), threshold: num(-1e3, 5e3), points: num(-100, 100) }), 12)
  })(v, p);
  const e = scoringError(r);
  if (e) throw new SchemaError(p, e);
  return r;
};
var player = obj({ id, name: str(60, 1), position: oneOf(POSITIONS), team: str(5), demo: bool });
var rosterSlot = obj({ playerId: id, slot: str(10, 1) });
var teamLink = obj({
  provider: oneOf(["sleeper"]),
  leagueId: str(30, 1),
  rosterId: str(10, 1),
  ownerId: str(30, 1),
  season: int(2e3, 2100),
  leagueName: str(60),
  syncedAt: iso,
  base: arr(rosterSlot, 60),
  changes: withDefault(arr(str(120), 20), () => []),
  problem: withDefault(str(200), () => ""),
  stopped: withDefault(bool, () => false),
  /** Players matched by hand: their id there, and their NFL id. */
  named: withDefault(record(str(20), 60), () => ({}))
});
var roster = obj({
  id,
  name: str(60, 1),
  owner: str(40, 1),
  league: str(60),
  season: int(2e3, 2100),
  week: int(1, 22),
  scoring: oneOf(["standard", "half", "ppr", "custom"]),
  slots: arr(rosterSlot, 60),
  importedAt: iso,
  source: oneOf(["demo", "manual", "csv", "paste", "screenshot", "import"]),
  demo: bool,
  link: withDefault(nullable(teamLink), () => null)
});
var estimate = obj({ mean: num(-1e3, 2e3), sd: withDefault(nullable(num(0, 1e3)), () => null), sdAssumed: withDefault(bool, () => false) });
var projection = obj({
  playerId: id,
  season: int(2e3, 2100),
  week: int(1, 22),
  opp: str(5),
  status: oneOf(["active", "questionable", "inactive", "bye"]),
  comps: record(estimate, 40, COMPONENT_IDS),
  origin: oneOf(["demo", "manual", "csv", "history", "stats"]),
  updatedAt: iso
});
var price = nullable(num(-1e6, 1e6));
var marketQuote = obj({
  id,
  season: int(2e3, 2100),
  week: int(1, 22),
  statId,
  sideA: arr(id, 5),
  sideB: arr(id, 5),
  lineA: decimalText,
  priceA: price,
  priceB: price,
  source: str(80),
  kind: oneOf(["manual", "hypothetical", "provider"]),
  scoringKey: str(4e3),
  timestamp: iso
});
var snapPlayer = obj({ id, name: str(60, 1), position: oneOf(POSITIONS), team: str(5), projected: nullable(num()) });
var priceSnapshot = obj({
  line: decimalText,
  pA: num(0, 1),
  pB: num(0, 1),
  pPush: num(0, 1),
  provenance: oneOf(["market", "projection", "reference"]),
  fairLine: num(),
  source: str(300),
  method: str(300),
  model: str(40),
  dataOrigin: str(80),
  dataTime: nullable(iso),
  takenAt: iso,
  assumptions: arr(str(400), 40),
  confidence: oneOf(["medium", "low"])
});
var STATUSES = ["draft", "open", "accepted", "settled", "push", "void"];
var auditEvent = obj({ at: iso, type: str(30, 1), note: str(500) });
var finalLine = obj({
  comps: record(decimalText, 40, COMPONENT_IDS),
  /** Fantasy only: a total typed in place of the box score. */
  total: nullable(decimalText)
});
var result = obj({
  lines: record(finalLine, 10),
  totalA: decimalText,
  totalB: decimalText,
  outcome: oneOf(["A", "B", "push"]),
  source: str(120, 1),
  enteredAt: iso
});
var remoteOffer = obj({ kind: oneOf(["result", "void"]), mine: bool, lines: record(finalLine, 10), source: str(120), reason: str(200) });
var trackGame = obj({ id: str(30), home: str(5), away: str(5), kickoff: iso, status: oneOf(["scheduled", "live", "final", "postponed", "suspended", "cancelled", "unlisted"]), period: str(12), clock: str(12), complete: bool });
var linesOf = record(finalLine, 10);
var trackView = obj({
  state: oneOf(["scheduled", "live", "awaiting", "ready", "review", "provisional", "final"]),
  reason: str(400),
  games: arr(trackGame, 10),
  a: decimalText,
  b: decimalText,
  margin: decimalText,
  missing: arr(str(60), 10),
  lines: linesOf,
  updated: nullable(iso),
  lock: num(0, 1e14),
  finalAt: nullable(num(0, 1e14)),
  suggest: withDefault(nullable(linesOf), () => null),
  kept: withDefault(bool, () => false)
});
var remote = obj({
  id,
  rev: int(1, 1e9),
  buddyId: id,
  buddy: str(20, 1),
  mine: oneOf(["A", "B"]),
  sentByMe: bool,
  state: oneOf(["sent", "accepted", "declined", "cancelled", "settled", "void"]),
  /** Open offers: is it your turn to answer? Null means the receiver answers, as before counteroffers. */
  myTurn: withDefault(nullable(bool), () => null),
  /** Open offers: the first kickoff involved, when the server knows it. */
  closes: withDefault(nullable(num(0, 1e14)), () => null),
  /** Open offers: can it still be accepted, and why not? The server's word. Null from a server that doesn't say. */
  gate: withDefault(nullable(obj({ open: bool, why: str(300), note: str(300) })), () => null),
  counter: withDefault(nullable(obj({ line: decimalText, points: int(0, 1e6), pA: withDefault(nullable(num(0, 1)), () => null), pB: withDefault(nullable(num(0, 1)), () => null), pPush: withDefault(nullable(num(0, 1)), () => null), n: int(1, 99) })), () => null),
  league: withDefault(nullable(str(40)), () => null),
  proposal: nullable(remoteOffer),
  track: withDefault(nullable(trackView), () => null)
});
var challenge = obj({
  id,
  revisionOf: nullable(id),
  revision: int(1, 999),
  demo: bool,
  title: str(120),
  status: oneOf(STATUSES),
  season: int(2e3, 2100),
  week: int(1, 22),
  statId,
  scoring: nullable(scoringRule),
  sideA: arr(snapPlayer, 5),
  sideB: arr(snapPlayer, 5),
  nameA: str(40, 1),
  nameB: str(40, 1),
  line: decimalText,
  points: int(0, 1e6),
  snapshot: nullable(priceSnapshot),
  result: nullable(result),
  voidReason: nullable(str(200)),
  audit: arr(auditEvent, 500),
  createdAt: iso,
  updatedAt: iso,
  remote: withDefault(nullable(remote), () => null)
});
var settings = obj({
  name: str(40, 1),
  odds: oneOf(["american", "decimal"]),
  overround: num(0, 25),
  customScoring: scoringRule,
  correlations: obj({ qbReceiver: num(-0.95, 0.95), teammate: num(-0.95, 0.95), opponent: num(-0.95, 0.95) }),
  draws: int(2e3, 5e4),
  quoteAgeHours: int(1, 720),
  projectionAgeDays: int(1, 60),
  /** Shown a little more often in quick challenge. Empty for none. */
  favorite: withDefault(str(20), () => "")
});
var builder = obj({ sideA: arr(id, 5), sideB: arr(id, 5), statId, line: str(60), assumedSd: str(20), points: int(0, 1e6), editing: nullable(id), revisionOf: nullable(id) });
var template = obj({ name: str(30, 1), stat: str(20), shape: oneOf(["", "players", "groups"]), points: int(0, 1e6) });
var appState = obj({
  version: int(SCHEMA_VERSION, SCHEMA_VERSION),
  season: int(2e3, 2100),
  week: int(1, 22),
  rosterA: nullable(id),
  rosterB: nullable(id),
  bench: bool,
  players: record(player, 3e3),
  rosters: arr(roster, 60),
  projections: record(projection, 2e4),
  quotes: arr(marketQuote, 1e3),
  challenges: arr(challenge, 3e3),
  settings,
  builder,
  templates: withDefault(arr(template, 12), () => [])
});

// hosting/lib.js
var Fail = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
var no = (status, message) => {
  throw new Fail(status, message);
};
var LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
function random(n) {
  let s = "";
  while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n))) if (b < 248 && s.length < n) s += LETTERS[b % 31];
  return s;
}
var sha = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
var text = (v, max, what) => typeof v === "string" && v.length > 0 && v.length <= max ? v : no(400, `${what} is missing or too long.`);
var plain = (v) => text(v, 60, "The code").toLowerCase().replace(/[^a-z0-9]/g, "");
var packed = (v, max, what) => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) no(400, `${what} is missing.`);
  const s = JSON.stringify(v);
  return s.length <= max ? s : no(413, `${what} is too large.`);
};
var pair = (x, y) => x < y ? [x, y] : [y, x];
var DAY = 864e5;
async function count(db, key, max, message) {
  const day = Math.floor(Date.now() / DAY);
  const r = await db.prepare("INSERT INTO limits (k, n, day) VALUES (?1, 1, ?2) ON CONFLICT (k) DO UPDATE SET n = CASE WHEN day = ?2 THEN n + 1 ELSE 1 END, day = ?2 RETURNING n").bind(key, day).first();
  if (r.n > max) no(429, message);
}
var tally = (db, k, n = 1) => db.prepare("INSERT INTO counters (k, day, n) VALUES (?1, ?2, ?3) ON CONFLICT (k, day) DO UPDATE SET n = n + ?3").bind(k, Math.floor(Date.now() / DAY), n);
var linked = async (db, x, y) => {
  const [a, b] = pair(x, y);
  return (await db.prepare("SELECT state FROM links WHERE a = ?1 AND b = ?2").bind(a, b).first())?.state === "linked";
};
var parse = (v, or = null) => {
  try {
    return v ? JSON.parse(v) : or;
  } catch {
    return or;
  }
};

// hosting/events.js
var KINDS = ["sent", "accepted", "completed", "corrected"];
var DEFAULTS = { on: { sent: true, accepted: true, completed: true, corrected: true }, quiet: null, hidden: false };
var prefsOf = async (db, user) => {
  const p = parse((await db.prepare("SELECT body FROM prefs WHERE user = ?1").bind(user).first())?.body, {});
  return { ...DEFAULTS, ...p, on: { ...DEFAULTS.on, ...p.on } };
};
var event = (db, bet, rev, log, user, kind, title) => db.prepare("INSERT OR IGNORE INTO inbox (id, user, bet, rev, kind, title, at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM bets WHERE id = ?3 AND rev = ?4 AND log = ?8)").bind(`${bet}:${rev}:${kind}:${user}`, user, bet, rev, kind, title.slice(0, 160), Date.now(), log);
async function inboxNews(db, me) {
  const [list, unread, prefs] = await Promise.all([
    db.prepare("SELECT id, bet, kind, title, at, seen FROM inbox WHERE user = ?1 ORDER BY at DESC LIMIT 40").bind(me).all(),
    db.prepare("SELECT COUNT(*) AS n FROM inbox WHERE user = ?1 AND seen = 0").bind(me).first(),
    prefsOf(db, me)
  ]);
  return { inbox: list.results.map((x) => ({ ...x, seen: !!x.seen })), unread: unread.n, prefs };
}
var time = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : no(400, "Use a time like 22:00.");
var inboxCalls = {
  async inbox_seen(db, me, body) {
    if (typeof body.id === "string") await db.prepare("UPDATE inbox SET seen = 1, opened = COALESCE(opened, CASE WHEN ?3 THEN ?4 END) WHERE id = ?1 AND user = ?2").bind(body.id, me.id, body.push === true ? 1 : 0, Date.now()).run();
    else await db.prepare("UPDATE inbox SET seen = 1 WHERE user = ?1 AND seen = 0").bind(me.id).run();
    return {};
  },
  async prefs_set(db, me, body) {
    const on = Object.fromEntries(KINDS.map((k) => [k, body.on?.[k] !== false]));
    let quiet = null;
    if (body.quiet) {
      const tz = text(body.quiet.tz, 60, "The time zone");
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
      } catch {
        no(400, "That time zone isn't known.");
      }
      quiet = { from: time(body.quiet.from), to: time(body.quiet.to), tz };
    }
    await db.prepare("INSERT INTO prefs (user, body) VALUES (?1, ?2) ON CONFLICT (user) DO UPDATE SET body = ?2").bind(me.id, JSON.stringify({ on, quiet, hidden: body.hidden === true })).run();
    return {};
  }
};

// src/domain/challenge.ts
function neededFor(c, p) {
  const s = getStat(c.statId);
  if (s.aggregate !== "fantasy") return s.components.filter((x) => s.components.length === 1 || relevantComponents(p.position).includes(x));
  const used = (x) => !!c.scoring.weights[x] || c.scoring.bonuses.some((b) => b.component === x);
  return relevantComponents(p.position).filter((x) => s.components.includes(x) && used(x));
}
function tally2(c, lines) {
  const s = getStat(c.statId);
  const errors = {};
  const totals = {};
  for (const p of [...c.sideA, ...c.sideB]) {
    const l = lines[p.id];
    if (s.aggregate === "fantasy" && l?.total) {
      const r = parseDec(l.total);
      if (r.ok) totals[p.id] = r.value;
      else errors[`${p.id}.total`] = r.error;
      continue;
    }
    const vals = {};
    for (const comp of neededFor(c, p)) {
      const def = COMPONENTS[comp];
      const text2 = l?.comps[comp] ?? "";
      const r = parseDec(text2);
      const k = `${p.id}.${comp}`;
      if (!text2.trim()) errors[k] = "Enter a number. Use 0 if there were none.";
      else if (!r.ok) errors[k] = r.error;
      else if (def.kind === "half" ? !isInt(add(r.value, r.value)) : !isInt(r.value)) errors[k] = def.kind === "half" ? "Use whole or half numbers." : "Use a whole number.";
      else if (def.kind !== "yards" && sign(r.value) < 0) errors[k] = "This can't be negative.";
      else vals[comp] = r.value;
    }
    if (s.aggregate === "fantasy") totals[p.id] = exactScore(c.scoring, vals);
    else {
      const sum = Object.values(vals).reduce((a, b) => add(a, b), ZERO);
      totals[p.id] = s.aggregate === "scorers" ? sign(sum) > 0 ? dec(1) : ZERO : sum;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const side = (ps) => ps.map((p) => totals[p.id]).reduce((a, b) => s.aggregate === "max" ? cmp(a, b) >= 0 ? a : b : add(a, b));
  const A = side(c.sideA);
  const B = side(c.sideB);
  const margin = add(sub(A, B), dec(c.line));
  const g = sign(margin);
  return { ok: true, totals, A, B, margin, outcome: g > 0 ? "A" : g < 0 ? "B" : "push" };
}
function consistent(c) {
  const ids = [...c.sideA, ...c.sideB].map((p) => p.id);
  if (!c.sideA.length || !c.sideB.length) throw new Error("Both sides need at least one player.");
  if (new Set(ids).size !== ids.length) throw new Error("A player appears twice in that challenge.");
  const s = getStat(c.statId);
  if (s.aggregate === "fantasy" !== !!c.scoring) throw new Error("The scoring rules don't match the stat.");
  if (c.snapshot && Math.abs(c.snapshot.pA + c.snapshot.pB + c.snapshot.pPush - 1) > 1e-6) throw new Error("The saved chances don't add up to 100%.");
  const done = c.status === "settled" || c.status === "push";
  if (done !== !!c.result) throw new Error("The status and result don't match.");
  if (c.result) {
    const t = tally2(c, c.result.lines);
    if (!t.ok || t.outcome !== c.result.outcome || c.status === "push" !== (t.outcome === "push")) throw new Error("The result doesn't match the final stats in the file.");
  }
  if (c.status === "void" && !c.voidReason) throw new Error("A void challenge needs a reason.");
  return c;
}

// src/domain/roster.ts
var TEAMS = ["ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE", "DAL", "DEN", "DET", "GB", "HOU", "IND", "JAX", "KC", "LAC", "LAR", "LV", "MIA", "MIN", "NE", "NO", "NYG", "NYJ", "PHI", "PIT", "SEA", "SF", "TB", "TEN", "WAS"];
var TEAM_SET = /* @__PURE__ */ new Set([...TEAMS, "JAC", "WSH", "GNB", "KAN", "SFO", "NWE", "NOR", "TAM", "LVR", "FA"]);
var nameKey = (n) => n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z0-9]+/g, "");
var rosterFile = obj({ kind: oneOf(["buddy-bets-roster"]), roster, players: arr(player, 60), projections: arr(projection, 400) });

// src/domain/grade.ts
var SCORING_VERSION = 1;
var AUTO_COMPONENTS = ["passYds", "passTD", "comp", "att", "int", "rushYds", "rushTD", "car", "recYds", "recTD", "rec", "tgt", "fumLost", "fg", "xp"];
function autoReason(c) {
  if (c.demo) return "Demo players are made up.";
  for (const p of [...c.sideA, ...c.sideB]) {
    const need = neededFor(c, p);
    if (!need.length) return `${p.name} has no stats this can score.`;
    if (need.some((x) => !AUTO_COMPONENTS.includes(x))) return `${getStat(c.statId).label} isn't in the automatic stats.`;
  }
  return "";
}
function track(c, auto, games, now) {
  const all2 = [...c.sideA, ...c.sideB];
  const ids = [...new Set(all2.map((p) => auto.players[p.id]?.game).filter(Boolean))];
  const gs = ids.map((i) => games[i]).filter((g) => !!g);
  const show = gs.map((g) => ({ id: g.id, home: g.home, away: g.away, kickoff: g.kickoff, status: g.status, period: g.period ?? "", clock: g.clock ?? "", complete: g.complete }));
  const lines = {};
  const missing = [];
  const wrong = [];
  for (const p of all2) {
    const a = auto.players[p.id];
    const g = a && games[a.game];
    const row = g?.players[a.nfl];
    if (row && (nameKey(row.n) !== nameKey(p.name) || row.p !== p.position)) {
      wrong.push(p.name);
      continue;
    }
    const need = neededFor(c, p);
    if (!row || need.some((k) => row.s[k] === void 0)) {
      missing.push(p.name);
      continue;
    }
    lines[p.id] = { total: null, comps: Object.fromEntries(need.map((k) => [k, String(row.s[k])])) };
  }
  const filled = Object.fromEntries(all2.map((p) => [p.id, lines[p.id] ?? { total: null, comps: Object.fromEntries(neededFor(c, p).map((k) => [k, "0"])) }]));
  const t = tally2(c, filled);
  const totals = t.ok ? { a: decStr(t.A), b: decStr(t.B), margin: decStr(t.margin) } : { a: "0", b: "0", margin: decStr(dec(c.line)) };
  const updated = gs.map((g) => g.asOf).sort().at(-1) ?? null;
  const out2 = (state, reason = "") => ({ state, reason, games: show, ...totals, missing, lines, updated });
  if (gs.length < ids.length || all2.some((p) => !auto.players[p.id])) return out2("review", "A game or player in this challenge couldn't be matched to the stats.");
  const off = gs.find((g) => g.status === "postponed" || g.status === "cancelled" || g.status === "suspended");
  const gone = gs.find((g) => g.status === "unlisted");
  if (gone) return out2("review", `${gone.away} at ${gone.home} isn't on the NFL schedule anymore. It may have been moved or cancelled. Agree on what happens next, or void it.`);
  if (off) return out2("review", `${off.away} at ${off.home} was ${off.status}. Agree on what happens next, or void it.`);
  if (wrong.length) return out2("review", `The stats for ${wrong.join(" and ")} don't match the player in this challenge.`);
  if (gs.every((g) => g.status === "final" && g.complete)) return missing.length ? out2("review", `There's no stat line for ${missing.join(" and ")}. ${missing.length > 1 ? "They" : "He"} may not have played. A missing line never counts as zero.`) : out2("ready");
  if (gs.every((g) => g.status === "scheduled") && gs.every((g) => Date.parse(g.kickoff) > now)) return out2("scheduled");
  const ahead = (g) => g.status === "scheduled" && Date.parse(g.kickoff) > now;
  if (gs.some((g) => g.status === "live") || gs.some((g) => g.status === "final") && gs.some(ahead)) return out2("live");
  return out2("awaiting");
}
var lockTime = (auto, games) => Math.min(...Object.values(auto.players).map((p) => Date.parse(games[p.game]?.kickoff ?? "") || Infinity));
function finalTime(kickoffs, days = 7) {
  const end = Math.max(...kickoffs.map((k) => Date.parse(k)));
  const d = new Date(end);
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((4 - d.getUTCDay() + 7) % 7 || 7), 12);
  return Math.max(end + days * 864e5, thursday);
}

// src/domain/nfl.ts
var fixTeam = (t) => t === "LA" ? "LAR" : t;

// src/domain/rivalry.ts
var seasonOf = (now) => {
  const d = new Date(now);
  return d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
};
function weekOf(now, last = 18) {
  const y = seasonOf(now);
  const labor = 1 + (8 - new Date(Date.UTC(y, 8, 1)).getUTCDay()) % 7;
  return Math.max(1, Math.min(last, Math.floor((now - Date.UTC(y, 8, labor + 1, 9)) / (7 * 864e5)) + 1));
}

// hosting/kickoff.js
var ALIAS = { JAC: "JAX", WSH: "WAS", GNB: "GB", KAN: "KC", SFO: "SF", NWE: "NE", NOR: "NO", TAM: "TB", LVR: "LV" };
var team = (t) => {
  const u = String(t ?? "").trim().toUpperCase();
  return ALIAS[u] ?? fixTeam(u);
};
var BEGUN = ["live", "final", "suspended"];
var OFF = ["cancelled", "unlisted"];
var time2 = (g) => g.status === "scheduled" || g.status === "postponed" && g.orig !== null && g.kickoff !== g.orig ? g.kickoff : null;
var begun = (g, now) => !!g.began || BEGUN.includes(g.status) || time2(g) !== null && time2(g) <= now;
var name = (g) => `${g.away} at ${g.home}`;
var all = async (q) => (await q.all()).results;
var wk = (c) => c.season * 100 + c.week;
async function gates(db, offers, now) {
  if (!offers.length) return [];
  const list = offers.map((o) => ({ ...o, players: [...o.c.sideA, ...o.c.sideB].filter((p) => !(o.c.demo && p.id.startsWith("demo-"))) }));
  const weeks = JSON.stringify([...new Set(list.map((o) => wk(o.c)))]);
  const games = await all(db.prepare("SELECT id, season, week, kickoff, status, orig, began, json_extract(body, '$.home') AS home, json_extract(body, '$.away') AS away, json_extract(body, '$.complete') AS done, json_type(body, '$.who') AS who FROM games WHERE season * 100 + week IN (SELECT value FROM json_each(?1)) OR id IN (SELECT value FROM json_each(?2))").bind(weeks, JSON.stringify([...new Set(list.flatMap((o) => o.kept ?? []))])));
  const by = new Map(games.map((g) => [g.id, g]));
  const inWeek = /* @__PURE__ */ new Map();
  for (const g of games) {
    const k = wk(g);
    inWeek.set(k, [...inWeek.get(k) ?? [], g]);
  }
  const people2 = list.flatMap((o) => o.players);
  const listed = new Set(games.filter((g) => g.who).map(wk));
  const roster2 = listed.size ? await all(db.prepare("SELECT g.id, g.season, g.week, w.key AS nfl, json_extract(w.value, '$[0]') AS name, json_extract(w.value, '$[1]') AS position, json_extract(w.value, '$[2]') AS team FROM games g, json_each(g.body, '$.who') w WHERE g.season * 100 + g.week IN (SELECT value FROM json_each(?1)) AND json_extract(w.value, '$[0]') IN (SELECT value FROM json_each(?2))").bind(weeks, JSON.stringify([...new Set(people2.map((p) => nameKey(p.name)))]))) : [];
  const bare = list.some((o) => inWeek.has(wk(o.c)) && !listed.has(wk(o.c)));
  const played = bare || games.some((g) => g.done) ? await all(db.prepare(`SELECT g.id, g.season, g.week, p.key AS nfl, lower(json_extract(p.value, '$.n')) AS name, json_extract(p.value, '$.p') AS position, json_extract(p.value, '$.t') AS team FROM games g, json_each(g.body, '$.players') p WHERE ${bare ? "g.season IN (SELECT value / 100 FROM json_each(?1))" : "g.season * 100 + g.week IN (SELECT value FROM json_each(?1))"} AND lower(json_extract(p.value, '$.n')) IN (SELECT lower(value) FROM json_each(?2)) ORDER BY g.week`).bind(weeks, JSON.stringify([...new Set(people2.map((p) => p.name))]))) : [];
  const others = list.some((o) => !inWeek.has(wk(o.c))) ? await all(db.prepare("SELECT season, week, kickoff, status, orig, began FROM games")) : [];
  return list.map((o) => {
    const { c, players } = o;
    if (!players.length) return { closes: null, note: "", ids: [] };
    const over = `Week ${c.week} of ${c.season} is already over, so it's too late for this challenge.`;
    const slate = inWeek.get(wk(c)) ?? [];
    const used = /* @__PURE__ */ new Map();
    let weekly = null;
    if (!slate.length) {
      if (seasonOf(now) > c.season) return { why: over };
      const later = others.filter((g) => wk(g) > wk(c));
      if (later.some((g) => begun(g, now))) return { why: over };
      if (others.some((g) => g.season === c.season) && seasonOf(now) === c.season && c.week <= weekOf(now, 22)) return { why: `The week ${c.week} schedule isn't loaded, so there's no telling whether games have started. Try again later, or pick another week.` };
      weekly = Math.min(...later.map(time2).filter((t) => t !== null), Infinity);
    }
    for (const p of slate.length ? players : []) {
      const key = nameKey(p.name);
      const said = team(p.team);
      const at = (t) => slate.filter((g) => g.home === t || g.away === t);
      const rows = played.filter((x) => x.season === c.season && x.name === p.name.toLowerCase() && x.position === p.position);
      const pick = (xs) => {
        const same2 = xs.filter((x) => team(x.team) === said);
        return same2.length ? same2 : xs;
      };
      let placed;
      if (listed.has(wk(c))) placed = pick(roster2.filter((x) => wk(x) === wk(c) && x.name === key && x.position === p.position)).map((x) => by.get(x.id));
      else {
        const last = pick([...new Map(rows.filter((x) => x.week <= c.week).map((x) => [x.nfl, x])).values()]);
        placed = last.length ? last.flatMap((x) => at(team(x.team))) : at(said);
      }
      const own = [...placed, ...at(said), ...rows.filter((x) => x.week === c.week).map((x) => by.get(x.id)), by.get(o.mapped?.[p.id]?.game)].filter(Boolean);
      const off = own.find((g) => OFF.includes(g.status));
      if (off) return { why: off.status === "cancelled" ? `${p.name}'s game was cancelled, so this challenge can't go ahead.` : `${name(off)} isn't on the NFL schedule anymore. It may have been moved or cancelled, so this challenge can't go ahead.` };
      const susp = own.find((g) => g.status === "suspended");
      if (susp) return { why: `${name(susp)} started and was suspended, so it's too late for this challenge.` };
      if (own.some((g) => begun(g, now))) return { why: `${p.name}'s game has already started, so it's too late for this challenge.` };
      if (!placed.length) {
        if (slate.some((g) => begun(g, now))) return { why: `Week ${c.week} has started and ${p.name} couldn't be matched to a game. Check his name and team, then try again.` };
        weekly = Math.min(weekly ?? Infinity, ...slate.filter((g) => !OFF.includes(g.status)).map(time2).filter((t) => t !== null));
      }
      for (const g of own) used.set(g.id, g);
    }
    for (const id3 of o.kept ?? []) {
      const g = by.get(id3);
      if (!g || used.has(id3)) continue;
      if (OFF.includes(g.status)) return { why: `${name(g)} was ${g.status === "cancelled" ? "cancelled" : "taken off the NFL schedule"}, so this challenge can't go ahead.` };
      if (begun(g, now)) return { why: `${name(g)} has already started, so it's too late for this challenge.` };
      used.set(id3, g);
    }
    const closes = Math.min(weekly ?? Infinity, ...[...used.values()].map(time2).filter((t) => t !== null));
    const waits = [...used.values()].filter((g) => g.status === "postponed");
    const note = waits.length ? `${waits.map(name).join(" and ")} ${waits.length > 1 ? "were" : "was"} postponed.${Number.isFinite(closes) ? "" : " There's no new kickoff time yet, so this offer is still open."}` : "";
    return { closes: Number.isFinite(closes) ? closes : null, note, ids: [...used.keys()] };
  });
}
var gate = async (db, c, mapped, now) => (await gates(db, [{ c, mapped }], now))[0];
async function gateOffer(db, c, bet, now) {
  const kept = (await all(db.prepare("SELECT game FROM auto_games WHERE bet = ?1").bind(bet))).map((g) => g.game);
  return (await gates(db, [{ c, kept }], now))[0];
}
async function gateRows(db, rows, now) {
  const sent = rows.filter((b) => b.state === "sent").flatMap((b) => {
    const c = parse(b.terms);
    return Array.isArray(c?.sideA) && Array.isArray(c?.sideB) ? [{ id: b.id, c, kept: b.kept ? b.kept.split(",") : [] }] : [];
  });
  const got = await gates(db, sent, now);
  return new Map(sent.map((o, i) => [o.id, got[i]]));
}
var KEPT = "(SELECT group_concat(game) FROM auto_games WHERE bet = b.id)";
function gateView(g, track2, now, old = false) {
  const t = track2 && old ? { ...track2, games: (track2.games ?? []).map((x) => x.status === "unlisted" ? { ...x, status: "cancelled" } : x) } : track2;
  if (!g) return t ? { track: t } : {};
  const closes = g.why ? Math.min(now, t?.lock || now) : g.closes;
  return { ...t && closes ? { track: { ...t, lock: closes } } : {}, ...closes ? { closes } : {}, gate: { open: !g.why, why: g.why ?? "", note: g.why ? "" : g.note } };
}

// hosting/grade.js
var when = (n) => new Date(n).toISOString();
function termsOf(bet, nameA = "A", nameB = "B") {
  try {
    return consistent(challenge({ ...parse(bet.terms), id: bet.id, nameA, nameB, status: "accepted", result: null, voidReason: null, revisionOf: null, audit: [], remote: null, createdAt: when(bet.created), updatedAt: when(bet.updated) }));
  } catch {
    return null;
  }
}
function offerOf(c, raw) {
  const str2 = (v, max) => v === void 0 || v === null ? "" : typeof v === "string" && v.length <= max ? v : null;
  const reason = str2(raw?.reason, 200);
  if (reason === null) return null;
  if (raw?.kind === "void") return { kind: "void", reason };
  const source = str2(raw?.source, 120);
  const given = raw?.lines;
  if (raw?.kind !== "result" || !c || source === null || typeof given !== "object" || given === null || Array.isArray(given)) return null;
  const all2 = [...c.sideA, ...c.sideB];
  if (Object.keys(given).length !== all2.length) return null;
  const fantasy2 = getStat(c.statId).aggregate === "fantasy";
  const lines = {};
  for (const p of all2) {
    if (!Object.hasOwn(given, p.id)) return null;
    let l;
    try {
      l = finalLine(given[p.id]);
    } catch {
      return null;
    }
    const need = neededFor(c, p);
    if (Object.keys(given[p.id]).some((k) => k !== "comps" && k !== "total") || Object.keys(l.comps).some((k) => !need.includes(k)) || l.total && !fantasy2) return null;
    lines[p.id] = l.total ? { total: l.total, comps: {} } : { total: null, comps: l.comps };
  }
  return tally2(c, lines).ok ? { kind: "result", lines, source, reason } : null;
}
var gamesOf = async (db, ids) => {
  if (!ids.length) return {};
  const r = await db.prepare(`SELECT id, body, as_of FROM games WHERE id IN (${ids.map((_, i) => `?${i + 1}`).join(", ")})`).bind(...ids).all();
  return Object.fromEntries(r.results.map((g) => [g.id, { ...parse(g.body), asOf: when(g.as_of) }]));
};
async function planAuto(db, env, c, raw, now) {
  if (!env.flags.has("scoring")) return { why: "" };
  if (!c || !raw || raw.v !== 1 || typeof raw.players !== "object") return { why: "This challenge doesn't say which NFL players it uses." };
  const why = autoReason(c);
  if (why) return { why };
  const players = {};
  for (const p of [...c.sideA, ...c.sideB]) {
    const a = raw.players?.[p.id];
    if (!/^\d\d-\d{7}$/.test(a?.nfl ?? "") || !/^20\d\d_\d\d_[A-Z]{2,3}_[A-Z]{2,3}$/.test(a?.game ?? "")) return { why: `${p.name} couldn't be matched to one NFL player.` };
    players[p.id] = { nfl: a.nfl, game: a.game };
  }
  if (new Set(Object.values(players).map((p) => p.nfl)).size !== Object.keys(players).length) return { why: "Two players matched the same NFL player." };
  const auto = { v: 1, players };
  const ids = [...new Set(Object.values(players).map((p) => p.game))];
  const games = await gamesOf(db, ids);
  if (ids.some((i) => !games[i] || games[i].season !== c.season || games[i].week !== c.week)) return { why: "The schedule for these games isn't loaded yet." };
  const odd = [...c.sideA, ...c.sideB].find((p) => {
    const g = games[players[p.id].game];
    const w = g.who?.[players[p.id].nfl];
    return g.who && (!w || w[0] !== nameKey(p.name) || w[1] !== p.position);
  });
  if (odd) return { why: `${odd.name} couldn't be matched to one NFL player in that game.` };
  const lock = lockTime(auto, games);
  if (!(lock > now) || ids.some((i) => games[i].status !== "scheduled")) return { why: "One of these games was moved, so its time isn't settled yet." };
  return { auto, lock, ids, track: track(c, auto, games, now) };
}
var autoRows = (db, bet, plan, now, guard) => [
  db.prepare(`INSERT INTO autos (bet, players, lock, state, track, due, final_at, scoring, updated) SELECT ?1, ?2, ?3, 'scheduled', ?4, 0, NULL, ?5, ?6 WHERE ${guard}`).bind(bet, JSON.stringify(plan.auto), plan.lock, JSON.stringify(plan.track), SCORING_VERSION, now),
  ...plan.ids.map((g) => db.prepare(`INSERT OR IGNORE INTO auto_games (game, bet) SELECT ?2, ?1 WHERE ${guard}`).bind(bet, g))
];
var hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sign2(secret, body) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(body)));
}
var STATUS = ["scheduled", "live", "final", "postponed", "suspended", "cancelled", "unlisted"];
function gameFile(g) {
  const bad = () => no(400, "A game file wasn't readable.");
  if (!/^20\d\d_\d\d_[A-Z]{2,3}_[A-Z]{2,3}$/.test(g?.id ?? "") || !STATUS.includes(g.status) || !Number.isInteger(g.season) || !Number.isInteger(g.week) || g.type !== "REG" && g.type !== "POST" || Number.isNaN(Date.parse(g.kickoff)) || Number.isNaN(Date.parse(g.asOf)) || typeof g.players !== "object" || typeof g.complete !== "boolean") bad();
  for (const [id3, p] of Object.entries(g.players)) if (!/^\d\d-\d{7}$/.test(id3) || typeof p?.n !== "string" || typeof p.s !== "object" || Object.values(p.s).some((v) => !Number.isFinite(v))) bad();
  if (g.who !== void 0 && (typeof g.who !== "object" || g.who === null || Object.entries(g.who).some(([id3, w]) => !/^\d\d-\d{7}$/.test(id3) || !Array.isArray(w) || w.length !== 3 || w.some((x) => typeof x !== "string" || x.length > 60)))) bad();
  return g;
}
async function ingest(db, body, now) {
  const list = Array.isArray(body.games) ? body.games.slice(0, 16) : [];
  const source = String(body.source ?? "").slice(0, 80) || no(400, "Say where the stats came from.");
  let changed = 0;
  const refused = [];
  for (const g of list.map(gameFile)) {
    const { asOf, ...rest2 } = g;
    const at = Math.min(Date.parse(asOf), now);
    const text2 = packed(rest2, 6e4, "The game");
    const hash = (await sha(text2)).slice(0, 24);
    const old = await db.prepare("SELECT as_of, hash, status, kickoff, orig, body FROM games WHERE id = ?1").bind(g.id).first();
    if (old && at <= old.as_of) {
      refused.push(g.id);
      continue;
    }
    if (old?.hash === hash) {
      await db.batch([db.prepare("UPDATE games SET as_of = ?2 WHERE id = ?1 AND as_of < ?2").bind(g.id, at), db.prepare("UPDATE autos SET due = 1, seq = seq + 1 WHERE state = 'provisional' AND bet IN (SELECT bet FROM auto_games WHERE game = ?1)").bind(g.id)]);
      continue;
    }
    if (old && old.status === "final" && !["final", "postponed", "cancelled", "suspended"].includes(g.status)) {
      refused.push(g.id);
      continue;
    }
    if (old && parse(old.body)?.complete && !g.complete && g.status === "final") {
      refused.push(g.id);
      continue;
    }
    const kickoff = Date.parse(g.kickoff);
    const orig = g.status !== "postponed" ? null : old?.status === "postponed" ? old.orig : old?.kickoff ?? kickoff;
    const matters = !old || old.status !== g.status || old.kickoff !== kickoff || !same(parse(old.body)?.who, g.who);
    await db.batch([
      db.prepare("INSERT INTO games (id, season, week, kickoff, status, as_of, hash, rev, source, body, orig, began) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, ?11) ON CONFLICT (id) DO UPDATE SET kickoff = ?4, status = ?5, as_of = ?6, hash = ?7, rev = rev + 1, source = ?8, body = ?9, orig = ?10, began = MAX(began, ?11) WHERE as_of < ?6").bind(g.id, g.season, g.week, kickoff, g.status, at, hash, source, text2, orig, BEGUN.includes(g.status) ? 1 : 0),
      ...matters ? [db.prepare("UPDATE bets SET updated = ?1 WHERE state = 'sent' AND ((json_extract(terms, '$.season') = ?2 AND json_extract(terms, '$.week') <= ?3) OR id IN (SELECT bet FROM auto_games WHERE game = ?4))").bind(Math.max(now, Date.now()), g.season, g.week, g.id)] : [],
      db.prepare("UPDATE autos SET due = 1, seq = seq + 1 WHERE bet IN (SELECT bet FROM auto_games WHERE game = ?1)").bind(g.id)
    ]);
    changed++;
  }
  await db.prepare("INSERT INTO meta (k, v) VALUES ('fed', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1").bind(JSON.stringify({ at: now, source })).run();
  return { changed, stale: refused.length, refused };
}
var same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
var ledgerRow = (db, e, rev, log) => db.prepare("INSERT INTO ledger (bet, n, kind, outcome, a, b, was, lines, source, reason, games, scoring, at) SELECT ?1, (SELECT COALESCE(MAX(n), 0) + 1 FROM ledger WHERE bet = ?1), ?2, ?3, ?4, ?5, (SELECT outcome || ' ' || a || ' ' || b FROM ledger WHERE bet = ?1 ORDER BY n DESC LIMIT 1), ?6, ?7, ?8, ?9, ?10, ?11 WHERE EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?12 AND log = ?13)").bind(e.bet, e.kind, e.outcome, e.a ?? null, e.b ?? null, e.lines ? JSON.stringify(e.lines) : null, e.source, e.reason ?? "", e.games ? JSON.stringify(e.games) : null, SCORING_VERSION, e.at, rev, log);
async function gradeOne(db, env, id3, now) {
  const row = await db.prepare("SELECT b.*, x.players, x.state AS autoState, x.final_at, x.finalized, x.seq, x.track AS oldTrack, x.lock, s.name AS senderName, r.name AS receiverName FROM autos x JOIN bets b ON b.id = x.bet JOIN users s ON s.id = b.sender JOIN users r ON r.id = b.receiver WHERE x.bet = ?1").bind(id3).first();
  const clear = () => db.prepare("UPDATE autos SET due = 0 WHERE bet = ?1 AND seq = ?2").bind(id3, row?.seq ?? 0);
  if (!row || !["sent", "accepted", "settled"].includes(row.state)) {
    await clear().run();
    return;
  }
  const [nameA, nameB] = row.side === "A" ? [row.senderName, row.receiverName] : [row.receiverName, row.senderName];
  const c = termsOf(row, nameA, nameB);
  const auto = parse(row.players);
  if (!c) {
    await clear().run();
    return;
  }
  const games = await gamesOf(db, [...new Set(Object.values(auto.players).map((p) => p.game))]);
  const t = track(c, auto, games, now);
  const result2 = parse(row.result);
  const lock = lockTime(auto, games);
  const put = (state, extra = {}, finalAt2 = row.final_at) => db.prepare("UPDATE autos SET state = ?2, track = ?3, due = 0, final_at = ?4, updated = ?5, lock = ?8, finalized = COALESCE(finalized, CASE WHEN ?2 = 'final' OR (state = 'final' AND ?9 = 'settled') THEN ?5 END) WHERE bet = ?1 AND seq = ?6 AND EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?7)").bind(id3, state, JSON.stringify({ ...t, ...extra }), finalAt2, now, row.seq, row.rev, Number.isFinite(lock) ? lock : row.lock, row.state);
  const nudge = db.prepare("UPDATE bets SET updated = ?2 WHERE id = ?1").bind(id3, now);
  const shown2 = (state, extra, finalAt2) => {
    const next2 = { ...t, ...extra };
    const was = parse(row.oldTrack);
    const quiet = row.autoState === state && same({ ...was, updated: 0 }, { ...next2, updated: 0 });
    return db.batch(quiet ? [put(state, extra, finalAt2)] : [put(state, extra, finalAt2), nudge]);
  };
  if (row.state === "sent") {
    await shown2(t.state === "ready" ? "awaiting" : t.state);
    return;
  }
  const settledByHand = row.state === "settled" && result2?.by !== "auto";
  const source = `NFL stats (nflverse), week ${c.week}`;
  const lateGames = Object.values(games);
  if (settledByHand) {
    const mine = tally2(c, result2.lines ?? {});
    const differs = t.state === "ready" && mine.ok && (decStr(mine.A) !== t.a || decStr(mine.B) !== t.b);
    if (!mine.ok) await shown2("review", { reason: "The result on file wasn't complete. Enter the final stats again.", ...t.state === "ready" ? { suggest: t.lines } : {} });
    else if (differs) await shown2("review", { reason: `You both agreed on ${decStr(mine.A)} to ${decStr(mine.B)}. NFL stats now say ${t.a} to ${t.b}. Your result stays unless you both change it.`, suggest: t.lines, kept: true });
    else await shown2("final", { kept: true });
    return;
  }
  const fixed = row.state === "settled" && (row.finalized !== null || row.autoState === "final");
  if (t.state !== "ready") {
    if (row.state === "settled") {
      if (row.autoState !== "review") await tally(db, "grade-review").run();
      await shown2("review", { reason: t.reason || "The stats behind this result changed and aren't complete right now.", ...fixed ? { kept: true } : {} });
    } else {
      if (t.state === "review" && row.autoState !== "review") await tally(db, "grade-review").run();
      await shown2(t.state);
    }
    return;
  }
  const g = tally2(c, t.lines);
  if (!g.ok) {
    await shown2("review", { reason: "The final stats weren't complete." });
    return;
  }
  const finalAt = row.final_at ?? finalTime(lateGames.map((x) => x.kickoff), env.correctionDays ?? 7);
  const checked = Math.min(...lateGames.map((x) => Date.parse(x.asOf)));
  const settledNow = row.state === "settled";
  const old = settledNow ? tally2(c, result2.lines) : null;
  const moved = !old || !old.ok || decStr(old.A) !== t.a || decStr(old.B) !== t.b;
  if (settledNow && !moved) {
    await shown2(fixed || now >= finalAt && checked >= finalAt ? "final" : "provisional", {}, finalAt);
    return;
  }
  if (fixed) {
    if (!same(parse(row.oldTrack)?.suggest, t.lines)) await tally(db, "grade-late").run();
    await shown2("review", { kept: true, reason: `This was final at ${decStr(old.A)} to ${decStr(old.B)}. Later stats say ${t.a} to ${t.b}. It changes only if you both agree.`, suggest: t.lines });
    return;
  }
  const kind = settledNow ? "auto-correct" : "auto-result";
  const winner = g.outcome === "push" ? "Push" : `${g.outcome === "A" ? nameA : nameB} wins`;
  const note = settledNow ? `Stats changed. Was ${decStr(old.A)} to ${decStr(old.B)}, now ${t.a} to ${t.b}. ${winner}.` : `Settled from NFL stats, ${t.a} to ${t.b}. ${winner}.`;
  const log = JSON.stringify([...parse(row.log, []), { at: now, by: "NFL stats", type: kind, note }].slice(-60));
  const rev = row.rev + 1;
  const offer = parse(row.proposal);
  const next = { kind: "result", by: "auto", at: now, lines: t.lines, source, reason: settledNow ? "Stat correction" : "" };
  const told = settledNow ? ["corrected", (x) => `Updated stats changed your result. ${x}`] : ["completed", (x) => `Your result is ready. ${x}`];
  const outcomeFor = (user) => {
    const side = user === row.sender === (row.side === "A") ? "A" : "B";
    return g.outcome === "push" ? "It's a push." : g.outcome === side ? "You won." : "You lost.";
  };
  await db.batch([
    // A pending offer to void survives. One about stats is now moot.
    db.prepare("UPDATE bets SET state = 'settled', result = ?1, proposal = ?2, log = ?3, rev = ?4, updated = ?5 WHERE id = ?6 AND rev = ?7 AND EXISTS (SELECT 1 FROM autos WHERE bet = ?6 AND seq = ?8 AND finalized IS NULL)").bind(JSON.stringify(next), offer?.kind === "void" ? row.proposal : null, log, rev, now, id3, row.rev, row.seq),
    ledgerRow(db, { bet: id3, kind, outcome: g.outcome, a: t.a, b: t.b, lines: t.lines, source, reason: next.reason, games: Object.fromEntries(lateGames.map((x) => [x.id, x.asOf])), at: now }, rev, log),
    db.prepare("UPDATE autos SET state = 'provisional', track = ?2, due = 0, final_at = ?3, updated = ?4 WHERE bet = ?1 AND EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?5 AND log = ?6)").bind(id3, JSON.stringify(t), finalAt, now, rev, log),
    ...[row.sender, row.receiver].map((u) => event(db, id3, rev, log, u, told[0], told[1](outcomeFor(u)))),
    tally(db, settledNow ? "grade-corrected" : "grade-auto")
  ]);
}
async function work(db, env, now = Date.now(), limit = 4) {
  if (!env.flags.has("scoring")) return { left: 0 };
  await db.prepare("UPDATE autos SET due = 1, seq = seq + 1 WHERE bet IN (SELECT bet FROM autos WHERE due = 0 AND state = 'scheduled' AND lock <= ?1 LIMIT 20)").bind(now).run();
  const due = (await db.prepare("SELECT bet FROM autos WHERE due = 1 ORDER BY updated LIMIT ?1").bind(limit).all()).results;
  for (const d of due) {
    try {
      await gradeOne(db, env, d.bet, now);
    } catch {
      await db.batch([db.prepare("UPDATE autos SET updated = ?2 WHERE bet = ?1").bind(d.bet, now), tally(db, "grade-error")]);
    }
  }
  return { left: (await db.prepare("SELECT COUNT(*) AS n FROM autos WHERE due = 1").first()).n };
}
function byHand(bet, now, result2) {
  const c = termsOf(bet);
  if (result2.kind === "void") return { bet: bet.id, kind: "agreed-void", outcome: "void", source: "Both agreed", reason: String(result2.reason ?? "").slice(0, 200), at: now };
  const t = c && tally2(c, result2.lines ?? {});
  if (!t?.ok) no(409, "That result isn't complete, so it can't be recorded.");
  return { bet: bet.id, kind: "agreed-result", outcome: t.outcome, a: decStr(t.A), b: decStr(t.B), lines: result2.lines ?? {}, source: String(result2.source ?? "").slice(0, 120), reason: String(result2.reason ?? "").slice(0, 200), at: now };
}

// hosting/counter.js
var MAX_VERSIONS = 10;
var LIMIT = 5e3;
var TURN = "COALESCE((SELECT CASE WHEN c.by = b.sender THEN b.receiver ELSE b.sender END FROM versions c WHERE c.bet = b.id ORDER BY c.n DESC LIMIT 1), b.receiver)";
var turnOf = async (db, bet) => (await db.prepare(`SELECT ${TURN} AS t FROM bets b WHERE b.id = ?1`).bind(bet).first()).t;
async function counter(db, me, body) {
  const now = Date.now();
  const id3 = text(body.id, 40, "The challenge");
  const mid = text(body.mid, 60, "The send id");
  const bet = await db.prepare(`SELECT b.*, ${TURN} AS turn, (SELECT id FROM pairings WHERE bet = b.id) AS pairing, (SELECT COUNT(*) FROM versions WHERE bet = b.id) AS versions FROM bets b WHERE b.id = ?1`).bind(id3).first();
  if (!bet || bet.sender !== me.id && bet.receiver !== me.id) no(404, "That challenge isn't here.");
  if (await db.prepare("SELECT 1 AS x FROM versions WHERE bet = ?1 AND by = ?2 AND mid = ?3").bind(id3, me.id, mid).first()) return { repeat: true };
  if (bet.state !== "sent") no(409, "This offer isn't open anymore.");
  if (bet.rev !== body.rev || bet.turn !== me.id) no(409, "Your buddy just changed this. Take another look.");
  const other = bet.sender === me.id ? bet.receiver : bet.sender;
  if (!bet.pairing && !await linked(db, me.id, other)) no(403, "You need to be buddies first.");
  if (bet.versions >= MAX_VERSIONS) no(409, "That's as many counters as one offer can take. Accept, decline or start a new one.");
  const terms = parse(bet.terms);
  const c = termsOf(bet) ?? no(409, "This offer can't be read, so it can't be countered. Start a new one.");
  const g = await gateOffer(db, c, id3, now);
  if (g.why) no(409, g.why);
  let line;
  try {
    line = dec(text(body.line, 40, "The line"));
  } catch {
    no(400, "That line isn't a number.");
  }
  if (Math.abs(Number(decStr(line))) > LIMIT) no(400, "That line is outside the range this can price.");
  if (!Number.isInteger(body.points) || body.points < 0 || body.points > 1e6) no(400, "Points must be a whole number from 0 to 1,000,000.");
  if (bet.pairing && body.points !== terms.points) no(409, "League points are the same for everyone.");
  if (decStr(line) === decStr(dec(terms.line)) && body.points === terms.points) no(400, "Change the line or the points first.");
  let snap = null;
  try {
    const s = priceSnapshot(body.snapshot);
    if (decStr(dec(s.line)) === decStr(line) && Math.abs(s.pA + s.pB + s.pPush - 1) < 1e-6) snap = s;
  } catch {
    snap = null;
  }
  await count(db, `counter|${me.id}`, 60, "That's enough counteroffers for today.");
  const old = terms.snapshot;
  const was = JSON.stringify({ line: terms.line, points: terms.points, ...old ? { pA: old.pA, pB: old.pB, pPush: old.pPush } : {} });
  const next = JSON.stringify({ ...terms, line: decStr(line), points: body.points, snapshot: snap });
  if (next.length > 24e3) no(413, "The challenge is too large.");
  const pts = body.points === terms.points ? "" : ` for ${body.points} points`;
  const log = JSON.stringify([...parse(bet.log, []), { at: now, by: me.name, type: "counter", note: `${me.name} offered A ${signed(line)}${pts}. It was A ${signed(dec(terms.line))}${pts ? ` for ${terms.points}` : ""}.` }].slice(-60));
  const rev = bet.rev + 1;
  const done = "EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?2 AND log = ?3)";
  const r = await db.batch([
    db.prepare("UPDATE bets SET terms = ?1, log = ?2, rev = rev + 1, updated = ?3 WHERE id = ?4 AND rev = ?5 AND state = 'sent'").bind(next, log, now, id3, bet.rev),
    db.prepare(`INSERT INTO versions (bet, n, by, line, points, was, mid, at) SELECT ?1, ?4, ?5, ?6, ?7, ?8, ?9, ?10 WHERE ${done}`).bind(id3, rev, log, bet.versions + 1, me.id, decStr(line), body.points, was, mid, now),
    // The version this replaces is no longer worth an alert.
    db.prepare(`UPDATE inbox SET seen = 1, push = CASE WHEN push = 'new' THEN 'skipped' ELSE push END WHERE bet = ?1 AND kind = 'sent' AND rev < ?2 AND ${done}`).bind(id3, rev, log),
    event(db, id3, rev, log, other, "sent", `${me.name} countered with A ${signed(line)}.`),
    db.prepare(`UPDATE autos SET due = 1, seq = seq + 1 WHERE bet = ?1 AND ${done}`).bind(id3, rev, log),
    tally(db, "counter")
  ]);
  return r[0].meta.changes ? {} : no(409, "Your buddy just changed this. Take another look.");
}

// src/domain/league.ts
var RULES_VERSION = 1;
function rotate(ids, round) {
  const list = ids.length % 2 ? [...ids, null] : [...ids];
  const n = list.length;
  if (n < 2) return [];
  const turn = (round % (n - 1) + (n - 1)) % (n - 1);
  const [fixed, ...rest2] = list;
  const spun = [...rest2.slice(rest2.length - turn), ...rest2.slice(0, rest2.length - turn)];
  const row = [fixed, ...spun];
  const out2 = [];
  for (let i = 0; i < n / 2; i++) {
    const [x, y] = [row[i], row[n - 1 - i]];
    if (x === null) out2.push([y, null]);
    else out2.push([x, y]);
  }
  return out2;
}
function leagueTable(entries, ids) {
  const rows = new Map(ids.map((id3) => [id3, { id: id3, rank: 0, played: 0, win: 0, loss: 0, push: 0, score: 0, streak: 0, best: 0, last: [] }]));
  const counted = entries.filter((e) => e.final && e.winner && e.b && rows.has(e.a) && rows.has(e.b)).sort((x, y) => x.week - y.week);
  for (const e of counted) for (const id3 of [e.a, e.b]) {
    const r = rows.get(id3);
    const o = e.winner === "push" ? "P" : e.winner === id3 ? "W" : "L";
    r.played++;
    if (o === "W") {
      r.win++;
      r.score += 1;
      r.streak++;
      r.best = Math.max(r.best, r.streak);
    } else {
      r.streak = 0;
      if (o === "P") {
        r.push++;
        r.score += 0.5;
      } else r.loss++;
    }
    r.last = [...r.last, o].slice(-5);
  }
  const list = [...rows.values()].sort((x, y) => y.score - x.score || y.win - x.win);
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (j < list.length && list[j].score === list[i].score && list[j].win === list[i].win) j++;
    const tied = list.slice(i, j);
    if (tied.length === 2) {
      const [x, y] = tied;
      const met = counted.filter((e) => e.a === x.id && e.b === y.id || e.a === y.id && e.b === x.id);
      const edge = met.reduce((n, e) => n + (e.winner === x.id ? 1 : e.winner === y.id ? -1 : 0), 0);
      if (edge < 0) {
        list[i] = y;
        list[i + 1] = x;
      }
      list[i].rank = i + 1;
      list[i + 1].rank = edge === 0 ? i + 1 : i + 2;
    } else for (const r of tied) r.rank = i + 1;
    i = j;
  }
  return list;
}

// hosting/leagues.js
var MAX = 24;
var league = async (db, me, id3) => await db.prepare("SELECT l.* FROM leagues l JOIN members m ON m.league = l.id AND m.user = ?2 AND m.state = 'in' WHERE l.id = ?1").bind(text(id3, 40, "The league"), me.id).first() ?? no(404, "That league isn't here.");
var bossOf = async (db, me, id3) => {
  const l = await league(db, me, id3);
  return l.boss === me.id ? l : no(403, "Only the commissioner can do that.");
};
var people = async (db, id3) => (await db.prepare("SELECT user, name, state, joined FROM members WHERE league = ?1 ORDER BY joined, user").bind(id3).all()).results;
var byCode = async (db, code, now) => await db.prepare("SELECT l.id, l.name, u.name AS boss FROM leagues l JOIN users u ON u.id = l.boss WHERE l.invite = ?1 AND l.invite_until > ?2").bind(plain(code), now).first() ?? no(404, "That league invite has expired or been replaced. Ask for a new one.");
var year = (v) => Number.isInteger(v) && v >= 2020 && v <= 2100 ? v : no(400, "Choose a season.");
var RESULTS = `SELECT p.*, b.state AS betState, b.sender, b.receiver, b.side, b.result, b.terms, x.state AS autoState, x.finalized,
  (SELECT outcome FROM ledger g WHERE g.bet = p.bet ORDER BY n DESC LIMIT 1) AS outcome, (SELECT a FROM ledger g WHERE g.bet = p.bet ORDER BY n DESC LIMIT 1) AS ta, (SELECT b FROM ledger g WHERE g.bet = p.bet ORDER BY n DESC LIMIT 1) AS tb
  FROM pairings p LEFT JOIN bets b ON b.id = p.bet LEFT JOIN autos x ON x.bet = p.bet`;
function standing(p) {
  const base2 = { id: p.id, season: p.season, week: p.week, a: p.a, b: p.b };
  const f = parse(p.frozen);
  if (f) return { ...base2, ...f };
  if (!p.b) return { ...base2, state: "bye", winner: null, final: false };
  if (p.state === "passed" || p.state === "void") return { ...base2, state: p.state, winner: null, final: false };
  if (!p.betState || p.betState === "cancelled") return { ...base2, state: "open", winner: null, final: false };
  if (p.betState !== "settled") return { ...base2, state: p.betState, bet: p.bet, winner: null, final: false };
  const sideA = p.side === "A" ? p.sender : p.receiver;
  const sideB = p.side === "A" ? p.receiver : p.sender;
  const winner = p.outcome === "push" ? "push" : p.outcome === "A" ? sideA : p.outcome === "B" ? sideB : null;
  const byHand2 = parse(p.result)?.by !== "auto";
  const mine = p.a === sideA;
  return { ...base2, state: "settled", bet: p.bet, winner, final: byHand2 || p.autoState === "final" || (p.finalized ?? null) !== null, scoreA: mine ? p.ta : p.tb, scoreB: mine ? p.tb : p.ta, line: parse(p.terms)?.line ?? "0", lineOn: mine ? "a" : "b" };
}
var openLeagueCalls = { async league_peek(db, body) {
  const l = await byCode(db, body.code, Date.now());
  return { name: l.name, boss: l.boss };
} };
var leagueCalls = {
  async league_new(db, me, body) {
    const name2 = text(body.name, 40, "A league name").trim() || no(400, "Give the league a name.");
    await count(db, `league|${me.id}`, 5, "That's enough new leagues for today.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM members WHERE user = ?1 AND state = 'in'").bind(me.id).first()).n >= 10) no(409, "You can be in up to 10 leagues.");
    const id3 = random(16);
    const now = Date.now();
    await db.batch([
      db.prepare("INSERT INTO leagues (id, name, season, boss, invite, invite_until, rules, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)").bind(id3, name2, year(body.season), me.id, random(12), now + 7 * DAY, RULES_VERSION, now),
      db.prepare("INSERT INTO members (league, user, name, state, joined) VALUES (?1, ?2, ?3, 'in', ?4)").bind(id3, me.id, me.name, now),
      tally(db, "league-new")
    ]);
    return { id: id3 };
  },
  async league_join(db, me, body) {
    const now = Date.now();
    const l = await byCode(db, body.code, now);
    if ((await db.prepare("SELECT COUNT(*) AS n FROM members WHERE user = ?1 AND state = 'in'").bind(me.id).first()).n >= 10) no(409, "You can be in up to 10 leagues.");
    const r = await db.prepare("INSERT INTO members (league, user, name, state, joined) SELECT ?1, ?2, ?3, 'in', ?4 WHERE (SELECT COUNT(*) FROM members WHERE league = ?1 AND state = 'in') < ?5 ON CONFLICT (league, user) DO UPDATE SET state = 'in', name = ?3, ended = NULL WHERE state <> 'removed'").bind(l.id, me.id, me.name, now, MAX).run();
    if (!r.meta.changes) {
      const m = await db.prepare("SELECT state FROM members WHERE league = ?1 AND user = ?2").bind(l.id, me.id).first();
      if (m?.state !== "in") no(409, m ? "The commissioner removed you from this league." : `This league is full. It holds ${MAX}.`);
    }
    return { id: l.id, name: l.name };
  },
  async league_invite(db, me, body) {
    const l = await bossOf(db, me, body.id);
    const code = body.off === true ? null : random(12);
    await db.prepare("UPDATE leagues SET invite = ?2, invite_until = ?3 WHERE id = ?1").bind(l.id, code, code ? Date.now() + 7 * DAY : null).run();
    return { invite: code };
  },
  async league_leave(db, me, body) {
    const l = await league(db, me, body.id);
    const others = (await people(db, l.id)).filter((m) => m.state === "in" && m.user !== me.id);
    if (l.boss === me.id && others.length) no(409, "Hand the league to someone else first.");
    await out(db, l.id, me.id, "left");
    return {};
  },
  async league_remove(db, me, body) {
    const l = await bossOf(db, me, body.id);
    const user = text(body.user, 40, "The member");
    if (user === me.id) no(400, "Leave the league instead.");
    await out(db, l.id, user, "removed");
    return {};
  },
  async league_transfer(db, me, body) {
    const l = await bossOf(db, me, body.id);
    const r = await db.prepare("UPDATE leagues SET boss = ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM members WHERE league = ?1 AND user = ?2 AND state = 'in')").bind(l.id, text(body.user, 40, "The member")).run();
    return r.meta.changes ? {} : no(404, "They aren't in this league.");
  },
  async league_season(db, me, body) {
    const l = await bossOf(db, me, body.id);
    if (year(body.season) <= l.season) no(409, "Choose a later season. Earlier ones stay as they are.");
    await db.prepare("UPDATE leagues SET season = ?2, rules = ?3 WHERE id = ?1").bind(l.id, body.season, RULES_VERSION).run();
    return {};
  },
  async league_round(db, me, body) {
    const l = await bossOf(db, me, body.id);
    const now = Date.now();
    const week = Number.isInteger(body.week) && body.week >= 1 && body.week <= 22 ? body.week : no(400, "Choose a week.");
    if (!isStat(body.stat)) no(400, "Choose a stat.");
    const fantasy2 = getStat(body.stat).aggregate === "fantasy";
    let scoring = null;
    if (fantasy2) {
      try {
        scoring = JSON.stringify(scoringRule(body.scoring));
      } catch {
        no(400, "The scoring rules weren't readable.");
      }
    }
    if (!Number.isInteger(body.points) || body.points < 1 || body.points > 1e6) no(400, "Points must be a whole number above 0.");
    if (!Number.isFinite(body.lock) || body.lock <= now || body.lock > now + 60 * DAY) no(400, "Choose a lock time that hasn't passed.");
    const first = await db.prepare("SELECT points FROM rounds WHERE league = ?1 AND season = ?2 ORDER BY week LIMIT 1").bind(l.id, l.season).first();
    if (first && first.points !== body.points) no(409, `Every week this season is for ${first.points} points, so the standings stay fair.`);
    const ids = (await people(db, l.id)).filter((m) => m.state === "in").map((m) => m.user);
    if (ids.length < 2) no(409, "A league needs at least two people.");
    let pairs;
    if (Array.isArray(body.pairs)) {
      pairs = body.pairs.map((p) => [p?.[0], p?.[1] ?? null]);
      const flat = pairs.flat().filter(Boolean);
      if (new Set(flat).size !== flat.length || flat.length !== ids.length || flat.some((x) => !ids.includes(x)) || pairs.filter((p) => !p[1]).length > ids.length % 2) no(400, "Everyone needs exactly one matchup, with at most one bye.");
    } else pairs = rotate(ids, (await db.prepare("SELECT COUNT(*) AS n FROM rounds WHERE league = ?1 AND season = ?2 AND week <> ?3").bind(l.id, l.season, week).first()).n);
    if (await db.prepare("SELECT 1 AS x FROM pairings WHERE league = ?1 AND season = ?2 AND week = ?3 AND bet IS NOT NULL LIMIT 1").bind(l.id, l.season, week).first()) no(409, "Someone has already sent a challenge this week, so it can't be changed.");
    await db.batch([
      db.prepare("DELETE FROM pairings WHERE league = ?1 AND season = ?2 AND week = ?3 AND bet IS NULL").bind(l.id, l.season, week),
      db.prepare("INSERT INTO rounds (league, season, week, stat, scoring, points, lock, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (league, season, week) DO UPDATE SET stat = ?4, scoring = ?5, points = ?6, lock = ?7").bind(l.id, l.season, week, body.stat, scoring, body.points, body.lock, now),
      ...pairs.map(([a, b]) => db.prepare("INSERT INTO pairings (id, league, season, week, a, b, state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open')").bind(random(16), l.id, l.season, week, a, b))
    ]);
    return {};
  },
  /** Sit a week out before it locks. */
  async league_pass(db, me, body) {
    const r = await db.prepare("UPDATE pairings SET state = 'passed' WHERE id = ?1 AND (a = ?2 OR b = ?2) AND state = 'open' AND (bet IS NULL OR bet IN (SELECT id FROM bets WHERE state IN ('declined', 'cancelled'))) AND EXISTS (SELECT 1 FROM rounds r WHERE r.league = pairings.league AND r.season = pairings.season AND r.week = pairings.week AND r.lock > ?3)").bind(text(body.pairing, 40, "The matchup"), me.id, Date.now()).run();
    return r.meta.changes ? {} : no(409, "That matchup can't be skipped now.");
  },
  async league_view(db, me, body) {
    const l = await league(db, me, body.id);
    const season = Number.isInteger(body.season) ? body.season : l.season;
    const [who, rounds, pairs, seasons] = await Promise.all([
      people(db, l.id),
      db.prepare("SELECT season, week, stat, scoring, points, lock FROM rounds WHERE league = ?1 AND season = ?2 ORDER BY week").bind(l.id, season).all(),
      db.prepare(`${RESULTS} WHERE p.league = ?1 AND p.season = ?2 ORDER BY p.week, p.id`).bind(l.id, season).all(),
      db.prepare("SELECT DISTINCT season FROM rounds WHERE league = ?1 ORDER BY season DESC").bind(l.id).all()
    ]);
    const matches = pairs.results.map(standing).map((m) => m.a === me.id || m.b === me.id ? m : { ...m, bet: void 0 });
    return {
      id: l.id,
      name: l.name,
      boss: l.boss,
      season,
      current: l.season,
      rules: l.rules,
      seasons: [.../* @__PURE__ */ new Set([l.season, ...seasons.results.map((s) => s.season)])].sort((x, y) => y - x),
      invite: l.boss === me.id && l.invite && l.invite_until > Date.now() ? l.invite : null,
      inviteUntil: l.boss === me.id ? l.invite_until : null,
      members: who.map((m) => ({ id: m.user, name: m.name, in: m.state === "in" })),
      rounds: rounds.results.map((r) => ({ ...r, scoring: parse(r.scoring) })),
      matches,
      table: leagueTable(matches, who.filter((m) => m.state === "in" || matches.some((x) => x.a === m.user || x.b === m.user)).map((m) => m.user))
    };
  }
};
async function out(db, id3, user, state) {
  await db.batch([
    db.prepare("UPDATE members SET state = ?3, ended = ?4 WHERE league = ?1 AND user = ?2 AND state = 'in'").bind(id3, user, state, Date.now()),
    db.prepare("UPDATE bets SET state = 'cancelled', rev = rev + 1, updated = ?3 WHERE state = 'sent' AND id IN (SELECT bet FROM pairings WHERE league = ?1 AND (a = ?2 OR b = ?2))").bind(id3, user, Date.now()),
    db.prepare("UPDATE pairings SET state = 'void' WHERE league = ?1 AND (a = ?2 OR b = ?2) AND b IS NOT NULL AND state = 'open' AND (bet IS NULL OR bet IN (SELECT id FROM bets WHERE state IN ('declined', 'cancelled')))").bind(id3, user)
  ]);
}
async function pairingFor(db, me, body, now) {
  const p = await db.prepare("SELECT p.*, r.stat, r.scoring, r.points, r.lock, b.state AS betState FROM pairings p JOIN rounds r ON r.league = p.league AND r.season = p.season AND r.week = p.week LEFT JOIN bets b ON b.id = p.bet WHERE p.id = ?1").bind(text(body.pairing, 40, "The matchup")).first() ?? no(404, "That league matchup isn't here.");
  if (!p.b || ![p.a, p.b].includes(me.id) || body.to !== (p.a === me.id ? p.b : p.a)) no(403, "That league matchup is between two other people.");
  if (now >= p.lock) no(409, "This week's league matchups have locked.");
  if (p.state !== "open" || p.bet && !["declined", "cancelled"].includes(p.betState)) no(409, "There's already a challenge for this league matchup.");
  const t = body.terms ?? {};
  if (t.statId !== p.stat || t.points !== p.points || t.week !== p.week || t.season !== p.season || JSON.stringify(t.scoring?.weights ?? null) !== JSON.stringify(parse(p.scoring)?.weights ?? null) || JSON.stringify(t.scoring?.bonuses ?? null) !== JSON.stringify(parse(p.scoring)?.bonuses ?? null)) no(409, "This doesn't match the week's league rules. Start it from the league page.");
  return p;
}
var leagueList = async (db, me) => (await db.prepare("SELECT l.id, l.name, l.season, l.boss = ?1 AS mine, (SELECT COUNT(*) FROM pairings p JOIN rounds r ON r.league = p.league AND r.season = p.season AND r.week = p.week LEFT JOIN bets b ON b.id = p.bet WHERE p.league = l.id AND p.season = l.season AND p.state = 'open' AND p.b IS NOT NULL AND (p.a = ?1 OR p.b = ?1) AND r.lock > ?2 AND (p.bet IS NULL OR b.state IN ('declined', 'cancelled'))) AS todo FROM leagues l JOIN members m ON m.league = l.id WHERE m.user = ?1 AND m.state = 'in' ORDER BY l.created").bind(me, Date.now()).all()).results.map((l) => ({ ...l, mine: !!l.mine }));
async function forgetMember(db, user) {
  const rows = (await db.prepare(`${RESULTS} WHERE p.a = ?1 OR p.b = ?1`).bind(user).all()).results;
  const ghost = `gone-${random(10)}`;
  const q = [];
  const kept = [];
  for (const p of rows) {
    const s = standing(p);
    const swap = (x) => x === user ? ghost : x;
    const keep = s.state === "settled" ? { state: "settled", winner: swap(s.winner), final: true, scoreA: s.scoreA, scoreB: s.scoreB, line: s.line, lineOn: s.lineOn } : s.b ? { state: "void", winner: null, final: false } : null;
    kept.push({ id: p.id, a: swap(p.a), b: swap(p.b), frozen: keep && JSON.stringify(keep) });
  }
  for (let i = 0; i < kept.length; i += 200) q.push(db.prepare("UPDATE pairings SET (a, b, bet, frozen) = (SELECT json_extract(j.value, '$.a'), json_extract(j.value, '$.b'), NULL, json_extract(j.value, '$.frozen') FROM json_each(?1) j WHERE json_extract(j.value, '$.id') = pairings.id) WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))").bind(JSON.stringify(kept.slice(i, i + 200))));
  q.push(
    db.prepare("UPDATE leagues SET boss = COALESCE((SELECT m.user FROM members m WHERE m.league = leagues.id AND m.state = 'in' AND m.user <> ?1 ORDER BY m.joined LIMIT 1), boss) WHERE boss = ?1").bind(user),
    db.prepare("UPDATE members SET user = ?2, name = 'Former member', state = 'left' WHERE user = ?1").bind(user, ghost)
  );
  for (const t of ["pairings", "rounds"]) q.push(db.prepare(`DELETE FROM ${t} WHERE league IN (SELECT id FROM leagues WHERE boss = ?1)`).bind(user));
  q.push(db.prepare("DELETE FROM members WHERE league IN (SELECT id FROM leagues WHERE boss = ?1)").bind(user), db.prepare("DELETE FROM leagues WHERE boss = ?1").bind(user));
  return q;
}

// hosting/pull.js
var ID = /^20\d\d_\d\d_[A-Z]{2,3}_[A-Z]{2,3}$/;
var HASH = /^[0-9a-f]{24}$/;
var PER_RUN = 4;
var MIN = 6e4;
var wait = (n) => Math.min(120, 5 * 2 ** (n - 1)) * MIN - MIN / 2;
var FRESH = { at: 0, ok: null, seen: null, bad: null, fails: {}, held: {}, left: 0, since: null };
var pullState = async (db) => ({ ...FRESH, ...parse((await db.prepare("SELECT v FROM meta WHERE k = 'pull'").first())?.v, {}) });
var save = (db, s) => db.prepare("INSERT INTO meta (k, v) VALUES ('pull', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1").bind(JSON.stringify(s)).run();
async function pull(db, env, now = Date.now()) {
  if (!env.statsUrl || !env.flags.has("scoring")) return 0;
  const get = async (f) => {
    const r = await env.fetch(`${env.statsUrl}/${f}`, { headers: { "user-agent": "buddy-bets" }, signal: AbortSignal.timeout(1e4) });
    if (!r.ok) throw new Error(`answered ${r.status}`);
    return r.text();
  };
  const s = await pullState(db);
  let index = null;
  let list = [];
  try {
    index = parse(await get("index.json"));
    list = Object.entries(index?.games ?? {}).filter(([id3, h]) => ID.test(id3) && HASH.test(h)).slice(0, 120);
    if (index?.v !== 1 || Number.isNaN(Date.parse(index.at)) || !list.length) throw new Error("wasn't readable");
    if (Date.parse(index.at) > now + 6e5) throw new Error("is dated in the future");
  } catch (e) {
    await save(db, { ...s, bad: { since: s.bad?.since ?? now, n: (s.bad?.n ?? 0) + 1, why: String(e?.message ?? e).slice(0, 80) } });
    return 0;
  }
  const at = Date.parse(index.at);
  if (at < s.at) return 0;
  const fresh = at > s.at;
  if (!fresh && !s.left && !s.bad) return 0;
  const have = new Map((await db.prepare("SELECT id, hash FROM games WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(list.map(([id3]) => id3))).all()).results.map((g) => [g.id, g.hash]));
  if (fresh) {
    const same2 = JSON.stringify(list.filter(([id3, h]) => have.get(id3) === h && !s.fails[id3]).map(([id3]) => id3));
    await db.batch([
      db.prepare("UPDATE games SET as_of = ?2 WHERE as_of < ?2 AND id IN (SELECT value FROM json_each(?1))").bind(same2, Math.min(at, now)),
      db.prepare("UPDATE autos SET due = 1, seq = seq + 1 WHERE state = 'provisional' AND final_at <= ?2 AND bet IN (SELECT bet FROM auto_games WHERE game IN (SELECT value FROM json_each(?1)))").bind(same2, now)
    ]);
  }
  const want = list.filter(([id3, h]) => have.get(id3) !== h && s.held[id3] !== h);
  const open2 = new Set(want.map(([id3]) => id3));
  const fails = Object.fromEntries(Object.entries(s.fails).filter(([id3]) => open2.has(id3)));
  const held3 = Object.fromEntries(list.filter(([id3, h]) => s.held[id3] === h));
  const weeks = [...new Set(list.map(([id3]) => id3.slice(0, 7)))];
  const gone = (await db.prepare("SELECT id FROM games WHERE substr(id, 1, 7) IN (SELECT value FROM json_each(?1)) AND id NOT IN (SELECT value FROM json_each(?2)) AND status NOT IN ('final', 'unlisted') AND as_of < ?3 ORDER BY kickoff").bind(JSON.stringify(weeks), JSON.stringify(list.map(([id3]) => id3)), Math.min(at, now)).all()).results;
  const ready = want.filter(([id3]) => !fails[id3] || fails[id3].until <= now).sort(([a], [b]) => (fails[a]?.until ?? 0) - (fails[b]?.until ?? 0)).slice(0, PER_RUN);
  const drop = gone.slice(0, PER_RUN - (ready.length ? 1 : 0));
  const next = ready.slice(0, PER_RUN - drop.length);
  const games = [];
  await Promise.all(next.map(async ([id3, h]) => {
    try {
      const text2 = await get(`games/${id3}.json`);
      if (text2.length > 6e4) throw new Error("is too large");
      if ((await sha(text2)).slice(0, 24) !== h) throw new Error("doesn't match the list");
      const g = { ...parse(text2), asOf: index.at };
      if (g.id !== id3) throw new Error("is for another game");
      games.push(gameFile(g));
    } catch (e) {
      const n = (fails[id3]?.n ?? 0) + 1;
      fails[id3] = { n, since: fails[id3]?.since ?? now, until: now + wait(n), why: String(e?.message ?? e).slice(0, 80) };
    }
  }));
  const order = next.map(([id3]) => id3);
  games.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const lost = !drop.length ? [] : (await db.prepare("SELECT body FROM games WHERE id IN (SELECT value FROM json_each(?1)) ORDER BY kickoff").bind(JSON.stringify(drop.map((g) => g.id))).all()).results.map((g) => ({ ...parse(g.body), status: "unlisted", complete: false, players: {}, asOf: index.at }));
  if (games.length || lost.length) {
    const r = await ingest(db, { source: String(index.source ?? "nflverse"), games: [...lost, ...games] }, now);
    for (const g of games) {
      delete fails[g.id];
      if (r.refused.includes(g.id)) held3[g.id] = list.find(([id3]) => id3 === g.id)[1];
    }
  }
  const left = want.length - games.length + gone.length - lost.length;
  await save(db, { at, ok: games.length ? now : s.ok, seen: now, bad: null, fails, held: held3, left, since: left ? s.since ?? now : null });
  return games.length + lost.length;
}
var HOUR = 60 * MIN;
async function health(db, env, now = Date.now()) {
  if (!env.flags.has("scoring")) return { ok: true, scoring: false, problems: [] };
  const s = await pullState(db);
  const [due, behind, quiet, bare] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM autos WHERE due = 1").first(),
    // Kicked off over 36 hours ago, still no full stats, and someone is waiting on it.
    db.prepare("SELECT id, kickoff, as_of FROM games WHERE status IN ('scheduled', 'live', 'final') AND kickoff < ?1 AND COALESCE(json_extract(body, '$.complete'), 0) = 0 AND id IN (SELECT ag.game FROM auto_games ag JOIN bets b ON b.id = ag.bet WHERE b.state = 'accepted') ORDER BY kickoff LIMIT 20").bind(now - 36 * HOUR).all(),
    // nflverse never says why a game has no score. Only a person can.
    db.prepare("SELECT id, status, kickoff FROM games WHERE status = 'unlisted' OR (status IN ('scheduled', 'live') AND kickoff < ?1) ORDER BY kickoff LIMIT 20").bind(now - 24 * HOUR).all(),
    db.prepare("SELECT COUNT(*) AS n FROM games WHERE status = 'scheduled' AND kickoff BETWEEN ?1 AND ?2 AND json_type(body, '$.who') IS NULL").bind(now, now + 168 * HOUR).first()
  ]);
  const problems = [];
  const failing = Object.entries(s.fails).map(([game, f]) => ({ game, tries: f.n, since: f.since, next: f.until, why: f.why }));
  if (env.statsUrl) {
    if (s.bad && now - s.bad.since > HOUR) problems.push(`The stats list has been failing for ${Math.round((now - s.bad.since) / HOUR)} hours: it ${s.bad.why}.`);
    if (s.at && now - s.at > 30 * HOUR) problems.push(`The newest stats list is ${Math.round((now - s.at) / HOUR)} hours old.`);
    const stuck = failing.filter((f) => now - f.since > 3 * HOUR);
    if (stuck.length) problems.push(`${stuck.length} game file${stuck.length > 1 ? "s haven't" : " hasn't"} loaded for over 3 hours: ${stuck.slice(0, 5).map((f) => f.game).join(", ")}.`);
    if (s.left && s.since && now - s.since > 6 * HOUR) problems.push(`${s.left} games have been waiting to load for ${Math.round((now - s.since) / HOUR)} hours.`);
  }
  if (due.n > 40) problems.push(`${due.n} challenges are waiting to be worked out.`);
  if (behind.results.length) problems.push(`No full stats more than 36 hours after kickoff: ${behind.results.map((g) => g.id).join(", ")}.`);
  const late = quiet.results.filter((g) => g.status !== "unlisted").map((g) => g.id);
  const off = quiet.results.filter((g) => g.status === "unlisted").map((g) => g.id);
  if (late.length) problems.push(`No score a day after kickoff: ${late.join(", ")}. If it was postponed, suspended or cancelled, mark it in game-status.json.`);
  if (off.length) problems.push(`Gone from the schedule: ${off.join(", ")}. Find out what happened and mark it in game-status.json.`);
  return { ok: !problems.length, scoring: true, problems, list: s.at || null, listSeen: s.seen, lastStored: s.ok, toLoad: s.left, failing, held: Object.keys(s.held), grading: due.n, noRosters: bare.n, behind: behind.results.map((g) => ({ game: g.id, checked: g.as_of })) };
}

// hosting/push.js
var enc = new TextEncoder();
var b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var un64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
var join = (...parts) => {
  const out2 = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out2.set(p, i);
    i += p.length;
  }
  return out2;
};
var EC = { name: "ECDH", namedCurve: "P-256" };
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
async function encrypt(message, p256dh, auth, fixed) {
  const theirs = un64(p256dh);
  const pub = await crypto.subtle.importKey("raw", theirs, EC, false, []);
  const pair2 = fixed?.pair ?? await crypto.subtle.generateKey(EC, true, ["deriveBits"]);
  const mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair2.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, pair2.privateKey, 256));
  const ikm = await hkdf(un64(auth), secret, join(enc.encode("WebPush: info\0"), theirs, mine), 32);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(enc.encode(message), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}
async function vapid(endpoint, jwk, contact, now = Date.now()) {
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const part = (o) => b64(enc.encode(JSON.stringify(o)));
  const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1e3) + 12 * 3600, sub: contact })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head));
  return `vapid t=${head}.${b64(sig)}, k=${publicKey(jwk)}`;
}
var publicKey = (jwk) => b64(join(new Uint8Array([4]), un64(jwk.x), un64(jwk.y)));
var HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
var allowed = (u, env) => {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && HOSTS.test(x.hostname) || !!env.pushTestOrigin && x.origin === env.pushTestOrigin;
  } catch {
    return false;
  }
};
var pushCalls = {
  async push_on(db, me, body, env) {
    if (!env.vapid) no(503, "Alerts aren't set up yet.");
    const endpoint = text(body.endpoint, 600, "The device");
    if (!allowed(endpoint, env)) no(400, "This browser's alert service isn't supported.");
    const p = text(body.p256dh, 100, "The device");
    const a = text(body.auth, 40, "The device");
    try {
      if (un64(p).length !== 65 || un64(a).length !== 16) no(400, "This browser's alert details weren't readable.");
    } catch {
      no(400, "This browser's alert details weren't readable.");
    }
    await db.prepare("INSERT INTO subs (endpoint, user, session, p256dh, auth, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (endpoint) DO UPDATE SET user = ?2, session = ?3, p256dh = ?4, auth = ?5, fails = 0").bind(endpoint, me.id, me.session, p, a, Date.now()).run();
    await db.prepare("DELETE FROM subs WHERE user = ?1 AND endpoint NOT IN (SELECT endpoint FROM subs WHERE user = ?1 ORDER BY created DESC LIMIT 10)").bind(me.id).run();
    return {};
  },
  async push_off(db, me, body) {
    await db.prepare("DELETE FROM subs WHERE user = ?1 AND endpoint = ?2").bind(me.id, text(body.endpoint, 600, "The device")).run();
    return {};
  }
};
function quietFor(q, now) {
  if (!q || q.from === q.to) return 0;
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: q.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number);
  const at = h * 60 + m;
  const [f, t] = [q.from, q.to].map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)));
  const inside = f < t ? at >= f && at < t : at >= f || at < t;
  return inside ? ((t - at + 1440) % 1440 || 1440) * 6e4 : 0;
}
var MAX_TRIES = 5;
async function deliver(db, env, now = Date.now(), limit = 6) {
  if (!env.vapid || !env.flags.has("push")) return 0;
  const due = (await db.prepare("SELECT i.*, b.state AS betState, b.id AS live FROM inbox i LEFT JOIN bets b ON b.id = i.bet WHERE i.push = 'new' AND i.next <= ?1 ORDER BY i.next, i.at LIMIT ?2").bind(now, limit).all()).results;
  let done = 0;
  for (const x of due) {
    const claim = await db.prepare("UPDATE inbox SET tries = tries + 1, next = ?3 WHERE id = ?1 AND push = 'new' AND next = ?2").bind(x.id, x.next, now + 12e4).run();
    if (!claim.meta.changes) continue;
    const end = (state, next = 0) => db.prepare("UPDATE inbox SET push = ?2, next = ?3 WHERE id = ?1").bind(x.id, state, next).run();
    const p = await prefsOf(db, x.user);
    const stale = !x.live || x.seen || x.kind === "sent" && x.betState !== "sent" || now - x.at > 864e5;
    if (stale || !p.on[x.kind]) {
      await end("skipped");
      continue;
    }
    const wait2 = quietFor(p.quiet, now);
    if (wait2) {
      await db.prepare("UPDATE inbox SET tries = tries - 1, next = ?2 WHERE id = ?1").bind(x.id, now + wait2).run();
      continue;
    }
    const subs = (await db.prepare("SELECT s.* FROM subs s JOIN sessions k ON k.hash = s.session AND k.user = s.user WHERE s.user = ?1 AND s.endpoint NOT IN (SELECT endpoint FROM deliveries WHERE inbox = ?2 AND state = 'sent')").bind(x.user, x.id).all()).results;
    if (!subs.length) {
      await end("none");
      continue;
    }
    let retry = false;
    const text2 = JSON.stringify({ id: x.id, bet: x.bet, title: "Buddy Bets", body: p.hidden ? "You have a challenge update." : x.title });
    for (const s of subs) {
      let status = 0;
      try {
        const r = await env.fetch(s.endpoint, { method: "POST", headers: { authorization: await vapid(s.endpoint, env.vapid, env.contact, now), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "43200", urgency: "normal", topic: x.bet.slice(0, 32) }, body: await encrypt(text2, s.p256dh, s.auth) });
        status = r.status;
      } catch {
        status = 0;
      }
      const ok = status >= 200 && status < 300;
      const gone = status === 404 || status === 410;
      if (!ok && !gone) retry = true;
      const q = [db.prepare("INSERT INTO deliveries (inbox, endpoint, state, status, at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (inbox, endpoint) DO UPDATE SET state = ?3, status = ?4, at = ?5").bind(x.id, s.endpoint, ok ? "sent" : gone ? "gone" : "failed", status, now), tally(db, ok ? "push-sent" : "push-failed")];
      if (gone) q.push(db.prepare("DELETE FROM subs WHERE endpoint = ?1").bind(s.endpoint));
      await db.batch(q);
      done += ok ? 1 : 0;
    }
    if (!retry) await end("done");
    else if (x.tries + 1 >= MAX_TRIES) await end("failed");
    else await db.prepare("UPDATE inbox SET next = ?2 WHERE id = ?1").bind(x.id, now + 6e4 * 4 ** x.tries).run();
  }
  return done;
}

// hosting/shares.js
var BENCH = /^(BN|BE|BENCH|IR|TAXI)/i;
var POS = ["QB", "RB", "WR", "TE", "K", "DST", "DL", "LB", "DB"];
var clean = (v, max) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").trim().slice(0, max) : "";
function team2(v) {
  if (typeof v !== "object" || v === null || !Array.isArray(v.players) || !v.players.length || v.players.length > 60) no(400, "That team wasn't readable.");
  const players = v.players.map((p) => ({
    id: clean(p?.id, 120),
    nfl: /^\d\d-\d{7}$/.test(p?.nfl ?? "") ? p.nfl : null,
    name: clean(p?.name, 60),
    position: POS.includes(p?.position) ? p.position : no(400, "That team wasn't readable."),
    team: clean(p?.team, 5),
    slot: clean(p?.slot, 10)
  }));
  if (players.some((p) => !p.id || !p.name || !p.slot || p.id.startsWith("demo-")) || new Set(players.map((p) => p.id)).size !== players.length) no(400, "That team wasn't readable.");
  const whole = (n, a, b) => Number.isInteger(n) && n >= a && n <= b ? n : no(400, "That team wasn't readable.");
  return { name: clean(v.name, 60) || no(400, "Give the team a name first."), season: whole(v.season, 2e3, 2100), week: whole(v.week, 1, 22), scoring: ["standard", "half", "ppr"].includes(v.scoring) ? v.scoring : "ppr", players };
}
var rosterId = (v) => {
  const id3 = text(v, 120, "The team");
  return id3.startsWith("demo") || id3.startsWith("buddy:") ? no(403, "Only your own team can be shared.") : id3;
};
var seen = (body, scope) => ({ ...body, players: scope === "bench" ? body.players : body.players.filter((p) => !BENCH.test(p.slot)) });
var widest = async (db, owner, roster2) => (await db.prepare("SELECT MAX(CASE scope WHEN 'bench' THEN 2 ELSE 1 END) AS n FROM shares WHERE owner = ?1 AND roster = ?2 AND active = 1").bind(owner, roster2).first()).n ?? 0;
async function store(db, me, id3, body, base2) {
  const max = await widest(db, me, id3);
  if (!max) no(403, "You're not sharing that team.");
  const keep = max === 2 ? body : seen(body, "starters");
  if (!keep.players.length) no(400, "That team has no starters to share.");
  const packedBody = packed(keep, 14e3, "The team");
  const hash = (await sha(packedBody)).slice(0, 24);
  const old = await db.prepare("SELECT rev, hash FROM teams WHERE owner = ?1 AND id = ?2").bind(me, id3).first();
  if (old?.hash === hash) return { rev: old.rev, changed: false };
  if (old && base2 !== old.rev) return { conflict: true, rev: old.rev };
  const rev = (old?.rev ?? 0) + 1;
  const r = old ? await db.prepare("UPDATE teams SET rev = ?3, hash = ?4, body = ?5, updated = ?6 WHERE owner = ?1 AND id = ?2 AND rev = ?7 AND EXISTS (SELECT 1 FROM shares WHERE owner = ?1 AND roster = ?2 AND active = 1)").bind(me, id3, rev, hash, packedBody, Date.now(), old.rev).run() : await db.prepare("INSERT OR IGNORE INTO teams (owner, id, rev, hash, body, updated) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM shares WHERE owner = ?1 AND roster = ?2 AND active = 1)").bind(me, id3, rev, hash, packedBody, Date.now()).run();
  if (!r.meta.changes) return { conflict: true, rev: old?.rev ?? 0 };
  await tally(db, "team-publish").run();
  return { rev, changed: true };
}
async function tidy(db, owner, roster2) {
  const max = await widest(db, owner, roster2);
  if (!max) {
    await db.prepare("DELETE FROM teams WHERE owner = ?1 AND id = ?2 AND NOT EXISTS (SELECT 1 FROM shares WHERE owner = ?1 AND roster = ?2 AND active = 1)").bind(owner, roster2).run();
    return;
  }
  if (max === 2) return;
  const t = await db.prepare("SELECT rev, body FROM teams WHERE owner = ?1 AND id = ?2").bind(owner, roster2).first();
  if (!t) return;
  const body = JSON.stringify(seen(JSON.parse(t.body), "starters"));
  if (body !== t.body) await db.prepare("UPDATE teams SET body = ?3, hash = ?4, rev = rev + 1, updated = ?5 WHERE owner = ?1 AND id = ?2 AND rev = ?6").bind(owner, roster2, body, (await sha(body)).slice(0, 24), Date.now(), t.rev).run();
}
var shareCalls = {
  async share_set(db, me, body) {
    const buddy = text(body.to, 40, "The buddy");
    const id3 = rosterId(body.roster);
    if (body.scope !== "starters" && body.scope !== "bench") no(400, "Choose what to share.");
    const t = team2(body.team);
    if (!await linked(db, me.id, buddy)) no(403, "You need to be buddies first.");
    await count(db, `share|${me.id}`, 60, "That's enough sharing changes for today.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM shares WHERE owner = ?1 AND active = 1").bind(me.id).first()).n >= 100) no(409, "You're sharing as much as this can hold.");
    const [a, b] = me.id < buddy ? [me.id, buddy] : [buddy, me.id];
    const r = await db.prepare("INSERT INTO shares (owner, buddy, roster, scope, rev, active, updated) SELECT ?1, ?2, ?3, ?4, 1, 1, ?5 WHERE EXISTS (SELECT 1 FROM links WHERE a = ?6 AND b = ?7 AND state = 'linked') ON CONFLICT (owner, buddy, roster) DO UPDATE SET scope = ?4, active = 1, rev = rev + 1, updated = ?5").bind(me.id, buddy, id3, body.scope, Date.now(), a, b).run();
    if (!r.meta.changes) no(403, "You need to be buddies first.");
    await db.batch([db.prepare("DELETE FROM wants WHERE asker = ?1 AND owner = ?2").bind(buddy, me.id), tally(db, "share-set")]);
    const kept = await db.prepare("SELECT rev FROM teams WHERE owner = ?1 AND id = ?2").bind(me.id, id3).first();
    const out2 = await store(db, me.id, id3, t, Number.isInteger(body.base) ? body.base : kept?.rev ?? 0);
    await tidy(db, me.id, id3);
    return out2;
  },
  async share_stop(db, me, body) {
    const id3 = text(body.roster, 120, "The team");
    const r = typeof body.to === "string" ? await db.prepare("DELETE FROM shares WHERE owner = ?1 AND roster = ?2 AND buddy = ?3").bind(me.id, id3, body.to).run() : await db.prepare("DELETE FROM shares WHERE owner = ?1 AND roster = ?2").bind(me.id, id3).run();
    await tidy(db, me.id, id3);
    if (r.meta.changes) await tally(db, "share-stop").run();
    return {};
  },
  async team_publish(db, me, body) {
    const id3 = rosterId(body.roster);
    const t = team2(body.team);
    if (!await widest(db, me.id, id3)) no(403, "You're not sharing that team.");
    await count(db, `publish|${me.id}`, 200, "That's enough team updates for today.");
    return store(db, me.id, id3, t, Number.isInteger(body.base) ? body.base : -1);
  },
  /** Your own stored copy, for sorting out edits made on two devices. */
  async team_mine(db, me, body) {
    const t = await db.prepare("SELECT rev, body, updated FROM teams WHERE owner = ?1 AND id = ?2").bind(me.id, text(body.roster, 120, "The team")).first() ?? no(404, "That team isn't shared.");
    return { rev: t.rev, updated: t.updated, team: JSON.parse(t.body) };
  },
  async team_ask(db, me, body) {
    const owner = text(body.id, 40, "The buddy");
    if (!await linked(db, me.id, owner)) no(403, "You need to be buddies first.");
    await count(db, `want|${me.id}`, 30, "That's enough requests for today.");
    await db.prepare("INSERT OR IGNORE INTO wants (asker, owner, state, created) VALUES (?1, ?2, 'open', ?3)").bind(me.id, owner, Date.now()).run();
    return {};
  },
  async team_ignore(db, me, body) {
    await db.prepare("UPDATE wants SET state = 'ignored' WHERE asker = ?1 AND owner = ?2").bind(text(body.id, 40, "The buddy"), me.id).run();
    return {};
  }
};
async function shareNews(db, me, have) {
  const known = typeof have === "object" && have !== null ? have : {};
  const [mine, theirs, wants] = await Promise.all([
    db.prepare("SELECT s.buddy, s.roster, s.scope, s.rev, t.rev AS teamRev, t.updated FROM shares s LEFT JOIN teams t ON t.owner = s.owner AND t.id = s.roster WHERE s.owner = ?1 AND s.active = 1").bind(me).all(),
    db.prepare("SELECT s.owner, u.name AS ownerName, s.roster, s.scope, s.rev AS grantRev, t.rev, t.updated, t.body FROM shares s JOIN teams t ON t.owner = s.owner AND t.id = s.roster JOIN users u ON u.id = s.owner JOIN links l ON l.state = 'linked' AND ((l.a = s.owner AND l.b = s.buddy) OR (l.a = s.buddy AND l.b = s.owner)) WHERE s.buddy = ?1 AND s.active = 1").bind(me).all(),
    db.prepare("SELECT asker, owner, state FROM wants WHERE asker = ?1 OR (owner = ?1 AND state = 'open')").bind(me).all()
  ]);
  return {
    shares: mine.results,
    shared: theirs.results.map((t) => {
      const key = `buddy:${t.owner}:${t.roster}`;
      const stamp = `${t.grantRev}.${t.rev}`;
      const base2 = { key, owner: t.owner, ownerName: t.ownerName, scope: t.scope, stamp, updated: t.updated };
      return known[key] === stamp ? { ...base2, same: true } : { ...base2, ...seen(parse(t.body), t.scope) };
    }),
    wants: wants.results.map((w) => w.asker === me ? { id: w.owner, mine: true } : { id: w.asker, mine: false })
  };
}
var cutShares = (db, x, y) => [
  db.prepare("DELETE FROM shares WHERE (owner = ?1 AND buddy = ?2) OR (owner = ?2 AND buddy = ?1)").bind(x, y),
  db.prepare("DELETE FROM wants WHERE (asker = ?1 AND owner = ?2) OR (asker = ?2 AND owner = ?1)").bind(x, y),
  db.prepare("DELETE FROM teams WHERE owner IN (?1, ?2) AND NOT EXISTS (SELECT 1 FROM shares s WHERE s.owner = teams.owner AND s.roster = teams.id AND s.active = 1)").bind(x, y)
];

// hosting/sleeper.js
var BASE = "https://api.sleeper.app/v1/";
var id2 = /^\d{1,24}$/;
var PATHS = {
  user: (b) => /^[A-Za-z0-9_]{1,40}$/.test(b.name ?? "") ? `user/${b.name}` : no(400, "That doesn't look like a Sleeper username."),
  leagues: (b) => id2.test(b.user) && /^20\d\d$/.test(String(b.season)) ? `user/${b.user}/leagues/nfl/${b.season}` : no(400, "That lookup wasn't readable."),
  league: (b) => id2.test(b.league) ? `league/${b.league}` : no(400, "That lookup wasn't readable."),
  users: (b) => id2.test(b.league) ? `league/${b.league}/users` : no(400, "That lookup wasn't readable."),
  rosters: (b) => id2.test(b.league) ? `league/${b.league}/rosters` : no(400, "That lookup wasn't readable.")
};
var held = /* @__PURE__ */ new Map();
var HOLD = 6e4;
var rest = 0;
async function sleeper(body, env, now = Date.now()) {
  if (!Object.hasOwn(PATHS, body.what)) no(400, "That lookup wasn't readable.");
  const path = PATHS[body.what](body);
  const old = held.get(path);
  if (old && now - old.at < (env.sleeperHold ?? HOLD)) return { data: await old.p, at: old.at };
  if (now < rest) no(429, "Sleeper is busy. Your last lineup is still here. Try again in a few minutes.");
  const p = (async () => {
    let r;
    try {
      r = await env.fetch(BASE + path, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12e3) });
    } catch {
      no(502, "Couldn't reach Sleeper. Try again in a minute.");
    }
    if (r.status === 429) {
      rest = now + 3e5;
      no(429, "Sleeper is busy. Your last lineup is still here. Try again in a few minutes.");
    }
    if (r.status === 404) return null;
    if (!r.ok) no(502, "Sleeper isn't answering right now. Try again in a minute.");
    const t = await r.text();
    if (t.length > 2e6) no(502, "Sleeper sent more than this can read.");
    try {
      return JSON.parse(t);
    } catch {
      return no(502, "Sleeper sent something unreadable. Try again in a minute.");
    }
  })();
  held.set(path, { p, at: now });
  if (held.size > 200) held.delete(held.keys().next().value);
  try {
    return { data: await p, at: now };
  } catch (e) {
    held.delete(path);
    throw e;
  }
}

// hosting/api.js
var LIMITS = { users: 2e3, signupsPerDay: 300, signupsPerIp: 8, triesPerIp: 30, buddies: 50, asksPerDay: 30, sendsPerDay: 60, open: 200 };
async function visitor(db, req) {
  let salt = (await db.prepare("SELECT v FROM meta WHERE k = 'salt'").first())?.v;
  if (!salt) {
    await db.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('salt', ?1)").bind(random(32)).run();
    salt = (await db.prepare("SELECT v FROM meta WHERE k = 'salt'").first()).v;
  }
  return (await sha(`${salt}|${Math.floor(Date.now() / DAY)}|${req.headers.get("cf-connecting-ip") ?? "local"}`)).slice(0, 24);
}
async function session(db, user) {
  const token = random(40);
  await db.prepare("INSERT INTO sessions (hash, user, created) VALUES (?1, ?2, ?3)").bind(await sha(token), user, Date.now()).run();
  await db.prepare("DELETE FROM sessions WHERE user = ?1 AND hash NOT IN (SELECT hash FROM sessions WHERE user = ?1 ORDER BY created DESC LIMIT 10)").bind(user).run();
  return token;
}
async function connect(db, me, other, state) {
  if (me === other) no(400, "That's you.");
  const [a, b] = pair(me, other);
  const old = await db.prepare("SELECT state, asker FROM links WHERE a = ?1 AND b = ?2").bind(a, b).first();
  if (old?.state === "linked") return "linked";
  const next = state === "linked" || old && old.asker === other ? "linked" : "asked";
  if (!old) {
    for (const id3 of [me, other]) if ((await db.prepare("SELECT COUNT(*) AS n FROM links WHERE a = ?1 OR b = ?1").bind(id3).first()).n >= LIMITS.buddies) no(409, `Each person can have up to ${LIMITS.buddies} buddies.`);
  }
  await db.prepare("INSERT INTO links (a, b, state, asker, created) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (a, b) DO UPDATE SET state = ?3").bind(a, b, next, me, Date.now()).run();
  return next;
}
var byInvite = async (db, code) => await db.prepare("SELECT id, name FROM users WHERE invite = ?1").bind(plain(code)).first() ?? no(404, "That invite link has been replaced or mistyped. Ask for a new one.");
var FEATURES = ["sharing", "scoring", "push", "sleeper", "leagues", "counter", "funnel"];
var OFF2 = { flags: /* @__PURE__ */ new Set(), fetch: (...a) => fetch(...a) };
var NEEDS = { share_set: "sharing", share_stop: "sharing", team_publish: "sharing", team_mine: "sharing", team_ask: "sharing", team_ignore: "sharing", push_on: "push", push_off: "push", counter: "counter", passed: "funnel" };
var needs = (name2) => NEEDS[name2] ?? (name2.startsWith("league_") ? "leagues" : name2 === "sleeper" ? "sleeper" : null);
var PAGE = 200;
var LEGACY = 2e3;
var ROWS = `SELECT b.*, s.name AS senderName, r.name AS receiverName, x.state AS autoState, x.track, x.lock, x.final_at AS finalAt, ${KEPT} AS kept, (SELECT g.name FROM pairings p JOIN leagues g ON g.id = p.league WHERE p.bet = b.id) AS league, ${TURN} AS turn, (SELECT c.was FROM versions c WHERE c.bet = b.id ORDER BY c.n DESC LIMIT 1) AS was, (SELECT COUNT(*) FROM versions c WHERE c.bet = b.id) AS versions`;
async function history(db, me, from, after, limit, now, old = false) {
  const r = (await db.prepare(`${ROWS} FROM (SELECT id FROM bets WHERE (sender = ?1 OR receiver = ?1) AND updated >= ?2 AND (updated, id) > (?3, ?4) ORDER BY updated, id LIMIT ?5) k JOIN bets b ON b.id = k.id JOIN users s ON s.id = b.sender JOIN users r ON r.id = b.receiver LEFT JOIN autos x ON x.bet = b.id ORDER BY b.updated, b.id`).bind(me.id, from, after?.at ?? -1, after?.id ?? "", limit + 1).all()).results;
  const rows = r.slice(0, limit);
  const end = rows.at(-1);
  const gate2 = await gateRows(db, rows, now);
  return { bets: rows.map((b) => shown(b, gate2.get(b.id), now, old)), next: r.length > limit ? { at: end.updated, id: end.id } : null };
}
var cursor = (v) => v === void 0 || v === null ? null : Number.isFinite(v.at) && typeof v.id === "string" && v.id.length <= 60 ? { at: v.at, id: v.id } : no(400, "That place in the list wasn't readable.");
var shown = (b, g, now, old) => ({ id: b.id, sender: b.sender, receiver: b.receiver, senderName: b.senderName, receiverName: b.receiverName, side: b.side, state: b.state, rev: b.rev, created: b.created, updated: b.updated, terms: JSON.parse(b.terms), proposal: b.proposal && JSON.parse(b.proposal), result: b.result && JSON.parse(b.result), log: JSON.parse(b.log), ...gateView(g, b.track ? tracked(b) : null, now, old), ...b.league ? { league: b.league } : {}, ...b.versions ? { turn: b.turn, counter: { ...parse(b.was), n: b.versions } } : {} });
var tracked = (b) => {
  const t = parse(b.track);
  return t && { ...t, state: b.autoState, lock: b.lock, finalAt: b.finalAt };
};
async function everything(db, me, body, env) {
  const since = body.since;
  const from = Number.isFinite(since) ? since : 0;
  const now = Date.now();
  const after = cursor(body.after);
  if (after) return { now, ...await history(db, me, from, after, PAGE, now) };
  const page = await history(db, me, from, null, body.paged === true ? PAGE : LEGACY, now, body.paged !== true);
  const people2 = await db.prepare("SELECT u.id, u.name, l.state, l.asker FROM links l JOIN users u ON u.id = CASE WHEN l.a = ?1 THEN l.b ELSE l.a END WHERE l.a = ?1 OR l.b = ?1").bind(me.id).all();
  return {
    me: { id: me.id, name: me.name, invite: me.invite },
    now,
    buddies: people2.results.filter((p) => p.state === "linked").map((p) => ({ id: p.id, name: p.name })),
    asks: people2.results.filter((p) => p.state === "asked").map((p) => ({ id: p.id, name: p.name, mine: p.asker === me.id })),
    bets: page.bets,
    ...page.next ? { next: page.next } : {},
    ...env.flags.size ? { features: [...env.flags], ...env.vapid ? { pushKey: publicKey(env.vapid) } : {}, ...await inboxNews(db, me.id) } : {},
    ...env.flags.has("sharing") ? await shareNews(db, me.id, body.have) : {},
    ...env.flags.has("leagues") ? { leagues: await leagueList(db, me.id) } : {}
  };
}
function step(bet, me, action, data, auto = false) {
  const receiver = (bet.turn ?? bet.receiver) === me;
  const p = bet.proposal;
  if (bet.state === "sent") {
    if (action === "accept" && receiver) return { state: "accepted" };
    if (action === "decline" && receiver) return { state: "declined" };
    if (action === "cancel" && !receiver) return { state: "cancelled" };
  }
  if (bet.state === "accepted" || bet.state === "settled") {
    if (action === "propose" && (data?.kind === "result" || data?.kind === "void" && (bet.state === "accepted" || auto))) return { proposal: { ...data, by: me, at: Date.now() } };
    if (p && action === "withdraw" && p.by === me) return { proposal: null };
    if (p && action === "reject" && p.by !== me) return { proposal: null };
    if (p && action === "confirm" && p.by !== me) return { state: p.kind === "void" ? "void" : "settled", result: p, proposal: null };
  }
  return no(409, "That can't be done to this challenge right now.");
}
var open = {
  async signup(db, body, req) {
    const name2 = text(body.name, 20, "A username").trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name2)) no(400, "Use 3 to 20 letters, numbers or underscores.");
    if (/^(admin|administrator|support|buddybets|buddy_bets|moderator|you|friend|demo_friend)$/i.test(name2)) no(409, "That username is taken.");
    const from = body.invite ? await byInvite(db, body.invite) : null;
    if (await db.prepare("SELECT 1 AS x FROM users WHERE key = ?1").bind(name2.toLowerCase()).first()) no(409, "That username is taken.");
    await count(db, `signup|${await visitor(db, req)}`, LIMITS.signupsPerIp, "Too many usernames were made from here today. Try tomorrow.");
    await count(db, "signups", LIMITS.signupsPerDay, "Sign-ups are full for today. Try tomorrow.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM users").first()).n >= LIMITS.users) no(503, "Buddy Bets is full right now.");
    await db.prepare("DELETE FROM limits WHERE day < ?1").bind(Math.floor(Date.now() / DAY) - 1).run();
    const id3 = random(16);
    const recovery = random(20);
    const made = await db.prepare("INSERT OR IGNORE INTO users (id, name, key, recovery, invite, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(id3, name2, name2.toLowerCase(), await sha(recovery), random(12), Date.now()).run();
    if (!made.meta.changes) no(409, "That username is taken.");
    if (from) await connect(db, id3, from.id, "linked");
    return { id: id3, name: name2, token: await session(db, id3), recovery: recovery.match(/.{5}/g).join("-") };
  },
  async recover(db, body, req) {
    await count(db, `try|${await visitor(db, req)}`, LIMITS.triesPerIp, "Too many tries today. Try again tomorrow.");
    const u = await db.prepare("SELECT id, name, recovery FROM users WHERE key = ?1").bind(text(body.name, 20, "A username").trim().toLowerCase()).first();
    const given = await sha(plain(body.recovery));
    if (!u || u.recovery !== given) no(403, "That username and recovery code don't match.");
    return { id: u.id, name: u.name, token: await session(db, u.id) };
  },
  async peek(db, body) {
    return { name: (await byInvite(db, body.code)).name };
  },
  health: (db, _body, _req, env) => health(db, env),
  ...openLeagueCalls
};
var STEPS = ["team-added", "suggestion-seen", "result-seen"];
var signedIn = {
  sync: (db, me, body, env) => everything(db, me, body, env),
  async passed(db, me, body) {
    if (!STEPS.includes(body.step)) no(400, "That step isn't counted.");
    await count(db, `passed|${me.id}`, 10, "That's enough for today.");
    await tally(db, `step-${body.step}`).run();
    return {};
  },
  counter: (db, me, body) => counter(db, me, body),
  ...shareCalls,
  ...inboxCalls,
  ...pushCalls,
  ...leagueCalls,
  async sleeper(db, me, body, env) {
    await count(db, `sleeper|${me.id}`, 400, "That's enough Sleeper lookups for today.");
    return sleeper(body, env);
  },
  async link(db, me, body) {
    const o = await byInvite(db, body.code);
    await connect(db, me.id, o.id, "linked");
    return { name: o.name };
  },
  async ask(db, me, body) {
    await count(db, `ask|${me.id}`, LIMITS.asksPerDay, "That's enough requests for today.");
    const o = await db.prepare("SELECT id, name FROM users WHERE key = ?1").bind(text(body.name, 20, "A username").trim().toLowerCase()).first() ?? no(404, "Nobody has that username.");
    return { name: o.name, state: await connect(db, me.id, o.id, "asked") };
  },
  async answer(db, me, body) {
    const [a, b] = pair(me.id, text(body.id, 40, "The buddy"));
    const sql = body.yes === true ? "UPDATE links SET state = 'linked' WHERE a = ?1 AND b = ?2 AND state = 'asked' AND asker <> ?3" : "DELETE FROM links WHERE a = ?1 AND b = ?2 AND state = 'asked' AND ?3 <> ''";
    const r = await db.prepare(sql).bind(a, b, me.id).run();
    return r.meta.changes ? {} : no(409, "That request is gone.");
  },
  async unlink(db, me, body) {
    const other = text(body.id, 40, "The buddy");
    const [a, b] = pair(me.id, other);
    await db.batch([
      db.prepare("DELETE FROM links WHERE a = ?1 AND b = ?2").bind(a, b),
      db.prepare("UPDATE bets SET state = 'cancelled', rev = rev + 1, updated = ?3 WHERE state = 'sent' AND ((sender = ?1 AND receiver = ?2) OR (sender = ?2 AND receiver = ?1)) AND id NOT IN (SELECT bet FROM pairings WHERE bet IS NOT NULL)").bind(a, b, Date.now()),
      ...cutShares(db, a, b)
    ]);
    return {};
  },
  async send(db, me, body, env) {
    const to = text(body.to, 40, "The buddy");
    const mid = body.mid === void 0 ? null : text(body.mid, 60, "The send id");
    const earlier = mid && await db.prepare("SELECT bet FROM mids WHERE user = ?1 AND mid = ?2").bind(me.id, mid).first();
    if (earlier) return { id: earlier.bet, repeat: true };
    const t = Date.now();
    const match = body.pairing && env.flags.has("leagues") ? await pairingFor(db, me, body, t) : null;
    const [a, b] = pair(me.id, to);
    if (!match && (await db.prepare("SELECT state FROM links WHERE a = ?1 AND b = ?2").bind(a, b).first())?.state !== "linked") no(403, "You need to be buddies first.");
    if (body.side !== "A" && body.side !== "B") no(400, "Choose your side.");
    const terms = packed(body.terms, 24e3, "The challenge");
    const c = termsOf({ id: "new", terms, created: t, updated: t }) ?? no(400, "That challenge isn't complete, so it can't be sent.");
    if (c.demo && match) no(400, "Sample players can't be used in a league.");
    const mapped = body.auto?.v === 1 && typeof body.auto.players === "object" ? body.auto.players : null;
    const g = await gate(db, c, mapped, t);
    if (g.why) no(409, g.why);
    await count(db, `send|${me.id}`, LIMITS.sendsPerDay, "That's enough challenges for today.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM bets WHERE sender = ?1 AND state IN ('sent', 'accepted')").bind(me.id).first()).n >= LIMITS.open) no(409, "Settle some challenges before you send more.");
    const plan = await planAuto(db, env, c, body.auto, t);
    const id3 = random(16);
    const log = JSON.stringify([{ at: t, by: me.name, type: "sent" }]);
    const made = `EXISTS (SELECT 1 FROM bets WHERE id = ?1)`;
    const free = match ? " WHERE EXISTS (SELECT 1 FROM pairings WHERE id = ?8 AND state = 'open' AND (bet IS NULL OR bet IN (SELECT id FROM bets WHERE state IN ('declined', 'cancelled'))))" : "";
    try {
      const r = await db.batch([
        db.prepare(`INSERT INTO bets (id, sender, receiver, side, state, terms, proposal, result, log, rev, created, updated) SELECT ?1, ?2, ?3, ?4, 'sent', ?5, NULL, NULL, ?6, 1, ?7, ?7${free}`).bind(id3, me.id, to, body.side, terms, log, t, ...match ? [match.id] : []),
        ...match ? [db.prepare(`UPDATE pairings SET bet = ?1 WHERE id = ?2 AND ${made}`).bind(id3, match.id)] : [],
        ...mid ? [db.prepare(`INSERT INTO mids (user, mid, bet, at) SELECT ?2, ?3, ?1, ?4 WHERE ${made}`).bind(id3, me.id, mid, t)] : [],
        ...plan.auto ? autoRows(db, id3, plan, t, made) : [],
        // Kept for offers settled by hand too, and checked again on every counter and accept.
        ...g.ids.length ? [db.prepare(`INSERT OR IGNORE INTO auto_games (game, bet) SELECT value, ?1 FROM json_each(?2) WHERE ${made}`).bind(id3, JSON.stringify(g.ids))] : [],
        ...env.flags.size ? [event(db, id3, 1, log, to, "sent", `${me.name} sent you a challenge.`)] : []
      ]);
      if (!r[0].meta.changes) no(409, "There's already a challenge for this league matchup.");
    } catch (e) {
      const twin = mid && !(e instanceof Fail) && await db.prepare("SELECT bet FROM mids WHERE user = ?1 AND mid = ?2").bind(me.id, mid).first();
      if (twin) return { id: twin.bet, repeat: true };
      throw e;
    }
    if (env.flags.has("funnel") && (await db.prepare("SELECT COUNT(*) AS n FROM bets WHERE sender = ?1").bind(me.id).first()).n === 1) {
      const m = (t - me.created) / 6e4;
      await tally(db, `first-challenge-${m < 2 ? "2m" : m < 10 ? "10m" : m < 60 ? "1h" : m < 1440 ? "1d" : "later"}`).run();
    }
    return { id: id3, auto: !!plan.auto, why: plan.why ?? "" };
  },
  async act(db, me, body, env) {
    const bet = await db.prepare("SELECT * FROM bets WHERE id = ?1").bind(text(body.id, 40, "The challenge")).first();
    if (!bet || bet.sender !== me.id && bet.receiver !== me.id) no(404, "That challenge isn't here.");
    if (bet.rev !== body.rev) no(409, "Your buddy just changed this. Take another look.");
    let data = body.data === void 0 ? void 0 : JSON.parse(packed(body.data, 6e3, "The result"));
    const t = Date.now();
    const auto = await db.prepare("SELECT lock FROM autos WHERE bet = ?1").bind(bet.id).first();
    if (body.action === "accept") {
      const c = termsOf(bet) ?? no(409, "This offer can't be read, so it can't be accepted. Ask for a new one.");
      const g = await gateOffer(db, c, bet.id, t);
      if (g.why) no(409, g.why);
      const round = await db.prepare("SELECT r.lock FROM pairings p JOIN rounds r ON r.league = p.league AND r.season = p.season AND r.week = p.week WHERE p.bet = ?1").bind(bet.id).first();
      if (round && t >= round.lock) no(409, "This week's league matchups have locked.");
    }
    if (body.action === "propose") data = offerOf(termsOf(bet), data) ?? no(400, "Those final stats aren't complete. Enter every number for every player.");
    if (body.action === "confirm") {
      const p = parse(bet.proposal);
      if (p && !offerOf(termsOf(bet), p)) no(409, "Those final stats aren't complete, so they can't be confirmed. Turn them down and enter them again.");
    }
    const turn = bet.state === "sent" ? await turnOf(db, bet.id) : bet.receiver;
    const was = { ...bet, turn, proposal: bet.proposal && JSON.parse(bet.proposal), result: bet.result && JSON.parse(bet.result) };
    const now = { ...was, ...step(was, me.id, body.action, data, !!auto) };
    const note = body.action === "propose" ? `propose-${data.kind}` : body.action === "confirm" ? `confirm-${was.proposal.kind}` : body.action;
    const log = JSON.stringify([...JSON.parse(bet.log), { at: t, by: me.name, type: note }].slice(-60));
    const rev = bet.rev + 1;
    const other = bet.sender === me.id ? bet.receiver : bet.sender;
    const confirmed = body.action === "confirm" && was.proposal;
    const again = confirmed && was.state === "settled";
    const said = again ? ["corrected", "You both agreed to change a result."] : ["completed", confirmed?.kind === "void" ? "A challenge was voided. You both agreed." : "Your result is ready. You both confirmed it."];
    const r = await db.batch([
      db.prepare("UPDATE bets SET state = ?1, proposal = ?2, result = ?3, log = ?4, rev = rev + 1, updated = ?5 WHERE id = ?6 AND rev = ?7").bind(now.state, now.proposal && JSON.stringify(now.proposal), now.result && JSON.stringify(now.result), log, t, bet.id, bet.rev),
      ...confirmed ? [ledgerRow(db, byHand(bet, t, was.proposal), rev, log)] : [],
      ...confirmed && auto ? [db.prepare("UPDATE autos SET due = 1, seq = seq + 1 WHERE bet = ?1 AND EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?2 AND log = ?3)").bind(bet.id, rev, log)] : [],
      ...env.flags.size && body.action === "accept" ? [event(db, bet.id, rev, log, other, "accepted", `${me.name} accepted your challenge.`)] : [],
      ...env.flags.size && confirmed ? [me.id, other].map((u) => event(db, bet.id, rev, log, u, said[0], said[1])) : []
    ]);
    if (!r[0].meta.changes) no(409, "Your buddy just changed this. Take another look.");
    if (env.flags.has("funnel") && body.action === "accept") await tally(db, "accepted").run();
    return {};
  },
  /** Every recorded result for one challenge, oldest first. */
  async ledger(db, me, body) {
    const id3 = text(body.id, 40, "The challenge");
    if (!await db.prepare("SELECT 1 AS x FROM bets WHERE id = ?1 AND (sender = ?2 OR receiver = ?2)").bind(id3, me.id).first()) no(404, "That challenge isn't here.");
    return { entries: (await db.prepare("SELECT n, kind, outcome, a, b, source, reason, scoring, at FROM ledger WHERE bet = ?1 ORDER BY n").bind(id3).all()).results };
  },
  async invite(db, me) {
    const invite = random(12);
    await db.prepare("UPDATE users SET invite = ?1 WHERE id = ?2").bind(invite, me.id).run();
    return { invite };
  },
  async recovery(db, me) {
    const code = random(20);
    await db.prepare("UPDATE users SET recovery = ?1 WHERE id = ?2").bind(await sha(code), me.id).run();
    return { recovery: code.match(/.{5}/g).join("-") };
  },
  async signout(db, me) {
    await db.batch([db.prepare("DELETE FROM subs WHERE session = ?1").bind(me.session), db.prepare("DELETE FROM sessions WHERE hash = ?1").bind(me.session)]);
    return {};
  },
  async remove(db, me) {
    const mine = "(SELECT id FROM bets WHERE sender = ?1 OR receiver = ?1)";
    await db.batch([
      ...await forgetMember(db, me.id),
      ...["autos", "auto_games", "ledger", "versions"].map((x) => db.prepare(`DELETE FROM ${x} WHERE bet IN ${mine}`).bind(me.id)),
      db.prepare("DELETE FROM deliveries WHERE inbox IN (SELECT id FROM inbox WHERE user = ?1)").bind(me.id),
      db.prepare(`DELETE FROM inbox WHERE user = ?1 OR bet IN ${mine}`).bind(me.id),
      db.prepare("DELETE FROM shares WHERE owner = ?1 OR buddy = ?1").bind(me.id),
      db.prepare("DELETE FROM teams WHERE owner = ?1 OR NOT EXISTS (SELECT 1 FROM shares s WHERE s.owner = teams.owner AND s.roster = teams.id)").bind(me.id),
      db.prepare("DELETE FROM wants WHERE asker = ?1 OR owner = ?1").bind(me.id),
      ...["mids", "subs", "prefs"].map((x) => db.prepare(`DELETE FROM ${x} WHERE user = ?1`).bind(me.id)),
      db.prepare("DELETE FROM bets WHERE sender = ?1 OR receiver = ?1").bind(me.id),
      db.prepare("DELETE FROM links WHERE a = ?1 OR b = ?1").bind(me.id),
      db.prepare("DELETE FROM sessions WHERE user = ?1").bind(me.id),
      db.prepare("DELETE FROM users WHERE id = ?1").bind(me.id)
    ]);
    return {};
  }
};
async function tick(db, env, now = Date.now(), timer = true) {
  const from = Date.now();
  const read = timer ? await pull(db, env, now).catch(() => 0) : 0;
  const later = now + (Date.now() - from);
  const g = await work(db, env, later, read ? 2 : 4);
  if (!read) await deliver(db, env, later);
  return g;
}
async function forecasts(db, body) {
  const after = Number.isFinite(body.after) ? body.after : 0;
  const rows = (await db.prepare("SELECT b.rowid AS n, b.terms, x.state AS auto, (SELECT outcome FROM ledger g WHERE g.bet = b.id ORDER BY g.n DESC LIMIT 1) AS outcome FROM bets b LEFT JOIN autos x ON x.bet = b.id WHERE b.rowid > ?1 AND b.state = 'settled' AND (x.state IS NULL OR x.state = 'final') ORDER BY b.rowid LIMIT 200").bind(after).all()).results;
  return { next: rows.length === 200 ? rows[199].n : null, rows: rows.flatMap((r) => {
    const t = parse(r.terms);
    const s = t?.snapshot;
    return s && r.outcome ? [{ season: t.season, week: t.week, stat: t.statId, sizes: [t.sideA.length, t.sideB.length], line: t.line, pA: s.pA, pB: s.pB, pPush: s.pPush, model: s.model, provenance: s.provenance, at: s.takenAt, outcome: r.outcome }] : [];
  }) };
}
async function operator(db, env, name2, raw, req) {
  const given = req.headers.get("x-bb-signature") ?? "";
  if (!env.ingestSecret || given.length !== 64 || await sha(given) !== await sha(await sign2(env.ingestSecret, `${name2}
${raw}`))) no(404, "Not found.");
  const body = parse(raw) ?? no(400, "That request wasn't readable.");
  if (!Number.isFinite(body.sent) || Math.abs(Date.now() - body.sent) > 6e5) no(403, "That request is too old.");
  if (name2 === "counts") return { days: (await db.prepare("SELECT k, day, n FROM counters ORDER BY day DESC, k LIMIT 500").all()).results, waiting: (await db.prepare("SELECT state, COUNT(*) AS n FROM autos GROUP BY state").all()).results, fed: parse((await db.prepare("SELECT v FROM meta WHERE k = 'fed'").first())?.v) };
  if (name2 === "forecasts") return forecasts(db, body);
  if (!env.flags.has("scoring")) no(409, "Automatic results are switched off.");
  const r = name2 === "ingest" ? await ingest(db, body, Date.now()) : {};
  return { ...r, ...await tick(db, env) };
}
async function api(req, db, name2, env = OFF2) {
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
  try {
    if (req.method !== "POST" || !(req.headers.get("content-type") ?? "").startsWith("application/json")) no(405, "Not allowed.");
    const raw = await req.text();
    if (["ingest", "grade", "counts", "forecasts"].includes(name2)) {
      if (raw.length > 9e5) no(413, "That's too large.");
      return reply(200, await operator(db, env, name2, raw, req));
    }
    if (raw.length > 32e3) no(413, "That's too large.");
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      no(400, "That request wasn't readable.");
    }
    if (typeof body !== "object" || body === null) no(400, "That request wasn't readable.");
    const need = needs(name2);
    if (need && !env.flags.has(need)) no(404, "Not found.");
    if (Object.hasOwn(open, name2)) return reply(200, await open[name2](db, body, req, env));
    if (!Object.hasOwn(signedIn, name2)) no(404, "Not found.");
    const token = /^Bearer ([a-z0-9]{40})$/.exec(req.headers.get("authorization") ?? "")?.[1];
    const hash = token ? await sha(token) : "";
    const me = token && await db.prepare("SELECT u.id, u.name, u.invite, u.created FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ?1").bind(hash).first();
    if (!me) no(401, "You're signed out. Use your recovery code to get back in.");
    return reply(200, await signedIn[name2](db, { ...me, session: hash }, body, env));
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { error: e.message });
    const spent = /daily row (read|write) limit/i.test(String(e?.message));
    return reply(503, { error: spent ? "Buddy Bets has hit its free limit for today. Linking works again after midnight UTC." : "Something went wrong. Try again in a minute." });
  }
}

// hosting/worker.js
var T = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", svg: "image/svg+xml", png: "image/png", woff: "font/woff", webmanifest: "application/manifest+json", json: "application/json", csv: "text/csv; charset=utf-8", txt: "text/plain; charset=utf-8", gz: "application/gzip" };
var SAFE = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "strict-transport-security": "max-age=31536000" };
var CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
var NFL = "https://github.com/nflverse/nflverse-data/releases/download/";
function stats(f) {
  if (f === "games.csv.gz") return NFL + "schedules/games.csv.gz";
  const m = /^(stats|rosters|injuries)-(20\d\d)\.csv\.gz$/.exec(f);
  return m ? NFL + { stats: "stats_player/stats_player_week_" + m[2], rosters: "rosters/roster_" + m[2], injuries: "injuries/injuries_" + m[2] }[m[1]] + ".csv.gz" : null;
}
var plain2 = (status, text2, more) => new Response(text2, { status, headers: { ...SAFE, "content-type": "text/plain", ...more } });
var site;
var held2;
function setup(env) {
  if (held2) return held2;
  const flags = new Set(String(env.FLAGS ?? "").split(",").map((x) => x.trim()).filter((x) => FEATURES.includes(x)));
  let vapid2 = null;
  try {
    vapid2 = env.VAPID ? JSON.parse(env.VAPID) : null;
  } catch {
    vapid2 = null;
  }
  if (!vapid2) flags.delete("push");
  if (!env.INGEST_SECRET && !env.STATS_URL) flags.delete("scoring");
  held2 = { flags, vapid: vapid2, contact: env.CONTACT || "https://buddy-bets.jkrouss37-ai-tools.workers.dev/", ingestSecret: env.INGEST_SECRET, statsUrl: env.STATS_URL, correctionDays: Number(env.CORRECTION_DAYS) || 7, fetch: (...a) => fetch(...a) };
  return held2;
}
var worker_default = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.href, 301);
    }
    if (url.pathname.startsWith("/api/")) {
      const e = setup(env);
      const name2 = url.pathname.slice(5);
      const r = await api(req, env.DB, name2, e);
      if (e.flags.size && (name2 === "send" || name2 === "act")) ctx.waitUntil(tick(env.DB, e, Date.now(), false).catch(() => {
      }));
      return r;
    }
    if (req.method !== "GET" && req.method !== "HEAD") return plain2(405, "Method not allowed");
    site ??= JSON.parse(env.SITE);
    const f = url.pathname.slice(1) || "index.html";
    if (f === "buddy-bets.html") return Response.redirect(url.origin + "/", 302);
    const isData = f.startsWith("data/");
    const from = isData ? [stats(f.slice(5))].filter(Boolean) : site.files.includes(f) ? ["https://cdn.jsdelivr.net/gh/jkrouss37/claude@" + site.ref + "/" + f, "https://raw.githubusercontent.com/jkrouss37/claude/" + site.ref + "/" + f] : [];
    if (!from.length) return plain2(404, "Not found");
    const key = new Request(url.origin + "/" + f + "?v=" + (isData ? "data" : site.ref));
    let hit = await caches.default.match(key);
    if (!hit) {
      let up;
      for (const s of from) {
        try {
          up = await fetch(s, { headers: { "user-agent": "buddy-bets" } });
          if (up.ok || isData && up.status === 404) break;
        } catch {
          up = void 0;
        }
      }
      if (isData && up && up.status === 404) return plain2(404, "No stats for that season");
      if (!up || !up.ok) return plain2(503, "Buddy Bets is briefly unavailable. Try again in a minute.", { "retry-after": "60" });
      hit = new Response(up.body, { headers: { "cache-control": "public, max-age=" + (isData ? 3600 : 31536e3) } });
      ctx.waitUntil(caches.default.put(key, hit.clone()));
    }
    const h = new Headers(SAFE);
    h.set("content-type", T[f.split(".").pop()] || "application/octet-stream");
    h.set("cache-control", isData ? "public, max-age=1800" : /-[A-Z0-9]{8}\./.test(f) ? "public, max-age=31536000, immutable" : /^ocr\/(tess|eng)/.test(f) ? "public, max-age=2592000" : "no-cache");
    h.set("content-security-policy", CSP);
    return new Response(req.method === "HEAD" ? null : hit.body, { headers: h });
  },
  /** Runs with every phone closed. Set to every five minutes in the Worker's cron triggers. */
  async scheduled(_event, env, ctx) {
    const e = setup(env);
    if (e.flags.size) ctx.waitUntil(tick(env.DB, e));
  }
};
export {
  worker_default as default
};
