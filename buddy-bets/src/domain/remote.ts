import { consistent, tally, wins } from "./challenge.ts";
import { type Challenge, challenge, type FinalLine, type Remote, remoteOffer, result, trackView } from "./types.ts";
import { decStr } from "../engine/decimal.ts";

/** A shared challenge as the server sends it. Nothing in `terms` is trusted yet. */
export interface Bet {
  id: string; sender: string; receiver: string; senderName: string; receiverName: string; side: "A" | "B"; state: Remote["state"]; rev: number; created: number; updated: number;
  terms: unknown; proposal: Offer | null; result: Offer | null; log: { at: number; by: string; type: string; note?: string }[]; track?: unknown; league?: string; turn?: string; counter?: unknown; closes?: number; gate?: unknown;
}
export interface Offer { kind: "result" | "void"; by: string; at: number; lines?: unknown; source?: unknown; reason?: unknown }

const SAID: Record<string, string> = {
  sent: "sent this", accept: "accepted", decline: "declined", cancel: "took it back", "propose-result": "entered final stats", "propose-void": "asked to void it",
  "confirm-result": "confirmed the result", "confirm-void": "agreed to void it", reject: "turned that down", withdraw: "took that back",
};
const at = (n: number): string => new Date(n).toISOString();

/** What gets sent: the terms only, frozen, with usernames on the sides. */
export function toTerms(c: Challenge, me: string, buddy: string, side: "A" | "B"): Record<string, unknown> {
  const { audit: _a, remote: _r, result: _x, id: _i, ...rest } = c;
  return { ...rest, status: "open", voidReason: null, revisionOf: null, nameA: side === "A" ? me : buddy, nameB: side === "A" ? buddy : me };
}

/**
 * Build a local challenge from the server's copy. Everything a buddy could have
 * tampered with goes through the same checks as an imported file, and the score
 * is worked out here from the stats. Returns null if it doesn't hold together.
 */
export function fromBet(b: Bet, me: string): Challenge | null {
  try {
    const sentByMe = b.sender === me;
    const theirs: "A" | "B" = b.side === "A" ? "B" : "A";
    const [nameA, nameB] = b.side === "A" ? [b.senderName, b.receiverName] : [b.receiverName, b.senderName];
    // A malformed offer is ignored on its own, so it can't make the challenge vanish.
    const offer = (() => { try { return b.proposal && remoteOffer({ kind: b.proposal.kind, mine: b.proposal.by === me, lines: b.proposal.lines ?? {}, source: b.proposal.source ?? "", reason: b.proposal.reason ?? "" }); } catch { return null; } })();
    const progress = (() => { try { return b.track ? trackView(b.track) : null; } catch { return null; } })();
    const base = challenge({
      ...(b.terms as object), id: `net-${b.id}`, nameA, nameB, status: "open", result: null, voidReason: null, revisionOf: null, createdAt: at(b.created), updatedAt: at(b.updated),
      audit: b.log.map((l) => ({ at: at(l.at), type: l.type, note: typeof l.note === "string" ? l.note : `${l.by} ${SAID[l.type] ?? l.type}.` })),
      remote: {
        id: b.id, rev: b.rev, buddyId: sentByMe ? b.receiver : b.sender, buddy: sentByMe ? b.receiverName : b.senderName, mine: sentByMe ? b.side : theirs, sentByMe, state: b.state,
        proposal: offer, track: progress, league: b.league ?? null, myTurn: b.turn ? b.turn === me : null, counter: b.counter ?? null, closes: b.closes ?? null, gate: b.gate ?? null,
      },
    });
    if (base.remote?.proposal?.kind === "result" && !tally(base, base.remote.proposal.lines).ok) base.remote.proposal = null;
    if (b.state === "sent") return consistent(base);
    if (b.state === "accepted") return consistent({ ...base, status: "accepted" });
    if (b.state === "declined" || b.state === "cancelled") return consistent({ ...base, status: "void", voidReason: b.state === "declined" ? `${b.log.findLast((l) => l.type === "decline")?.by ?? b.receiverName} declined` : "Taken back before it was accepted" });
    if (b.state === "void") return consistent({ ...base, status: "void", voidReason: (typeof b.result?.reason === "string" && b.result.reason.slice(0, 200).trim()) || "Both agreed to void it" });
    const lines = b.result!.lines as Record<string, FinalLine>;
    const t = tally(base, lines ?? {});
    // An old record without a usable score: the challenge still stands and still needs a result. Nothing is made up.
    if (!t.ok) return consistent({ ...base, status: "accepted", remote: { ...base.remote!, state: "accepted" } });
    const r = result({ lines, totalA: decStr(t.A), totalB: decStr(t.B), outcome: t.outcome, source: b.result!.source || "Entered by hand", enteredAt: at(b.result!.at) });
    return consistent({ ...base, result: r, status: t.outcome === "push" ? "push" : "settled" });
  } catch { return null; }
}

/** Replace what the server knows about; leave everything local alone. */
export function mergeBets(cs: Challenge[], incoming: Challenge[], full: boolean): Challenge[] {
  const by = new Map(incoming.map((c) => [c.id, c]));
  const kept = cs.filter((c) => !c.remote || !full || by.has(c.id)).map((c) => { const n = by.get(c.id); by.delete(c.id); return n ?? c; });
  return [...[...by.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), ...kept];
}

/** Once every page is in: drop shared challenges the server no longer has. `seen` holds server ids. */
export const dropMissing = (cs: Challenge[], seen: Set<string>): Challenge[] => { const out = cs.filter((c) => !c.remote || seen.has(c.id.replace(/^net-/, ""))); return out.length === cs.length ? cs : out; };

/** Is this one waiting on you? */
export const myTurn = (c: Challenge): boolean => c.remote?.state === "sent" && (c.remote.myTurn ?? !c.remote.sentByMe);
export const needsMe = (c: Challenge): boolean => !!c.remote && ((myTurn(c) && !closed(c)) || (!!c.remote.proposal && !c.remote.proposal.mine));
export const proposalText = (c: Challenge): string => {
  const p = c.remote?.proposal;
  if (!p) return "";
  if (p.kind === "void") return `Void it${p.reason ? `: ${p.reason}` : ""}`;
  const t = tally(c, p.lines);
  return t.ok ? `${decStr(t.A)} to ${decStr(t.B)}. ${t.outcome === "push" ? "A push" : wins(t.outcome === "A" ? c.nameA : c.nameB)}. Stats from ${p.source || "a buddy"}${p.reason ? `. ${p.reason}` : ""}` : "";
};

/** When an open offer stops being open. No time from a server that says it's open means there isn't one yet. */
export const closesAt = (c: Challenge): number | null => c.remote?.closes ?? (c.remote?.gate ? null : c.remote?.track?.lock ?? null);
export const closed = (c: Challenge): boolean => { const n = closesAt(c); return c.remote?.state === "sent" && (c.remote.gate?.open === false || (n !== null && n <= Date.now())); };
export const whyClosed = (c: Challenge): string => c.remote?.gate?.why || "The first game has started, so this offer can't be accepted anymore.";
