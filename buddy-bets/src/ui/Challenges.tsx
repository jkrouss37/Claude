import { useEffect, useMemo, useState } from "react";
import { accept, correct, decline, exportChallenge, importChallenge, neededFor, newId, open, settle, shareText, sideText, snapQ, tally, voidChallenge, wins } from "../domain/challenge.ts";
import { COMPONENTS, getStat } from "../domain/stats.ts";
import { type Challenge, type ChallengeStatus, type FinalLine } from "../domain/types.ts";
import { dec, decStr, signed } from "../engine/decimal.ts";
import { formatOdds, formatProb } from "../engine/odds.ts";
import { findPlayer, weekLine } from "../domain/nfl.ts";
import { loadNfl } from "../providers/nfl.ts";
import { shortNames } from "../domain/rule.ts";
import { closed, myTurn, needsMe, proposalText } from "../domain/remote.ts";
import { act, useSocial } from "../net/social.ts";
import { say, update, useApp } from "../state/store.ts";
import { Confirm, copy, Dialog, Field, FileButton, fileSlug, go, Seg, TextOut, when } from "./bits.tsx";
import { Empty } from "./Board.tsx";
import { SendToBuddy, useTask } from "./Buddies.tsx";
import { CounterDialog, CounterNote } from "./Counter.tsx";
import { ResultCard } from "./Rivalry.tsx";
import { Progress, ResultHistory, trackLabel, trackLine } from "./Progress.tsx";
import { Ticket } from "./review.tsx";

let request: { id: string; share: boolean } | null = null;
const listeners = new Set<() => void>();
export function openChallenge(id: string, share = false): void { request = { id, share }; listeners.forEach((f) => f()); }

export function closeChallenge(): void { request = null; listeners.forEach((f) => f()); }

export const STATUS_LABEL: Record<ChallengeStatus, string> = { draft: "Draft", open: "Open", accepted: "Accepted", settled: "Settled", push: "Push", void: "Void" };
/** Shared challenges say whose move it is. */
const label = (c: Challenge): string => {
  if (!c.remote) return STATUS_LABEL[c.status];
  const t = trackLabel(c);
  if (closed(c)) return t;
  if (needsMe(c)) return "Your move";
  if (c.remote.state === "sent" || c.remote.proposal) return `Waiting on ${c.remote.buddy}`;
  if (t) return c.status === "push" ? `Push, ${t.toLowerCase()}` : t;
  return c.remote.state === "declined" ? "Declined" : c.remote.state === "cancelled" ? "Taken back" : STATUS_LABEL[c.status];
};
type Group = "you" | "waiting" | "done";
/** Which pile a challenge belongs in, and what happens next. */
export function nextUp(c: Challenge): { group: Group; text: string } {
  const r = c.remote;
  if (closed(c)) return { group: "done", text: trackLine(c) };
  if (r?.track?.state === "review" && r.track.suggest && !r.proposal) return { group: "you", text: "Later stats disagree with this result" };
  if (["settled", "push", "void"].includes(c.status) && !r?.proposal) return { group: "done", text: c.result ? `Final ${c.result.totalA} to ${c.result.totalB}` : c.voidReason ?? "" };
  if (r) {
    if (needsMe(c)) return { group: "you", text: r.state === "sent" ? r.counter ? `${r.buddy} countered. It's your turn` : `${r.buddy} is waiting for your answer` : r.proposal?.kind === "void" ? `${r.buddy} wants to void this` : `Confirm ${r.buddy}'s final stats` };
    if (r.state === "sent") return { group: "waiting", text: r.track ? `${r.buddy} hasn't answered yet. ${trackLine(c)}` : `${r.buddy} hasn't answered yet` };
    if (r.proposal) return { group: "waiting", text: `${r.buddy} needs to ${r.proposal.kind === "void" ? "agree to void" : "confirm the stats"}` };
    if (r.track) return { group: r.track.state === "review" ? "you" : "waiting", text: trackLine(c) };
    return { group: "you", text: "Enter final stats when the games end" };
  }
  if (c.status === "draft") return { group: "you", text: "Only on this device. Finish it, then share" };
  if (c.status === "open") return { group: "you", text: `Record ${c.nameB}'s answer, or send it to a buddy` };
  return { group: "you", text: "Enter final stats when the games end" };
}
const save = (c: Challenge) => update((s) => ({ ...s, challenges: s.challenges.map((x) => (x.id === c.id ? c : x)) }));
const attempt = (f: () => Challenge, ok: string): boolean => { try { save(f()); say(ok); return true; } catch (e) { say((e as Error).message); return false; } };

export function Challenges() {
  const s = useApp();
  const [status, setStatus] = useState<"all" | "live" | "done">("all");
  const [cur, setCur] = useState<{ id: string; share: boolean } | null>(request);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { const f = () => setCur(request); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  const close = () => { request = null; setCur(null); };
  const bring = (t: string) => {
    try {
      const c = importChallenge(t);
      const clash = s.challenges.find((x) => x.id === c.id);
      if (clash && JSON.stringify({ ...clash, audit: 0 }) === JSON.stringify({ ...c, audit: 0 })) { setErr("You already have this challenge."); return; }
      const n = clash ? { ...c, id: newId("c") } : c;
      update((x) => ({ ...x, challenges: [n, ...x.challenges] }));
      setPaste(false); setText(""); setErr("");
      say(clash ? "Imported as a separate copy" : "Challenge imported");
    } catch (e) { setErr((e as Error).message); setPaste(true); }
  };
  const social = useSocial();
  const piles = { you: [] as Challenge[], waiting: [] as Challenge[], done: [] as Challenge[] };
  for (const x of [...s.challenges].sort((x, y) => Number(needsMe(y)) - Number(needsMe(x)))) piles[nextUp(x).group].push(x);
  const show = ([["you", "Your move"], ["waiting", "In play or waiting"], ["done", "Completed"]] as const).filter(([g]) => piles[g].length && (status === "all" || (status === "done") === (g === "done")));
  const c = cur && s.challenges.find((x) => x.id === cur.id);
  if (c) return <Detail key={c.id} c={c} share={cur.share} onBack={close} />;
  return (
    <>
      <div className="title-row"><h1>Challenges</h1><button type="button" onClick={() => go("buddies")}>Buddies{social.buddies.length ? ` (${social.buddies.length})` : ""}</button></div>
      {s.challenges.length > 0 && <Seg label="Show" value={status} options={[["all", "All"], ["live", "In play"], ["done", "Finished"]]} onPick={setStatus} />}
      {!s.challenges.length ? <Empty title="No challenges yet" body="Pick a matchup, set the line, and send it to a buddy." action="See matchups" onGo={() => go("matchups")} /> : !show.length ? <p>Nothing here with that filter.</p>
        : show.map(([g, name]) => <section key={g}><h2 className="pile">{name} <small>{piles[g].length}</small></h2><ul className="slips">{piles[g].map((x) => <li key={x.id}><Slip c={x} onOpen={() => setCur({ id: x.id, share: false })} /></li>)}</ul></section>)}
      <div className="row"><button type="button" className="textlink" onClick={() => setPaste(true)}>Import a challenge</button></div>
      {paste && <Dialog title="Import a challenge" onClose={() => { setPaste(false); setErr(""); }}><Field label="Challenge code" hint="Paste everything your friend sent, or choose the file." error={err}>{(id, d) => <textarea id={id} aria-describedby={d} rows={8} value={text} onChange={(e) => setText(e.target.value)} />}</Field><div className="row"><button type="button" className="go" disabled={!text.trim()} onClick={() => bring(text)}>Import</button><FileButton label="Choose a file" accept=".json,application/json" onFile={(f) => { if (f.size > 500_000) setErr("That file is too large to be one challenge."); else void f.text().then(bring); }} /></div></Dialog>}
    </>
  );
}

function Slip({ c, onOpen, small }: { c: Challenge; onOpen: () => void; small?: boolean }) {
  const h = dec(c.line);
  const o = useApp().settings.odds;
  const side = (k: "a" | "b") => { const ps = k === "a" ? c.sideA : c.sideB; return <span className={k}><span className="score">{shortNames(ps)}</span><small>{k === "a" ? c.nameA : c.nameB}{!small && c.snapshot ? `, ${formatOdds(snapQ(c.snapshot, k === "a" ? "A" : "B"), o)}` : ""}</small></span>; };
  return (
    <button type="button" className={`slip ${small ? "small" : ""}`} onClick={onOpen}>
      <span className="flex"><small className="kind">{getStat(c.statId).short}, wk {c.week}{c.demo && <i>Demo</i>}</small><span className={`status ${c.status}`}>{label(c)}</span></span>
      <span className="pair">{side("a")}<em>A {signed(h)}</em>{side("b")}</span>
      {!small && <span className="slip-foot">{nextUp(c).text}{c.points ? `. ${c.points} points` : ""}{c.revision > 1 ? `. Revision ${c.revision}` : ""}</span>}
    </button>
  );
}

/** Unfinished challenges, close at hand on the board. */
export function InPlay() {
  const s = useApp();
  const live = s.challenges.filter((c) => nextUp(c).group !== "done").sort((x, y) => Number(needsMe(y)) - Number(needsMe(x))).slice(0, 4);
  if (!s.challenges.length) return null;
  return <section className="inplay" aria-label="Challenges in play"><div className="title-row"><h2>In play</h2><button type="button" className="textlink" onClick={() => go("challenges")}>All challenges</button></div>{live.length ? <ul className="slips">{live.map((c) => <li key={c.id}><Slip c={c} small onOpen={() => { openChallenge(c.id); go("challenges"); }} /></li>)}</ul> : <p className="hint">Everything is settled.</p>}</section>;
}

function Detail({ c, share: startShare, onBack }: { c: Challenge; share: boolean; onBack: () => void }) {
  const s = useApp();
  const [sheet, setSheet] = useState<"share" | "settle" | "void" | "delete" | null>(startShare ? "share" : null);
  const [reason, setReason] = useState("");
  const stat = getStat(c.statId);
  const h = dec(c.line);
  const o = s.settings.odds;

  const missing = [...c.sideA, ...c.sideB].filter((x) => !s.players[x.id]);
  const toBuilder = (revise: boolean) => {
    update((x) => ({ ...x, season: c.season, week: c.week, players: { ...x.players, ...Object.fromEntries(missing.map((m) => [m.id, { id: m.id, name: m.name, position: m.position, team: m.team, demo: c.demo }])) }, builder: { ...x.builder, sideA: c.sideA.map((y) => y.id), sideB: c.sideB.map((y) => y.id), statId: c.statId, line: c.line, points: c.points, editing: revise ? null : c.id, revisionOf: revise ? c.id : null } }));
    go("builder");
  };
  const text = shareText(c, o);
  const native = async () => { try { await navigator.share({ title: "Buddy Bets challenge", text }); } catch (e) { if ((e as Error).name !== "AbortError") await copy(text, "Card"); } };
  return (
    <>
      <div className="title-row"><h1>{stat.short}</h1><button type="button" className="textlink" onClick={onBack}>← All challenges</button></div>
      <Ticket c={c} status={<span className={`status ${c.status}`}>{label(c)}</span>}>{c.voidReason && <p className="caution">Voided: {c.voidReason}</p>}</Ticket>
      {nextUp(c).text && nextUp(c).group !== "done" && !c.remote && <p className="next"><b>Next:</b> {nextUp(c).text}.</p>}
      {c.remote ? <SharedActions c={c} onSettle={() => setSheet("settle")} onRematch={() => toBuilder(true)} onShare={() => setSheet("share")} /> : <>
      <div className="row">
        {c.status === "draft" && <><button type="button" className="go" onClick={() => { if (attempt(() => open(c), "Challenge opened")) setSheet("share"); }}>Open and share</button><button type="button" onClick={() => toBuilder(false)}>Edit</button></>}
        {c.status === "open" && <><button type="button" className="go" onClick={() => attempt(() => accept(c), "Accepted and locked")}>{c.nameB} accepts</button><button type="button" onClick={() => attempt(() => decline(c), "Declined. It's a draft again.")}>{c.nameB} declines</button></>}
        {c.status === "accepted" && <button type="button" className="go" onClick={() => setSheet("settle")}>Enter final stats</button>}
        {(c.status === "settled" || c.status === "push") && <button type="button" onClick={() => setSheet("settle")}>Correct the result</button>}
        <button type="button" onClick={() => setSheet("share")}>Share or export</button>
        {c.status !== "draft" && <button type="button" onClick={() => toBuilder(true)}>New revision</button>}
        {["draft", "open", "accepted"].includes(c.status) && <button type="button" onClick={() => setSheet("void")}>Void</button>}
        <button type="button" onClick={() => setSheet("delete")}>Delete</button>
      </div>
      {c.status === "open" && <p className="hint">This copy is only on this device. Tap Share to send it to a linked buddy.</p>}
      </>}
      <details className="why"><summary>Rules and history</summary>
        <p>{stat.definition} {stat.settlement} Side A wins if its total plus {signed(h)} beats side B. An exact tie is a push.</p>
        {c.scoring && <p>Scoring: {c.scoring.name}. {Object.entries(c.scoring.weights).filter(([, v]) => v).map(([k, v]) => `${COMPONENTS[k as keyof typeof COMPONENTS].label} ${v}`).join(", ")}{c.scoring.bonuses.map((b) => `, +${b.points} at ${b.threshold} ${COMPONENTS[b.component].label.toLowerCase()}`).join("")}.</p>}
        <Receipt c={c} />
        {c.result && <p>Final stats from {c.result.source}, entered {when(c.result.enteredAt)}.</p>}
        {c.remote && <ResultHistory c={c} />}
        <ol className="audit">{c.audit.map((a, i) => <li key={i}><time>{when(a.at)}</time><span>{a.note}</span></li>)}</ol></details>
      {sheet === "share" && <Dialog title="Share this challenge" onClose={() => setSheet(null)}>
        {!c.remote && (c.status === "draft" || c.status === "open") && <SendToBuddy c={c} onSent={(id) => openChallenge(id)} />}
        {"share" in navigator && <button type="button" className="go wide-btn" onClick={() => void native()}>Send the card</button>}
        <TextOut label="Card" name={`${fileSlug(c.title)}.txt`} type="text/plain" text={text} /><p className="hint">The code below makes a separate copy on someone else's device. Changes to one copy don't reach the other.</p>
        <TextOut label="Challenge code" name={`${fileSlug(c.title)}.json`} text={exportChallenge(c)} /></Dialog>}
      {sheet === "settle" && <Settle key={c.remote?.rev ?? 0} c={c} onClose={() => setSheet(null)} />}
      {sheet === "void" && <Dialog title="Void this challenge" onClose={() => setSheet(null)}><Field label="Reason" hint="It won't count for either side.">{(id, d) => <input id={id} aria-describedby={d} value={reason} maxLength={200} placeholder="Game postponed" onChange={(e) => setReason(e.target.value)} />}</Field><div className="row end"><button type="button" onClick={() => setSheet(null)}>Cancel</button><button type="button" className="danger" onClick={() => { if (attempt(() => voidChallenge(c, reason), "Voided")) setSheet(null); }}>Void challenge</button></div></Dialog>}
      {sheet === "delete" && <Confirm title="Delete this challenge?" body={c.status === "accepted" ? "It's been accepted. Void it instead if you want to keep a record." : "It will disappear from your history and records. This can't be undone."} action="Delete" onClose={() => setSheet(null)} onYes={() => { update((x) => ({ ...x, challenges: x.challenges.filter((y) => y.id !== c.id), builder: { ...x.builder, editing: x.builder.editing === c.id ? null : x.builder.editing } })); onBack(); say("Challenge deleted"); }} />}
    </>
  );
}

function SharedActions({ c, onSettle, onRematch, onShare }: { c: Challenge; onSettle: () => void; onRematch: () => void; onShare: () => void }) {
  const r = c.remote!;
  const p = r.proposal;
  const t = useTask();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const { me, offline, features } = useSocial();
  const [picture, setPicture] = useState(false);
  const [countering, setCountering] = useState(false);
  const does = (action: Parameters<typeof act>[1], done: string, data?: object) => void t.run(async () => { await act(c, action, data); say(done); });
  const B = ({ go: main, children, onClick }: { go?: boolean; children: string; onClick: () => void }) => <button type="button" className={main ? "go" : ""} disabled={t.busy || !me || offline} onClick={onClick}>{children}</button>;
  return (
    <>
      {r.league && <p className="hint">Ranked matchup in <b>{r.league}</b>.</p>}
      <CounterNote c={c} />
      {r.state === "sent" && !closed(c) && !r.counter && <p className="notice">{!myTurn(c) ? `Waiting for ${r.buddy} to answer.` : `${r.buddy} sent you this. You have ${sideText(r.mine === "A" ? c.sideA : c.sideB)}.`}</p>}
      {p && <p className="notice"><b>{p.mine ? "You sent" : `${r.buddy} says`}:</b> {proposalText(c)}. {p.mine ? `It counts once ${r.buddy} confirms.` : ""}</p>}
      <Progress c={c} />
      {t.error && !(closed(c) && t.error === r.gate?.why) && <p className="err" role="alert">{t.error}</p>}
      {offline && <p className="caution">You're offline. This is the last version seen here. Reconnect to answer or update it.</p>}
      <div className="row">
        {r.state === "sent" && (!myTurn(c) ? <B onClick={() => does("cancel", "Taken back")}>Take it back</B> : closed(c) ? <B onClick={() => does("decline", "Declined")}>Decline</B> : <><B go onClick={() => does("accept", "You're on")}>Accept</B><B onClick={() => does("decline", "Declined")}>Decline</B>{features.includes("counter") && <B onClick={() => setCountering(true)}>Counter</B>}</>)}
        {p && !p.mine && <><B go onClick={() => does("confirm", p.kind === "void" ? "Voided" : "Result confirmed")}>{p.kind === "void" ? "Agree to void" : "Confirm result"}</B><B onClick={() => does("reject", "Turned down")}>{p.kind === "void" ? "Keep playing" : "That's not right"}</B></>}
        {p?.mine && <B onClick={() => does("withdraw", "Taken back")}>Take it back</B>}
        {r.state === "accepted" && <B go={!p && (!r.track || r.track.state === "review")} onClick={onSettle}>{p ? "Enter different stats" : "Enter final stats"}</B>}
        {r.state === "settled" && !p && <B onClick={onSettle}>Correct the result</B>}
        {(r.state === "accepted" || (r.state === "settled" && r.track)) && !p && <B onClick={() => setVoiding(true)}>Ask to void</B>}
        {c.result && r.state === "settled" && !closed(c) ? <button type="button" onClick={() => setPicture(true)}>Share result</button> : <button type="button" onClick={onShare}>Share card</button>}
        {r.state !== "sent" && r.state !== "accepted" && <button type="button" onClick={onRematch}>Rematch</button>}
      </div>
      {picture && <ResultCard c={c} onClose={() => setPicture(false)} />}
      {countering && <CounterDialog c={c} onClose={() => setCountering(false)} />}
      {voiding && <Dialog title="Ask to void this" onClose={() => setVoiding(false)}><Field label="Reason" hint={`It's voided once ${r.buddy} agrees.`}>{(id, d) => <input id={id} aria-describedby={d} value={reason} maxLength={200} placeholder="Game postponed" onChange={(e) => setReason(e.target.value)} />}</Field><div className="row end"><button type="button" onClick={() => setVoiding(false)}>Cancel</button><button type="button" className="go" disabled={!reason.trim() || t.busy} onClick={() => { does("propose", `Sent to ${r.buddy}`, { kind: "void", reason: reason.trim() }); setVoiding(false); }}>Send</button></div></Dialog>}
    </>
  );
}

function Settle({ c, onClose }: { c: Challenge; onClose: () => void }) {
  const stat = getStat(c.statId);
  const all = [...c.sideA, ...c.sideB];
  const [lines, setLines] = useState<Record<string, FinalLine>>(() => c.remote?.proposal?.kind === "result" ? structuredClone(c.remote.proposal.lines) : c.result ? structuredClone(c.result.lines) : Object.fromEntries(all.map((p) => [p.id, { comps: {}, total: null }])));
  const [source, setSource] = useState(c.result?.source ?? "");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const [sure, setSure] = useState(false);
  const t = useMemo(() => tally(c, lines), [c, lines]);
  const err = (k: string) => (tried && !t.ok ? t.errors[k] ?? null : null);
  const set = (id: string, f: (l: FinalLine) => FinalLine) => { setSure(false); setLines((x) => ({ ...x, [id]: f(x[id]) })); };
  const sending = useTask();
  const [note, setNote] = useState("");
  const fetchFinals = async () => {
    setNote("Looking up final stats.");
    try {
      const f = await loadNfl(c.season);
      if (c.week > f.data.throughWeek) { setNote(`Stats run through week ${f.data.throughWeek}, so week ${c.week} isn't in yet. They usually update overnight.`); return; }
      const gone: string[] = [];
      const got: Record<string, FinalLine> = {};
      for (const p of all) {
        const m = findPlayer(f, p.name, p.position, p.team);
        const l = m && "player" in m ? weekLine(f.data, m.player.id, c.week) : null;
        if (!l || neededFor(c, p).some((k) => l[k] === undefined)) { gone.push(p.name); continue; }
        got[p.id] = { total: null, comps: Object.fromEntries(neededFor(c, p).map((k) => [k, String(l[k])])) };
      }
      setSure(false);
      setLines((x) => ({ ...x, ...got }));
      if (Object.keys(got).length) setSource(`nflverse season stats, week ${c.week}`);
      setNote(gone.length ? `No full stat line for ${gone.join(", ")}. If he didn't play, void the challenge or enter his numbers.` : "Filled in from NFL stats. Check them before you settle.");
    } catch (e) { setNote((e as Error).message); }
  };
  const next = () => {
    setTried(true);
    if (!t.ok) { say("Some final stats are missing."); return; }
    if (!source.trim()) { say("Say where the final stats came from."); return; }
    if (c.result && !reason.trim()) { say("Give a reason for the correction."); return; }
    if (!sure) { setSure(true); return; }
    if (c.remote) {
      const buddy = c.remote.buddy;
      void sending.run(async () => { await act(c, "propose", { kind: "result", lines, source: source.trim(), reason: reason.trim() }); say(`Sent to ${buddy} to confirm`); onClose(); });
      return;
    }
    if (attempt(() => (c.result ? correct(c, lines, source, reason) : settle(c, lines, source)), c.result ? "Result corrected" : "Settled")) onClose();
  };
  return (
    <Dialog title={c.result ? "Correct the result" : "Enter final stats"} onClose={onClose}>
      {!c.demo && <button type="button" onClick={() => void fetchFinals()}>Fill from NFL stats</button>}
      {note && <p className="notice" role="status">{note}</p>}
      {all.map((p) => <fieldset key={p.id}><legend>{p.name}<small>{c.sideA.includes(p) ? c.nameA : c.nameB}</small></legend>
        {stat.aggregate === "fantasy" && <label className="check"><input type="checkbox" checked={lines[p.id].total !== null} onChange={(e) => set(p.id, (l) => ({ ...l, total: e.target.checked ? "" : null }))} />I only know the fantasy total</label>}
        {lines[p.id].total !== null ? <Field label="Fantasy points" error={err(`${p.id}.total`)}>{(id, d) => <input id={id} aria-describedby={d} inputMode="text" value={lines[p.id].total ?? ""} onChange={(e) => set(p.id, (l) => ({ ...l, total: e.target.value }))} />}</Field>
          : <><div className="grid2">{neededFor(c, p).map((k) => <Field key={k} label={COMPONENTS[k].label} error={err(`${p.id}.${k}`)}>{(id, d) => <input id={id} aria-describedby={d} inputMode="text" value={lines[p.id].comps[k] ?? ""} onChange={(e) => set(p.id, (l) => ({ ...l, comps: { ...l.comps, [k]: e.target.value } }))} />}</Field>)}</div>
            {neededFor(c, p).length > 3 && <button type="button" onClick={() => set(p.id, (l) => ({ ...l, comps: { ...Object.fromEntries(neededFor(c, p).map((k) => [k, "0"])), ...Object.fromEntries(Object.entries(l.comps).filter(([, v]) => v?.trim())) } }))}>Set the blanks to 0</button>}</>}
      </fieldset>)}
      <Field label="Where the stats came from">{(id) => <input id={id} value={source} maxLength={120} placeholder="Official box score" onChange={(e) => { setSource(e.target.value); setSure(false); }} />}</Field>
      {c.result && <Field label="Reason for the correction">{(id) => <input id={id} value={reason} maxLength={200} placeholder="Stat correction on Tuesday" onChange={(e) => { setReason(e.target.value); setSure(false); }} />}</Field>}
      {t.ok && <p className="notice" role="status">{decStr(t.A)} {signed(dec(c.line)) === "0" ? "" : `(${signed(dec(c.line))}) `}to {decStr(t.B)}. {t.outcome === "push" ? "That's a push." : `${wins(t.outcome === "A" ? c.nameA : c.nameB)} by ${decStr({ n: t.margin.n < 0n ? -t.margin.n : t.margin.n, s: t.margin.s })}.`}</p>}
      <div className="row end"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="go" disabled={sending.busy} onClick={next}>{c.remote ? (sure ? `Yes, send to ${c.remote.buddy}` : "Check stats") : sure ? "Yes, record it" : "Check and settle"}</button></div>
      {sending.error && <p className="err" role="alert">{sending.error}</p>}
    </Dialog>
  );
}

/** The odds as they stood when the terms were agreed. Later changes never touch this. */
function Receipt({ c }: { c: Challenge }) {
  const p = c.snapshot;
  if (!p) return <p>No odds were saved, because numbers were missing for this matchup.</p>;
  const said = c.result ? (c.result.outcome === "push" ? p.pPush : c.result.outcome === "A" ? p.pA : p.pB) : null;
  return <section className="receipt" aria-label="Price receipt"><h3>How this was priced</h3><dl className="facts"><div><dt>Saved</dt><dd>{when(p.takenAt)}</dd></div><div><dt>Chances</dt><dd>A {formatProb(p.pA)}, push {p.pPush ? formatProb(p.pPush) : "0%"}, B {formatProb(p.pB)}</dd></div><div><dt>Even line then</dt><dd>A {signed(dec(String(p.fairLine)))}</dd></div><div><dt>Built from</dt><dd>{p.source}. Data from {p.dataOrigin}{p.dataTime ? `, ${when(p.dataTime)}` : ""}</dd></div><div><dt>Confidence</dt><dd>{p.confidence === "low" ? "Low" : "Medium"}</dd></div>{said !== null && <div><dt>What happened</dt><dd>{c.result!.outcome === "push" ? "A push" : `Side ${c.result!.outcome} won`}, given a {formatProb(said)} chance</dd></div>}<div><dt>Method</dt><dd>{p.method}. {p.model}</dd></div></dl>
    <ul className="assume">{p.assumptions.map((x) => <li key={x}>{x}</li>)}</ul></section>;
}
