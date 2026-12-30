import { type ReactNode, useState } from "react";
import { createChallenge, editDraft, type NewChallenge, open, PROVENANCE_LABEL, snapQ, snapshot, wins } from "../domain/challenge.ts";
import { shortNames, winRule } from "../domain/rule.ts";
import { getStat } from "../domain/stats.ts";
import type { AppState, Challenge, ChallengePlayer, PriceSnapshot, Result } from "../domain/types.ts";
import { dec, decStr, neg, signed } from "../engine/decimal.ts";
import { formatOdds, formatProb } from "../engine/odds.ts";
import type { LineQuote, ModelResult } from "../engine/price.ts";
import { modelInput } from "../state/select.ts";
import { say, update, useApp } from "../state/store.ts";
import { Dialog, Field, go, Seg, Split, when } from "./bits.tsx";
import { guessSide, SendTo, useTask } from "./Buddies.tsx";
import { openChallenge } from "./Challenges.tsx";
import { comeBackTo, pickPairing, sendPairing, sendTo, useSocial } from "../net/social.ts";

type Terms = NewChallenge & { result?: Result | null; snapshot: PriceSnapshot | null };

/** The whole deal on one perforated card. Used before saving and forever after. */
export function Ticket({ c, status, children }: { c: Terms; status?: ReactNode; children?: ReactNode }) {
  const o = useApp().settings.odds;
  const stat = getStat(c.statId);
  const h = dec(c.line);
  const p = c.snapshot;
  const side = (k: "a" | "b", who: string, ps: ChallengePlayer[], line: string) => {
    const K = k.toUpperCase() as "A" | "B";
    const won = c.result?.outcome === K;
    return (
      <div className={`bigside ${k}${won ? " won" : ""}`}><small>{won ? wins(who) : who}</small>
        <ul>{ps.map((x) => <li key={x.id}><b>{x.name}</b><small>{[x.position, x.team].filter(Boolean).join(" ")}{x.projected !== null ? `, ${x.projected.toFixed(1)} projected` : ""}</small></li>)}</ul>
        <div className="nums"><b>{K} {line}</b>{p && <span>{formatOdds(snapQ(p, K), o)} <small>{formatProb(k === "a" ? p.pA : p.pB)}</small></span>}</div>
        {c.result && <p className="final"><b>{k === "a" ? c.result.totalA : c.result.totalB}</b> <small>final {stat.unit}</small></p>}</div>
    );
  };
  return (
    <article className="ticket">
      <header><b>{stat.label}</b><span>Week {c.week}, {c.season}</span>{status}</header>
      <div className="duel">{side("a", c.nameA, c.sideA, signed(h))}{side("b", c.nameB, c.sideB, signed(neg(h)))}</div>
      {p && <Split a={p.pA} push={p.pPush} />}
      <p className="rule">{winRule(stat, c.scoring, h, shortNames(c.sideA), shortNames(c.sideB))}</p>
      <dl className="facts">
        <div><dt>Push</dt><dd>{p && p.pPush > 0 ? `${formatProb(p.pPush)} chance. Nobody gets points` : "Not possible at this line, or nobody gets points"}</dd></div>
        {c.scoring && <div><dt>Scoring</dt><dd>{c.scoring.name}</dd></div>}
        <div><dt>Playing for</dt><dd>{c.points ? `${c.points} bragging points` : "Bragging rights"}. No money</dd></div>
        <div><dt>Odds</dt><dd>{p ? `${PROVENANCE_LABEL[p.provenance]}, ${p.confidence} confidence, saved ${when(p.takenAt)}` : "None, because numbers were missing"}</dd></div>
        {c.demo && <div><dt>Demo</dt><dd>Made-up players</dd></div>}
      </dl>
      {children}
    </article>
  );
}

export interface ReviewProps {
  s: AppState; sideA: string[]; sideB: string[]; statId: string; line: string; model: ModelResult; q: LineQuote | null;
  /** Set when changing a saved draft or making a new revision. */
  editing?: string | null; revisionOf?: string | null; onClose: () => void; onSaved?: (id: string, opened: boolean) => void;
}

export function Review({ s, sideA, sideB, statId, line, model, q, editing, revisionOf, onClose, onSaved }: ReviewProps) {
  const [mine] = useState(editing);
  const old = mine ? s.challenges.find((c) => c.id === mine && c.status === "draft") : undefined;
  const from = revisionOf ? s.challenges.find((c) => c.id === revisionOf) : undefined;
  const holder = (ids: string[], fallback: string | null) => (s.rosters.find((x) => (x.id === s.rosterA || x.id === s.rosterB) && x.slots.some((y) => y.playerId === ids[0])) ?? s.rosters.find((r) => r.id === fallback))?.owner ?? "";
  const autoA = old?.nameA || holder(sideA, s.rosterA) || s.settings.name;
  const autoB = old?.nameB || holder(sideB, s.rosterB) || "Friend";
  const [nameA, setNameA] = useState(autoA);
  const [nameB, setNameB] = useState(autoB.toLowerCase() === autoA.toLowerCase() ? "Friend" : autoB);
  const [points, setPoints] = useState(String(old?.points ?? s.builder.points));
  const [err, setErr] = useState("");
  const players = (ids: string[]): ChallengePlayer[] => ids.map((i) => s.players[i]).filter(Boolean).map((p) => ({ id: p.id, name: p.name, position: p.position, team: p.team, projected: model.ok ? model.perPlayer[p.id] ?? null : null }));
  const n = Number(points);
  const { me, buddies, recipient, offline, pairing } = useSocial();
  const to = pairing?.to ?? (me ? buddies.find((b) => b.id === recipient) : undefined);
  const off = !pairing ? "" : pairing.statId !== statId || pairing.week !== s.week || pairing.season !== s.season ? `This league week is ${getStat(pairing.statId).label.toLowerCase()}, week ${pairing.week}. Change the challenge to match, or clear the league matchup.` : "";
  const [side, setSide] = useState(() => guessSide(s, me?.name, { nameA: autoA, nameB: autoB, sideB: sideB.map((id) => ({ id })) }));
  const [saved, setSaved] = useState<string | null>(null);
  const t = useTask();
  // Once a buddy is chosen, the sides carry usernames instead of roster owners.
  const [whoA, whoB] = to ? (side === "A" ? [me!.name, to.name] : [to.name, me!.name]) : [nameA, nameB];
  const terms: NewChallenge = {
    season: s.season, week: s.week, statId, scoring: modelInput(s, sideA, sideB, statId).scoring, sideA: players(sideA), sideB: players(sideB), nameA: whoA.trim(), nameB: whoB.trim(), line: decStr(dec(line)),
    points: pairing ? pairing.points : Number.isInteger(n) && n >= 0 && n <= 1e6 ? n : 0, snapshot: model.ok && q ? snapshot(model, q) : null, demo: [...sideA, ...sideB].some((i) => s.players[i]?.demo),
  };
  /** Put the current terms on this device and hand back the saved challenge. */
  const store = (then: "draft" | "open"): Challenge | null => {
    const bad = !whoA.trim() || !whoB.trim() ? "Name both people." : whoA.trim().toLowerCase() === whoB.trim().toLowerCase() ? "Use two different names, so results go to the right person."
      : !points.trim() || !Number.isInteger(n) || n < 0 || n > 1e6 ? "Points must be a whole number from 0 to 1,000,000." : !model.ok && ["stat", "duplicate", "size"].includes(model.code) ? model.reason : "";
    setErr(bad);
    if (bad) return null;
    const prior = old ?? s.challenges.find((c) => c.id === saved && c.status === "draft");
    let c: Challenge = prior ? editDraft(prior, terms) : createChallenge(terms, from);
    if (then === "open") c = open(c);
    update((x) => ({ ...x, challenges: prior ? x.challenges.map((y) => (y.id === c.id ? c : y)) : [c, ...x.challenges], builder: { ...x.builder, points: terms.points } }));
    return c;
  };
  const save = (then: "draft" | "open") => {
    const c = store(then);
    if (!c) return;
    onSaved?.(c.id, then === "open");
    onClose();
    if (then === "open") { openChallenge(c.id, true); go("challenges"); } else say(old ? "Draft updated on this device" : "Draft saved on this device");
  };
  const send = () => void t.run(async () => {
    // Saved first, so a failed send never loses anything.
    const c = store("draft");
    if (!c || !to) return;
    setSaved(c.id);
    onSaved?.(c.id, false);
    const id = pairing ? await sendPairing(c, to, side, pairing.id) : await sendTo(c, to, side);
    if (pairing) pickPairing(null);
    onSaved?.(id, true);
    say(`Sent to ${to.name}`);
    onClose();
    openChallenge(id);
    go("challenges");
  });
  const link = () => { const c = store("draft"); if (!c) return; onSaved?.(c.id, false); comeBackTo(c.id); onClose(); go("buddies"); };
  return (
    <Dialog title="Review challenge" onClose={onClose}>
      <Ticket c={terms} />
      {pairing && <section className="sendto" aria-label="League matchup"><p>Ranked matchup in <b>{pairing.league}</b> against <b>{pairing.to.name}</b>, for {pairing.points} points.</p><div className="field"><b>Your side</b><Seg label="Your side" value={side} options={[["A", `A, ${shortNames(terms.sideA)}`], ["B", `B, ${shortNames(terms.sideB)}`]]} onPick={setSide} /></div>{off && <p className="caution">{off}</p>}</section>}
      {!pairing && <SendTo sideA={terms.sideA} sideB={terms.sideB} side={side} onSide={setSide} empty={<button type="button" onClick={link}>{me ? "Save and invite a buddy" : "Save and pick a username"}</button>} />}
      <div className="grid2">
        {!to && <><Field label="Side A belongs to">{(id) => <input id={id} value={nameA} maxLength={40} onChange={(e) => setNameA(e.target.value)} />}</Field>
          <Field label="Side B belongs to">{(id) => <input id={id} value={nameB} maxLength={40} onChange={(e) => setNameB(e.target.value)} />}</Field></>}
        {!pairing && <Field label="Bragging points (virtual)">{(id) => <input id={id} type="number" inputMode="numeric" min={0} max={1000000} step={1} value={points} onChange={(e) => setPoints(e.target.value)} />}</Field>}
      </div>
      {(err || t.error) && <p className="err" role="alert">{err || t.error}</p>}
      {to && offline && <p className="caution">You're offline. Save a draft now and send it later.</p>}
      {to && <button type="button" className="go big-go handle" disabled={t.busy || offline || !!off} onClick={send}>{t.busy ? "Sending" : `Send to ${to.name}`}</button>}
      <div className="row">{!to && <button type="button" className="go" onClick={() => save("open")}>Create and share</button>}<button type="button" disabled={t.busy} onClick={() => save("draft")}>{old || saved ? "Update draft" : "Save draft"}</button>{to && <button type="button" disabled={t.busy} onClick={() => save("open")}>Share another way</button>}<button type="button" className="textlink" disabled={t.busy} onClick={onClose}>Edit line</button></div>
      <p className="hint">{to ? `${to.name} gets this only when you press Send. Saving a draft keeps it on this device.` : "This saves on your device. Nobody else sees it until you send or share it."}</p>
    </Dialog>
  );
}
