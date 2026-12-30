import { useEffect, useState } from "react";
import { snapshot } from "../domain/challenge.ts";
import { shortNames, winRule } from "../domain/rule.ts";
import { getStat } from "../domain/stats.ts";
import type { AppState, Challenge } from "../domain/types.ts";
import { dec, decStr, signed } from "../engine/decimal.ts";
import { formatProb } from "../engine/odds.ts";
import type { LineQuote } from "../engine/price.ts";
import { sendCounter, useSocial } from "../net/social.ts";
import { loadNfl } from "../providers/nfl.ts";
import { fill } from "../state/autofill.ts";
import { useAll } from "../state/shared.ts";
import { say } from "../state/store.ts";
import { Dialog, Field } from "./bits.tsx";
import { useTask } from "./Buddies.tsx";
import { LineEditor, useModel } from "./line.tsx";

/** This challenge's own players, week and scoring, without touching what's saved. */
function scene(s: AppState, c: Challenge): AppState {
  const all = [...c.sideA, ...c.sideB];
  return { ...s, season: c.season, week: c.week, players: { ...s.players, ...Object.fromEntries(all.filter((p) => !s.players[p.id]).map((p) => [p.id, { id: p.id, name: p.name, position: p.position, team: p.team, demo: false }])) }, settings: c.scoring && getStat(c.statId).rule === "custom" ? { ...s.settings, customScoring: c.scoring } : s.settings,
    rosters: [{ id: "counter", name: "", owner: "", league: "", season: c.season, week: c.week, scoring: "ppr", slots: all.map((p) => ({ playerId: p.id, slot: p.position })), importedAt: c.createdAt, source: "import", demo: false, link: null }] };
}
/** Same players, scoring and week. Only the line and the points can change. */
export function CounterDialog({ c, onClose }: { c: Challenge; onClose: () => void }) {
  const base = useAll();
  const { offline } = useSocial();
  const [s, setS] = useState(() => scene(base, c));
  const [line, setLine] = useState(c.line);
  const [points, setPoints] = useState(String(c.points));
  const [review, setReview] = useState<{ q: LineQuote | null } | null>(null);
  const [mid] = useState(() => crypto.randomUUID());
  const t = useTask();
  useEffect(() => { let on = true; void loadNfl(c.season).then((f) => { if (on) setS((x) => fill(x, f).state); }).catch(() => {}); return () => { on = false; }; }, []);
  const model = useModel(s, c.sideA.map((p) => p.id), c.sideB.map((p) => p.id), c.statId);
  const buddy = c.remote!.buddy;
  const n = Number(points);
  const okPoints = points.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 1e6;
  const same = decStr(dec(line)) === decStr(dec(c.line)) && n === c.points;
  const [now] = useState({ rev: c.remote!.rev });
  const moved = c.remote!.rev !== now.rev;
  const chance = (p: { pA: number; pB: number; pPush: number } | null | undefined) => (p ? `${c.nameA} ${formatProb(p.pA)}, ${c.nameB} ${formatProb(p.pB)}${p.pPush > 0.0005 ? `, push ${formatProb(p.pPush)}` : ""}` : "No estimate for this line");
  const rule = (l: string) => winRule(getStat(c.statId), c.scoring, dec(l), shortNames(c.sideA), shortNames(c.sideB));
  const send = () => void t.run(async () => { await sendCounter({ ...c, remote: { ...c.remote!, rev: now.rev } }, line, n, model.ok && review?.q ? snapshot(model, review.q) : null, mid); say(`Counter sent to ${buddy}`); onClose(); });
  return (
    <Dialog title={review ? "Check your counter" : "Counter"} onClose={onClose}>
      {moved && <p className="caution" role="alert">{buddy} just changed this offer. Close this and look at the new version.</p>}
      {review ? <>
        <dl className="versus"><div><dt>Now</dt><dd><b>A {signed(dec(c.line))}</b>, {c.points} points<br />{rule(c.line)}<br /><small>{chance(c.snapshot)}</small></dd></div><div><dt>Your counter</dt><dd><b>A {signed(dec(line))}</b>, {n} points<br />{rule(line)}<br /><small>{chance(review.q)}</small></dd></div></dl>
        <p>{buddy} has to accept before anything is on. Until then they can also decline or counter again.</p>
        {t.error && <p className="err" role="alert">{t.error}</p>}
        <button type="button" className="go big-go handle" disabled={t.busy || offline || moved} onClick={send}>{t.busy ? "Sending" : "Send counteroffer"}</button><button type="button" className="textlink" disabled={t.busy} onClick={() => setReview(null)}>Change it</button></>
        : <LineEditor s={s} sideA={c.sideA.map((p) => p.id)} sideB={c.sideB.map((p) => p.id)} statId={c.statId} model={model} line={line} onLine={setLine} onEdit={() => {}}
          actions={(ready, q) => <>{c.remote!.league ? <p className="hint">League points stay at {c.points}.</p> : <Field label="Bragging points (virtual)" error={okPoints ? null : "Use a whole number from 0 to 1,000,000."}>{(id, d) => <input id={id} aria-describedby={d} type="number" inputMode="numeric" min={0} max={1000000} value={points} onChange={(e) => setPoints(e.target.value)} />}</Field>}
            <button type="button" className="go big-go" disabled={!ready || same || !okPoints || moved} onClick={() => setReview({ q })}>Review counter</button>{same && <p className="hint">Change the line{c.remote!.league ? "" : " or the points"} to counter.</p>}</>} />}
    </Dialog>
  );
}
/** What changed since the last version, shown to both people. */
export function CounterNote({ c }: { c: Challenge }) {
  const r = c.remote!;
  const w = r.counter;
  if (!w || r.state !== "sent") return null;
  const p = w.pA !== null && w.pB !== null ? ` (${formatProb(w.pA)} and ${formatProb(w.pB)})` : "";
  return <p className="notice"><b>{r.myTurn ? `${r.buddy} countered.` : "You countered."}</b> The line went from A {signed(dec(w.line))}{p} to <b>A {signed(dec(c.line))}</b>{w.points !== c.points ? `, and the points from ${w.points} to ${c.points}` : ""}. {r.myTurn ? "" : `Waiting for ${r.buddy}.`}</p>;
}
