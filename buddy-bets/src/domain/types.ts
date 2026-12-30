import { parseDec } from "../engine/decimal.ts";
import type { MarketQuote } from "../engine/market.ts";
import { COMPONENT_IDS, type Component, isStat, POSITIONS } from "./stats.ts";
import { defaultCustom, scoringError, type ScoringRule } from "./scoring.ts";
import { arr, bool, type Infer, int, iso, nullable, num, obj, oneOf, type Parser, record, SchemaError, str, withDefault } from "./schema.ts";

export const SCHEMA_VERSION = 2;

const id = str(120, 1);
const statId: Parser<string> = (v, p = "") => {
  if (typeof v !== "string" || !isStat(v)) throw new SchemaError(p, "isn't a stat Buddy Bets knows");
  return v;
};
const decimalText: Parser<string> = (v, p = "") => {
  const t = str(40, 1)(v, p);
  const r = parseDec(t);
  if (!r.ok) throw new SchemaError(p, r.error);
  return t;
};

export const scoringRule: Parser<ScoringRule> = (v, p = "") => {
  const r = obj({
    name: str(40), weights: record(num(-100, 100), 40, COMPONENT_IDS),
    bonuses: arr(obj({ component: oneOf(COMPONENT_IDS), threshold: num(-1000, 5000), points: num(-100, 100) }), 12),
  })(v, p) as ScoringRule;
  const e = scoringError(r);
  if (e) throw new SchemaError(p, e);
  return r;
};

export const player = obj({ id, name: str(60, 1), position: oneOf(POSITIONS), team: str(5), demo: bool });
export type Player = Infer<typeof player>;

export const rosterSlot = obj({ playerId: id, slot: str(10, 1) });
export type RosterSlot = Infer<typeof rosterSlot>;
export const isBench = (slot: string): boolean => /^(BN|BE|BENCH|IR|TAXI)/i.test(slot);

/** Where an imported team came from, and its lineup as last seen there. */
export const teamLink = obj({
  provider: oneOf(["sleeper"]), leagueId: str(30, 1), rosterId: str(10, 1), ownerId: str(30, 1), season: int(2000, 2100), leagueName: str(60), syncedAt: iso, base: arr(rosterSlot, 60),
  changes: withDefault(arr(str(120), 20), () => []), problem: withDefault(str(200), () => ""), stopped: withDefault(bool, () => false),
  /** Players matched by hand: their id there, and their NFL id. */
  named: withDefault(record(str(20), 60), () => ({})),
});
export type TeamLink = Infer<typeof teamLink>;

export const roster = obj({
  id, name: str(60, 1), owner: str(40, 1), league: str(60), season: int(2000, 2100), week: int(1, 22),
  scoring: oneOf(["standard", "half", "ppr", "custom"]), slots: arr(rosterSlot, 60), importedAt: iso,
  source: oneOf(["demo", "manual", "csv", "paste", "screenshot", "import"]), demo: bool, link: withDefault(nullable(teamLink), () => null),
});
export type Roster = Infer<typeof roster>;

const estimate = obj({ mean: num(-1000, 2000), sd: withDefault(nullable(num(0, 1000)), () => null), sdAssumed: withDefault(bool, () => false) });
/** One player's outlook for one week. */
export const projection = obj({
  playerId: id, season: int(2000, 2100), week: int(1, 22), opp: str(5), status: oneOf(["active", "questionable", "inactive", "bye"]),
  comps: record(estimate, 40, COMPONENT_IDS) as Parser<Partial<Record<Component, Infer<typeof estimate>>>>,
  origin: oneOf(["demo", "manual", "csv", "history", "stats"]), updatedAt: iso,
});
export type Projection = Infer<typeof projection>;
export const projKey = (playerId: string, season: number, week: number): string => `${playerId}|${season}|${week}`;

const price = nullable(num(-1e6, 1e6));
export const marketQuote = obj({
  id, season: int(2000, 2100), week: int(1, 22), statId, sideA: arr(id, 5), sideB: arr(id, 5), lineA: decimalText, priceA: price, priceB: price,
  source: str(80), kind: oneOf(["manual", "hypothetical", "provider"]), scoringKey: str(4000), timestamp: iso,
}) satisfies Parser<MarketQuote>;

const snapPlayer = obj({ id, name: str(60, 1), position: oneOf(POSITIONS), team: str(5), projected: nullable(num()) });
export type ChallengePlayer = Infer<typeof snapPlayer>;

export const priceSnapshot = obj({
  line: decimalText, pA: num(0, 1), pB: num(0, 1), pPush: num(0, 1), provenance: oneOf(["market", "projection", "reference"]),
  fairLine: num(), source: str(300), method: str(300), model: str(40), dataOrigin: str(80), dataTime: nullable(iso), takenAt: iso,
  assumptions: arr(str(400), 40), confidence: oneOf(["medium", "low"]),
});
export type PriceSnapshot = Infer<typeof priceSnapshot>;

export const STATUSES = ["draft", "open", "accepted", "settled", "push", "void"] as const;
export type ChallengeStatus = (typeof STATUSES)[number];

export const auditEvent = obj({ at: iso, type: str(30, 1), note: str(500) });
export type AuditEvent = Infer<typeof auditEvent>;

export const finalLine = obj({
  comps: record(decimalText, 40, COMPONENT_IDS) as Parser<Partial<Record<Component, string>>>,
  /** Fantasy only: a total typed in place of the box score. */
  total: nullable(decimalText),
});
export type FinalLine = Infer<typeof finalLine>;
export const result = obj({
  lines: record(finalLine, 10), totalA: decimalText, totalB: decimalText, outcome: oneOf(["A", "B", "push"]), source: str(120, 1), enteredAt: iso,
});
export type Result = Infer<typeof result>;

export const remoteOffer = obj({ kind: oneOf(["result", "void"]), mine: bool, lines: record(finalLine, 10), source: str(120), reason: str(200) });
const trackGame = obj({ id: str(30), home: str(5), away: str(5), kickoff: iso, status: oneOf(["scheduled", "live", "final", "postponed", "suspended", "cancelled", "unlisted"]), period: str(12), clock: str(12), complete: bool });
const linesOf = record(finalLine, 10);
/** Automatic progress from the server. Missing on challenges that are settled by hand. */
export const trackView = obj({
  state: oneOf(["scheduled", "live", "awaiting", "ready", "review", "provisional", "final"]), reason: str(400), games: arr(trackGame, 10), a: decimalText, b: decimalText, margin: decimalText,
  missing: arr(str(60), 10), lines: linesOf, updated: nullable(iso), lock: num(0, 1e14), finalAt: nullable(num(0, 1e14)), suggest: withDefault(nullable(linesOf), () => null), kept: withDefault(bool, () => false),
});
export type TrackView = Infer<typeof trackView>;
/** Set on challenges shared with a buddy. The server's copy is the real one. */
export const remote = obj({
  id, rev: int(1, 1e9), buddyId: id, buddy: str(20, 1), mine: oneOf(["A", "B"]), sentByMe: bool, state: oneOf(["sent", "accepted", "declined", "cancelled", "settled", "void"]),
  /** Open offers: is it your turn to answer? Null means the receiver answers, as before counteroffers. */
  myTurn: withDefault(nullable(bool), () => null),
  /** Open offers: the first kickoff involved, when the server knows it. */
  closes: withDefault(nullable(num(0, 1e14)), () => null),
  /** Open offers: can it still be accepted, and why not? The server's word. Null from a server that doesn't say. */
  gate: withDefault(nullable(obj({ open: bool, why: str(300), note: str(300) })), () => null),
  counter: withDefault(nullable(obj({ line: decimalText, points: int(0, 1e6), pA: withDefault(nullable(num(0, 1)), () => null), pB: withDefault(nullable(num(0, 1)), () => null), pPush: withDefault(nullable(num(0, 1)), () => null), n: int(1, 99) })), () => null),
  league: withDefault(nullable(str(40)), () => null), proposal: nullable(remoteOffer), track: withDefault(nullable(trackView), () => null),
});
export type Remote = Infer<typeof remote>;

export const challenge = obj({
  id, revisionOf: nullable(id), revision: int(1, 999), demo: bool, title: str(120), status: oneOf(STATUSES), season: int(2000, 2100), week: int(1, 22), statId,
  scoring: nullable(scoringRule), sideA: arr(snapPlayer, 5), sideB: arr(snapPlayer, 5), nameA: str(40, 1), nameB: str(40, 1), line: decimalText, points: int(0, 1e6),
  snapshot: nullable(priceSnapshot), result: nullable(result), voidReason: nullable(str(200)), audit: arr(auditEvent, 500), createdAt: iso, updatedAt: iso, remote: withDefault(nullable(remote), () => null),
});
export type Challenge = Infer<typeof challenge>;

export const settings = obj({
  name: str(40, 1), odds: oneOf(["american", "decimal"]), overround: num(0, 25), customScoring: scoringRule,
  correlations: obj({ qbReceiver: num(-0.95, 0.95), teammate: num(-0.95, 0.95), opponent: num(-0.95, 0.95) }),
  draws: int(2000, 50000), quoteAgeHours: int(1, 720), projectionAgeDays: int(1, 60),
  /** Shown a little more often in quick challenge. Empty for none. */
  favorite: withDefault(str(20), () => ""),
});
export type Settings = Infer<typeof settings>;
export const defaultSettings = (): Settings => ({
  name: "You", odds: "american", overround: 0, customScoring: defaultCustom(),
  correlations: { qbReceiver: 0.4, teammate: -0.05, opponent: 0.1 }, draws: 20000, quoteAgeHours: 48, projectionAgeDays: 7, favorite: "",
});

export const builder = obj({ sideA: arr(id, 5), sideB: arr(id, 5), statId, line: str(60), assumedSd: str(20), points: int(0, 1e6), editing: nullable(id), revisionOf: nullable(id) });
export type BuilderState = Infer<typeof builder>;
export const emptyBuilder = (): BuilderState => ({ sideA: [], sideB: [], statId: "recYds", line: "0", assumedSd: "", points: 10, editing: null, revisionOf: null });

/** A saved setup holds choices only. Players, lines and prices are always worked out again. */
export const template = obj({ name: str(30, 1), stat: str(20), shape: oneOf(["", "players", "groups"]), points: int(0, 1e6) });
export type Template = Infer<typeof template>;

export const appState = obj({
  version: int(SCHEMA_VERSION, SCHEMA_VERSION), season: int(2000, 2100), week: int(1, 22), rosterA: nullable(id), rosterB: nullable(id), bench: bool,
  players: record(player, 3000), rosters: arr(roster, 60), projections: record(projection, 20000), quotes: arr(marketQuote, 1000),
  challenges: arr(challenge, 3000), settings, builder, templates: withDefault(arr(template, 12), () => []),
});
export type AppState = Infer<typeof appState>;
export const emptyState = (season = 2026, week = 17): AppState => ({
  version: SCHEMA_VERSION, season, week, rosterA: null, rosterB: null, bench: false, players: {}, rosters: [], projections: {}, quotes: [], challenges: [],
  settings: defaultSettings(), builder: emptyBuilder(), templates: [],
});
export type MarketQuoteInput = MarketQuote;
