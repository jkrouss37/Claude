import { add, cmp, dec, type Dec, decStr, isInt, parseDec, sign, signed, sub, ZERO } from "../engine/decimal.ts";
import { formatOdds, formatProb, type OddsFormat } from "../engine/odds.ts";
import type { LineQuote, Model } from "../engine/price.ts";
import { exactScore, type ScoringRule } from "./scoring.ts";
import { type Component, COMPONENTS, getStat, relevantComponents } from "./stats.ts";
import { type AuditEvent, type Challenge, challenge, type ChallengePlayer, type ChallengeStatus, type FinalLine, type PriceSnapshot, type Result } from "./types.ts";

export const newId = (prefix: string): string => `${prefix}_${globalThis.crypto.randomUUID().slice(0, 13)}`;
const now = () => new Date().toISOString();

export const PROVENANCE_LABEL = { market: "Market-anchored", projection: "Projection only", reference: "Reference only" } as const;

export function snapshot(m: Model, q: LineQuote): PriceSnapshot {
  const b = m.baseline;
  return {
    line: q.H, pA: q.pA, pB: q.pB, pPush: q.pPush, provenance: m.provenance, fairLine: m.fairLine,
    source: b && m.provenance !== "projection" ? `${b.kind === "hypothetical" ? "Hypothetical quote" : "Quote"} ${signed(dec(b.H0))} at ${b.priceA}/${b.priceB} from ${b.source}`.slice(0, 300) : "Projections and spreads only",
    method: m.method.slice(0, 300), model: m.version, dataOrigin: m.dataOrigin, dataTime: m.dataTime, takenAt: now(),
    assumptions: m.assumptions.concat(m.warnings).slice(0, 40), confidence: m.confidence,
  };
}

export interface NewChallenge {
  season: number; week: number; statId: string; scoring: ScoringRule | null; sideA: ChallengePlayer[]; sideB: ChallengePlayer[];
  nameA: string; nameB: string; line: string; points: number; snapshot: PriceSnapshot | null; demo: boolean;
}
/** "Sam wins", but "You win". */
export const wins = (name: string): string => `${name} ${name.trim().toLowerCase() === "you" ? "win" : "wins"}`;
export const sideText = (p: { name: string }[]): string => p.map((x) => x.name).join(" + ");

export function createChallenge(n: NewChallenge, previous?: Challenge): Challenge {
  const t = now();
  const line = parseDec(n.line);
  if (!line.ok) throw new Error(line.error);
  return challenge({
    ...n, line: decStr(line.value), id: newId("c"), revisionOf: previous?.id ?? null, revision: (previous?.revision ?? 0) + 1,
    title: `${sideText(n.sideA)} vs ${sideText(n.sideB)}`.slice(0, 120), status: "draft", result: null, voidReason: null, createdAt: t, updatedAt: t,
    audit: [{ at: t, type: "created", note: previous ? `Revision ${previous.revision + 1} of an earlier challenge.` : "Saved as a draft." }],
  });
}

const NEXT: Record<ChallengeStatus, ChallengeStatus[]> = {
  draft: ["open", "void"], open: ["accepted", "draft", "void"], accepted: ["settled", "push", "void"], settled: [], push: [], void: [],
};
export const canMove = (from: ChallengeStatus, to: ChallengeStatus): boolean => NEXT[from].includes(to);
export const canEdit = (c: Challenge): boolean => c.status === "draft";
export const isLocked = (c: Challenge): boolean => c.status !== "draft" && c.status !== "open";

const log = (c: Challenge, type: string, note: string): AuditEvent[] => [...c.audit, { at: now(), type, note: note.slice(0, 500) }];

function move(c: Challenge, to: ChallengeStatus, type: string, note: string, more: Partial<Challenge> = {}): Challenge {
  if (!canMove(c.status, to)) throw new Error(`A ${c.status} challenge can't become ${to}.`);
  return { ...c, ...more, status: to, updatedAt: now(), audit: log(c, type, note) };
}
export const open = (c: Challenge): Challenge => move(c, "open", "opened", `Opened at ${signed(dec(c.line))} for ${c.nameA}.`);
export const accept = (c: Challenge): Challenge => move(c, "accepted", "accepted", `${c.nameB} accepted. Recorded on this device.`);
export const decline = (c: Challenge): Challenge => move(c, "draft", "declined", `${c.nameB} declined. Back to draft.`);
export function voidChallenge(c: Challenge, reason: string): Challenge {
  const r = reason.trim();
  if (!r) throw new Error("Give a reason for voiding.");
  return move(c, "void", "voided", r, { voidReason: r.slice(0, 200) });
}

/** Update a draft in place. Anything past draft needs a new revision. */
export function editDraft(c: Challenge, n: NewChallenge): Challenge {
  if (!canEdit(c)) throw new Error("Only drafts can be edited. Make a new revision instead.");
  const fresh = createChallenge(n);
  return { ...fresh, id: c.id, revision: c.revision, revisionOf: c.revisionOf, createdAt: c.createdAt, audit: log(c, "edited", `Line ${signed(dec(fresh.line))}, ${getStat(n.statId).label}.`) };
}

/** Which box-score numbers a player needs to settle this challenge. */
export function neededFor(c: Challenge, p: ChallengePlayer): Component[] {
  const s = getStat(c.statId);
  if (s.aggregate !== "fantasy") return s.components.filter((x) => s.components.length === 1 || relevantComponents(p.position).includes(x));
  const used = (x: Component) => !!c.scoring!.weights[x] || c.scoring!.bonuses.some((b) => b.component === x);
  return relevantComponents(p.position).filter((x) => s.components.includes(x) && used(x));
}

export type Tally = { ok: true; totals: Record<string, Dec>; A: Dec; B: Dec; outcome: "A" | "B" | "push"; margin: Dec } | { ok: false; errors: Record<string, string> };

/** Exact settlement. Blank entries are errors, never zeros. */
export function tally(c: Challenge, lines: Record<string, FinalLine>): Tally {
  const s = getStat(c.statId);
  const errors: Record<string, string> = {};
  const totals: Record<string, Dec> = {};
  for (const p of [...c.sideA, ...c.sideB]) {
    const l = lines[p.id];
    if (s.aggregate === "fantasy" && l?.total) {
      const r = parseDec(l.total);
      if (r.ok) totals[p.id] = r.value; else errors[`${p.id}.total`] = r.error;
      continue;
    }
    const vals: Partial<Record<Component, Dec>> = {};
    for (const comp of neededFor(c, p)) {
      const def = COMPONENTS[comp];
      const text = l?.comps[comp] ?? "";
      const r = parseDec(text);
      const k = `${p.id}.${comp}`;
      if (!text.trim()) errors[k] = "Enter a number. Use 0 if there were none.";
      else if (!r.ok) errors[k] = r.error;
      else if (def.kind === "half" ? !isInt(add(r.value, r.value)) : !isInt(r.value)) errors[k] = def.kind === "half" ? "Use whole or half numbers." : "Use a whole number.";
      else if (def.kind !== "yards" && sign(r.value) < 0) errors[k] = "This can't be negative.";
      else vals[comp] = r.value;
    }
    if (s.aggregate === "fantasy") totals[p.id] = exactScore(c.scoring!, vals);
    else {
      const sum = Object.values(vals).reduce<Dec>((a, b) => add(a, b), ZERO);
      totals[p.id] = s.aggregate === "scorers" ? (sign(sum) > 0 ? dec(1) : ZERO) : sum;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const side = (ps: ChallengePlayer[]) => ps.map((p) => totals[p.id]).reduce((a, b) => (s.aggregate === "max" ? (cmp(a, b) >= 0 ? a : b) : add(a, b)));
  const A = side(c.sideA);
  const B = side(c.sideB);
  const margin = add(sub(A, B), dec(c.line));
  const g = sign(margin);
  return { ok: true, totals, A, B, margin, outcome: g > 0 ? "A" : g < 0 ? "B" : "push" };
}

function toResult(c: Challenge, lines: Record<string, FinalLine>, source: string): Result {
  const t = tally(c, lines);
  if (!t.ok) throw new Error("Some final stats are missing or invalid.");
  if (!source.trim()) throw new Error("Say where the final stats came from.");
  return { lines, totalA: decStr(t.A), totalB: decStr(t.B), outcome: t.outcome, source: source.trim().slice(0, 120), enteredAt: now() };
}
const describe = (c: Challenge, r: Result): string => `${r.totalA} to ${r.totalB}. ${r.outcome === "push" ? "Push" : wins(r.outcome === "A" ? c.nameA : c.nameB)}. Source: ${r.source}.`;

export function settle(c: Challenge, lines: Record<string, FinalLine>, source: string): Challenge {
  const r = toResult(c, lines, source);
  return move(c, r.outcome === "push" ? "push" : "settled", "settled", describe(c, r), { result: r });
}

/** Corrections append to the history; the earlier result stays readable there. */
export function correct(c: Challenge, lines: Record<string, FinalLine>, source: string, reason: string): Challenge {
  if (!c.result || (c.status !== "settled" && c.status !== "push")) throw new Error("Only a settled challenge can be corrected.");
  if (!reason.trim()) throw new Error("Give a reason for the correction.");
  const r = toResult(c, lines, source);
  return { ...c, status: r.outcome === "push" ? "push" : "settled", result: r, updatedAt: now(), audit: log(c, "corrected", `Was ${c.result.totalA} to ${c.result.totalB}. Now ${describe(c, r)} Reason: ${reason.trim()}`) };
}

const cond = (s: PriceSnapshot, side: "A" | "B"): number | null => (s.pA + s.pB > 0 ? (side === "A" ? s.pA : s.pB) / (s.pA + s.pB) : null);
export const snapQ = cond;

export function lineSentence(c: { nameA: string; line: string; sideA: { name: string }[]; statId: string }): string {
  const h = dec(c.line);
  const u = getStat(c.statId).unit;
  const who = sideText(c.sideA);
  const abs = decStr(sign(h) < 0 ? { n: -h.n, s: h.s } : h);
  return sign(h) === 0 ? "Straight up, no head start" : sign(h) > 0 ? `${who} get${c.sideA.length > 1 ? "" : "s"} +${abs} ${u}` : `${who} give${c.sideA.length > 1 ? "" : "s"} ${abs} ${u}`;
}

export function shareText(c: Challenge, odds: OddsFormat): string {
  const s = getStat(c.statId);
  const h = dec(c.line);
  const back = signed({ n: -h.n, s: h.s });
  const p = c.snapshot;
  const side = (n: string, ps: ChallengePlayer[], line: string, k: "A" | "B") =>
    `${n}: ${sideText(ps)} ${line}${p ? `  (${formatOdds(cond(p, k), odds)}, ${formatProb(k === "A" ? p.pA : p.pB)})` : ""}`;
  return [
    `BUDDY BETS${c.demo ? " (demo, fictional players)" : ""}`, `${s.label}, Week ${c.week}, ${c.season}`, "",
    side(c.nameA, c.sideA, signed(h), "A"), side(c.nameB, c.sideB, back, "B"),
    ...(p && p.pPush > 0 ? [`Push: ${formatProb(p.pPush)}`] : []), "",
    ...(c.result ? [`Final: ${c.result.totalA} to ${c.result.totalB}. ${c.result.outcome === "push" ? "Push." : `${wins(c.result.outcome === "A" ? c.nameA : c.nameB)}.`}`] : []),
    ...(c.points ? [`For ${c.points} bragging points. No money.`] : ["For bragging rights. No money."]),
    ...(p ? [`Estimated fair odds, ${PROVENANCE_LABEL[p.provenance].toLowerCase()}. Not sportsbook prices.`] : []),
  ].join("\n");
}

export const exportChallenge = (c: Challenge): string => JSON.stringify({ kind: "buddy-bets-challenge", version: 2, challenge: { ...c, remote: null } }, null, 2);
export function importChallenge(text: string): Challenge {
  if (text.length > 500_000) throw new Error("That's too large to be one challenge.");
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new Error("That isn't valid JSON. Paste the whole exported challenge."); }
  if (typeof j !== "object" || j === null || (j as { kind?: unknown }).kind !== "buddy-bets-challenge") throw new Error("That isn't a Buddy Bets challenge file.");
  const c = consistent(challenge((j as { challenge?: unknown }).challenge, "challenge"));
  // A file is a copy. Only the server can say a challenge is shared.
  return { ...c, remote: null, audit: log(c, "imported", "Imported from a file.") };
}
/** Reject challenges whose parts contradict each other. */
export function consistent(c: Challenge): Challenge {
  const ids = [...c.sideA, ...c.sideB].map((p) => p.id);
  if (!c.sideA.length || !c.sideB.length) throw new Error("Both sides need at least one player.");
  if (new Set(ids).size !== ids.length) throw new Error("A player appears twice in that challenge.");
  const s = getStat(c.statId);
  if ((s.aggregate === "fantasy") !== !!c.scoring) throw new Error("The scoring rules don't match the stat.");
  if (c.snapshot && Math.abs(c.snapshot.pA + c.snapshot.pB + c.snapshot.pPush - 1) > 1e-6) throw new Error("The saved chances don't add up to 100%.");
  const done = c.status === "settled" || c.status === "push";
  if (done !== !!c.result) throw new Error("The status and result don't match.");
  if (c.result) {
    const t = tally(c, c.result.lines);
    if (!t.ok || t.outcome !== c.result.outcome || (c.status === "push") !== (t.outcome === "push")) throw new Error("The result doesn't match the final stats in the file.");
  }
  if (c.status === "void" && !c.voidReason) throw new Error("A void challenge needs a reason.");
  return c;
}
