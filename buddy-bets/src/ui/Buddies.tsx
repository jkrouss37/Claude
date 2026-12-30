import { type ReactNode, useEffect, useRef, useState } from "react";
import { needsMe } from "../domain/remote.ts";
import { headToHead, type HeadToHead } from "../domain/results.ts";
import { shortNames } from "../domain/rule.ts";
import type { AppState, Challenge } from "../domain/types.ts";
import { answerBuddy, askBuddy, canLink, comeBackTo, deleteAccount, dropInvite, inviteLink, joinBuddy, newInvite, newRecovery, peek, type Person, pickPairing, pickRecipient, reconnect, recover, sendTo, signOut, signUp, sync, unlinkBuddy, useSocial } from "../net/social.ts";
import { say, useApp } from "../state/store.ts";
import { Chain } from "./art.tsx";
import { Confirm, copy, Dialog, Field, go, Seg } from "./bits.tsx";
import { openChallenge } from "./Challenges.tsx";
import { Start } from "./Home.tsx";
import { quickWith } from "./Quick.tsx";
import { RivalryDialog } from "./Rivalry.tsx";
import { AlertNudge } from "./Inbox.tsx";
import { Clashes, FirstShare, ShareLine } from "./Sharing.tsx";

/** Run something slow, one at a time even if tapped twice, and say what went wrong. */
export function useTask(): { busy: boolean; error: string; run: (f: () => Promise<unknown>) => Promise<boolean>; clear: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  return { busy, error, clear: () => setError(""), run: async (f) => { if (lock.current) return false; lock.current = true; setBusy(true); setError(""); try { await f(); return true; } catch (e) { setError((e as Error).message); return false; } finally { lock.current = false; setBusy(false); } } };
}

export function Buddies() {
  const { me, buddies, joining, problem, offline, returnTo } = useSocial();
  const s = useApp();
  const [code, setCode] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const back = s.challenges.find((c) => c.id === returnTo);
  if (!canLink) return <><h1>Buddies</h1><p>Linking needs the website. This saved copy can't do it, but drafts still work here.</p></>;
  return (
    <div className="bud-page">
      <div className="title-row"><h1>Buddies</h1>{me && <button type="button" className="go" disabled={offline} onClick={() => setInviting(true)}>+ Invite buddy</button>}</div>
      <section className="nameplate" aria-label={me ? "Your username" : "Player setup"}><div><small>{me ? "Your username" : "Player setup"}</small><b>{me ? me.name : "Join Buddy Bets"}</b></div><Chain /></section>
      {offline && <div className="notice warn" role="alert"><p>You're offline.{me ? " Showing saved records. Reconnect to send challenges or manage buddies." : " Reconnect to set up a username."}</p><button type="button" onClick={reconnect}>Try again</button></div>}
      {problem && !offline && <p className="notice" role="alert">{problem}</p>}
      {back && me && <div className="notice"><p>Your draft is saved.</p><button type="button" onClick={() => { comeBackTo(null); openChallenge(back.id, true); go("challenges"); }}>Back to your draft</button></div>}
      {joining && me && <Join code={joining} />}
      {me && !buddies.length && <Start />}
      {me ? <Linked onCode={setCode} onInvite={() => setInviting(true)} /> : <SignUp invite={joining} onCode={setCode} />}
      {inviting && me && <Invite onClose={() => setInviting(false)} />}
      {code && <Recovery code={code} onClose={() => setCode(null)} />}
    </div>
  );
}

/** Check who an invite is from before showing a name. */
function usePeek(code: string | null): { name: string; error: string } {
  const [r, setR] = useState({ name: "", error: "" });
  const { offline } = useSocial();
  useEffect(() => { setR({ name: "", error: "" }); if (!code) return undefined; let on = true; peek(code).then((x) => { if (on) setR({ name: x.name, error: "" }); }).catch((e: Error) => { if (on) setR({ name: "", error: e.message }); }); return () => { on = false; }; }, [code, offline]);
  return r;
}

function SignUp({ invite, onCode }: { invite: string | null; onCode: (c: string) => void }) {
  const [back, setBack] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const t = useTask();
  const from = usePeek(invite);
  const submit = () => void t.run(async () => {
    if (back) { await recover(name, code); say("Welcome back"); return; }
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name.trim())) throw new Error("Use 3 to 20 letters, numbers or underscores.");
    onCode(await signUp(name, invite && from.name ? invite : null));
  });
  return (
    <form className="signup" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {invite && <p className="notice" role="status">{from.name ? <><b>{from.name}</b> invited you to compete. {back ? "Get back in, then link up." : "Pick a username and you're linked."}</> : from.error || "Checking your invite."}</p>}
      {!back && !invite && <p>Choose a username to invite buddies, send challenges to each other's phones, and keep one shared score.</p>}
      <Field label="Username" hint={back ? undefined : "3 to 20 letters, numbers or underscores. Buddies will see it."} error={t.error && !back ? t.error : null}>{(id, d) => <input id={id} aria-describedby={d} value={name} maxLength={20} autoComplete="username" autoCapitalize="none" spellCheck={false} onChange={(e) => { setName(e.target.value); t.clear(); }} />}</Field>
      {back && <Field label="Recovery code" hint="The code you saved when you picked your username." error={t.error || null}>{(id, d) => <input id={id} aria-describedby={d} value={code} maxLength={40} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => { setCode(e.target.value); t.clear(); }} />}</Field>}
      <div className="row"><button type="submit" className="go" disabled={t.busy || !name.trim() || (back && !code.trim())}>{t.busy ? "One moment" : back ? "Get back in" : invite && from.name ? `Join ${from.name}` : "Claim username"}</button>
        <button type="button" className="textlink" onClick={() => { setBack(!back); t.clear(); }}>{back ? "Pick a new username" : "I already have one"}</button></div>
      {!back && <p className="hint">No email or password. Your username, buddies and shared challenges are stored on the Buddy Bets server. A team goes there only if you choose to share it. Screenshots stay on this device.</p>}
    </form>
  );
}

function Recovery({ code, onClose }: { code: string; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <Dialog title="Save your code" onClose={() => { if (saved) onClose(); else say("Save the code first, then check the box."); }}>
      <p>This recovery code is the only way back to your username if you switch phones or clear your browser. It won't be shown again.</p>
      <p className="recovery" aria-label="Recovery code">{code}</p>
      <div className="row"><button type="button" onClick={() => void copy(code, "Recovery code")}>Copy</button></div>
      <label className="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I saved it somewhere safe</label>
      <button type="button" className="go" disabled={!saved} onClick={onClose}>Continue</button>
    </Dialog>
  );
}

function Join({ code }: { code: string }) {
  const { invite, buddies, ready, me } = useSocial();
  const from = usePeek(code);
  const t = useTask();
  const own = code === invite || (!!from.name && from.name === me?.name);
  const already = !!from.name && buddies.some((b) => b.name === from.name);
  const text = own ? "That's your own invite link. Send it to a buddy." : already ? <>You're already linked with <b>{from.name}</b>.</> : from.name ? <><b>{from.name}</b> invited you to compete.</> : from.error || "Checking your invite.";
  return <section className="notice stack" aria-label="Invite"><p role="status">{text}</p>{t.error && <p className="err" role="alert">{t.error}</p>}
    <div className="row">{from.name && ready && !own && !already && <button type="button" className="go" disabled={t.busy} onClick={() => void t.run(async () => { say(`Linked with ${await joinBuddy(code)}`); })}>{t.busy ? "Linking" : "Link up"}</button>}<button type="button" onClick={dropInvite}>Dismiss</button></div></section>;
}

function Invite({ onClose }: { onClose: () => void }) {
  const { me, invite, asks, offline } = useSocial();
  const [name, setName] = useState("");
  const [sure, setSure] = useState(false);
  const t = useTask();
  const ask = useTask();
  const link = invite && !offline ? inviteLink(invite) : "";
  const can = "share" in navigator;
  const share = async () => {
    try { await navigator.share({ title: "Buddy Bets", text: `${me!.name} wants to compete with you on Buddy Bets.`, url: link }); } catch (e) { if ((e as Error).name !== "AbortError") await copy(link, "Invite link"); }
  };
  const outgoing = asks.filter((a) => a.mine);
  return (
    <Dialog title="Invite a buddy" onClose={onClose}>
      <Field label="Your invite link" hint="When your buddy opens it and picks a username, you're linked.">{(id, d) => <input id={id} aria-describedby={d} readOnly value={link || (offline ? "Offline" : "Getting your link")} onFocus={(e) => e.target.select()} />}</Field>
      <div className="row">{can && <button type="button" className="go" disabled={!link || t.busy} onClick={() => void share()}>Send invite</button>}<button type="button" className={can ? "" : "go"} disabled={!link || t.busy} onClick={() => void copy(link, "Invite link")}>Copy link</button>
        {!sure && <button type="button" className="textlink" disabled={!link} onClick={() => setSure(true)}>Replace invite link</button>}</div>
      {sure && <div className="notice stack"><p>The old link will stop working. Buddies you already have stay linked.</p>{t.error && <p className="err" role="alert">{t.error}</p>}<div className="row"><button type="button" className="danger" disabled={t.busy} onClick={() => void t.run(async () => { await newInvite(); setSure(false); say("Invite link replaced"); })}>Replace link</button><button type="button" onClick={() => setSure(false)}>Keep it</button></div></div>}
      <form className="asking-form" onSubmit={(e) => { e.preventDefault(); void ask.run(async () => { const n = name.trim(); if (!/^[A-Za-z0-9_]{3,20}$/.test(n)) throw new Error("Usernames are 3 to 20 letters, numbers or underscores."); const r = await askBuddy(n); setName(""); say(r.state === "linked" ? `Linked with ${r.name}` : `Request sent to ${r.name}`); if (r.state === "linked") onClose(); }); }}>
        <Field label="Or enter their username" error={ask.error || null}>{(id, d) => <input id={id} aria-describedby={d} value={name} maxLength={20} autoCapitalize="none" spellCheck={false} autoComplete="off" onChange={(e) => { setName(e.target.value); ask.clear(); }} />}</Field>
        <button type="submit" disabled={ask.busy || offline || !name.trim()}>{ask.busy ? "Sending" : "Send request"}</button></form>
      {outgoing.length > 0 && <p className="hint">Waiting for {outgoing.map((a) => a.name).join(", ")}</p>}
    </Dialog>
  );
}

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
const record = (h: HeadToHead): string => {
  const parts = [...(h.win || h.loss || h.push ? [many(h.win, "win", "wins"), many(h.loss, "loss", "losses")] : []), ...(h.push ? [many(h.push, "push", "pushes")] : []), ...(h.live ? [`${h.live} undecided`] : [])];
  return parts.join(", ") || "No results yet";
};

function Request({ a }: { a: Person }) {
  const t = useTask();
  const { offline } = useSocial();
  return <li><p><b>{a.name}</b> wants to connect.</p>{t.error && <p className="err" role="alert">{t.error}</p>}
    <div className="row"><button type="button" className="go" disabled={t.busy || offline} aria-label={`${t.error ? "Retry accepting" : "Accept"} ${a.name}`} onClick={() => void t.run(async () => { await answerBuddy(a.id, true); say(`Linked with ${a.name}`); })}>{t.error ? "Retry" : "Accept"}</button><button type="button" disabled={t.busy || offline} aria-label={`Decline ${a.name}`} onClick={() => void t.run(async () => { await answerBuddy(a.id, false); say("Request declined"); })}>Decline</button></div></li>;
}

function Linked({ onCode, onInvite }: { onCode: (c: string) => void; onInvite: () => void }) {
  const { me, buddies, asks, ready, offline, shared, features } = useSocial();
  const s = useApp();
  const [sheet, setSheet] = useState<"out" | "delete" | "code" | null>(null);
  const [drop, setDrop] = useState<Person | null>(null);
  const [rival, setRival] = useState<string | null>(null);
  const t = useTask();
  const incoming = asks.filter((a) => !a.mine);
  const outgoing = asks.filter((a) => a.mine);
  const waiting = s.challenges.filter(needsMe);
  const real = s.challenges.filter((c) => !c.demo);
  return (
    <>
      {t.error && <p className="err" role="alert">{t.error}</p>}
      <Clashes />
      <FirstShare />
      <AlertNudge />
      <div className="split-cols">
        <section aria-label="Linked buddies"><h2 className="under-rule">Linked buddies <small>{buddies.length}</small></h2>
          {!buddies.length && <div className="empty plain"><p>{ready || offline ? "Send an invite link or request a buddy by username." : "Checking for buddies."}</p>{ready && <button type="button" className="go" onClick={onInvite}>Invite buddy</button>}</div>}
          <ul className="roll">{buddies.map((b) => {
            const h = headToHead(real, b.id);
            return <li key={b.id}><div className="player"><span className="shield" aria-hidden="true">{b.name.slice(0, 2).toUpperCase()}</span><div><b>{b.name}</b><small>{record(h)}</small></div>
              <div className="points"><small className="kind">You / <span className="handle">{b.name}</span></small><b><i>{h.myPoints}</i> – {h.theirPoints}</b></div></div>
              <ShareLine b={b} />{rival === b.id && <RivalryDialog buddy={b} onClose={() => setRival(null)} />}
              <div className="row"><button type="button" className={shared.some((x) => x.owner === b.id) ? "" : "go"} onClick={() => { pickRecipient(b.id); go("matchups"); }}>Challenge {b.name}</button>{shared.some((x) => x.owner === b.id) && <button type="button" onClick={() => quickWith(b.id)}>Quick challenge</button>}{(h.win + h.loss + h.push + h.live > 0) && <button type="button" onClick={() => setRival(b.id)}>Rivalry</button>}<button type="button" className="textlink quiet" disabled={offline || t.busy} onClick={() => setDrop(b)} aria-label={`Unlink ${b.name}`}>Unlink</button></div></li>;
          })}</ul></section>
        <aside aria-label="Requests and offers">
          {waiting.length > 0 && <><h2 className="under-rule">Waiting on you <small>{waiting.length}</small></h2><ul className="roll"><li><p>{waiting.length === 1 ? `${shortNames(waiting[0].sideA)} against ${shortNames(waiting[0].sideB)}, from ${waiting[0].remote!.buddy}.` : `${waiting.length} challenges need your answer.`}</p><button type="button" className="go" onClick={() => { if (waiting.length === 1) openChallenge(waiting[0].id); go("challenges"); }}>{waiting.length === 1 ? "Open challenge" : "See challenges"}</button></li></ul></>}
          <h2 className="under-rule">Requests{incoming.length > 0 && <small>{incoming.length}</small>}</h2>
          {incoming.length ? <ul className="roll">{incoming.map((a) => <Request key={a.id} a={a} />)}</ul> : <p className="hint pad">{offline ? "Not available offline." : "No new requests."}</p>}
          {outgoing.length > 0 && <p className="hint pad">Waiting for {outgoing.map((a) => a.name).join(", ")}</p>}
        </aside>
      </div>
      <p className="hint">Buddies see your username, shared challenges and head-to-head record. {features.includes("sharing") ? "They see a team only if you share it with them, and only until you stop. Screenshots never leave this device." : "Rosters and screenshots stay on this device."}</p>
      <details className="why"><summary>Account</summary>
        <p>You're signed in as <b>{me!.name}</b>. These don't unlink anyone unless they say so.</p>
        <div className="row"><button type="button" disabled={offline} onClick={() => setSheet("code")}>New recovery code</button><button type="button" onClick={() => setSheet("out")}>Sign out</button><button type="button" className="danger" disabled={offline} onClick={() => setSheet("delete")}>Delete username</button></div></details>
      {drop && <Confirm title={`Unlink ${drop.name}?`} body="Team sharing ends both ways and unanswered offers are withdrawn. Accepted and finished challenges stay." action={`Unlink ${drop.name}`} onClose={() => setDrop(null)} onYes={() => void t.run(async () => { await unlinkBuddy(drop.id); say(`Unlinked ${drop.name}`); })} />}
      {sheet === "code" && <Confirm title="Make a new recovery code?" body="Your old code stops working." action="Make a new code" onClose={() => setSheet(null)} onYes={() => void t.run(async () => onCode(await newRecovery()))} />}
      {sheet === "out" && <Confirm title="Sign out?" body="You'll need your recovery code to get back in. If you don't have it, make a new one first." action="Sign out" onClose={() => setSheet(null)} onYes={() => void t.run(signOut)} />}
      {sheet === "delete" && <Confirm title="Delete your username?" body="This erases your username, buddies and every shared challenge from the server, for you and your buddies. It can't be undone." action="Delete username" onClose={() => setSheet(null)} onYes={() => void t.run(async () => { await deleteAccount(); say("Username deleted"); })} />}
    </>
  );
}

/* ---------- choosing who a challenge is for ---------- */

/** Who you're challenging, shown while you pick a matchup. */
export function RecipientBar() {
  const { recipient, buddies, pairing } = useSocial();
  if (pairing) return <div className="recipient" role="status"><span className="shield" aria-hidden="true">{pairing.to.name.slice(0, 2).toUpperCase()}</span><p>Week {pairing.week} of <b>{pairing.league}</b>, against <b>{pairing.to.name}</b></p><button type="button" className="textlink" onClick={() => pickPairing(null)}>Clear</button></div>;
  const b = buddies.find((x) => x.id === recipient);
  if (!b) return null;
  return <div className="recipient" role="status"><span className="shield" aria-hidden="true">{b.name.slice(0, 2).toUpperCase()}</span><p>Challenging <b>{b.name}</b></p>{buddies.length > 1 && <label className="mini"><span className="sr">Change buddy</span><select value={b.id} onChange={(e) => pickRecipient(e.target.value)}>{buddies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}<button type="button" className="textlink" onClick={() => pickRecipient(null)}>Clear</button></div>;
}

/** Your side unless told otherwise: the one with players from your own roster. */
export const guessSide = (s: AppState, me: string | undefined, c: { nameA: string; nameB: string; sideB: { id: string }[] }): "A" | "B" =>
  c.nameB === me || (c.nameA !== me && !!s.rosters.find((r) => r.id === s.rosterA)?.slots.some((x) => x.playerId === c.sideB[0]?.id)) ? "B" : "A";

export function SendTo({ sideA, sideB, side, onSide, empty }: { sideA: Parameters<typeof shortNames>[0]; sideB: Parameters<typeof shortNames>[0]; side: "A" | "B"; onSide: (s: "A" | "B") => void; /** What to offer when nobody is linked. */ empty: ReactNode }) {
  const { me, buddies, recipient } = useSocial();
  if (!canLink) return null;
  if (!me || !buddies.length) return <section className="notice"><p>{me ? "Link a buddy and this goes straight to their phone." : "Pick a username to send this to a buddy's phone and keep one shared score."}</p>{empty}</section>;
  return (
    <section className="sendto" aria-label="Send to a buddy">
      <Field label="Send to">{(id) => <select id={id} value={recipient ?? ""} onChange={(e) => pickRecipient(e.target.value || null)}><option value="">Nobody yet</option>{buddies.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>
      {recipient && <div className="field"><b>Your side</b><Seg label="Your side" value={side} options={[["A", `A, ${shortNames(sideA)}`], ["B", `B, ${shortNames(sideB)}`]]} onPick={onSide} /></div>}
    </section>
  );
}

/** Top of the share sheet for a challenge already saved on this device. */
export function SendToBuddy({ c, onSent }: { c: Challenge; onSent: (id: string) => void }) {
  const { me, buddies, recipient, offline } = useSocial();
  const s = useApp();
  const [side, setSide] = useState(() => guessSide(s, me?.name, c));
  const t = useTask();
  useEffect(() => { void sync().catch(() => {}); }, []);
  const to = buddies.find((b) => b.id === recipient);
  return (
    <>
      <SendTo sideA={c.sideA} sideB={c.sideB} side={side} onSide={setSide} empty={<button type="button" className="go" onClick={() => { comeBackTo(c.id); go("buddies"); }}>{me ? "Invite buddy" : "Set up a username"}</button>} />
      {t.error && <p className="err" role="alert">{t.error}</p>}
      {offline && me && <p className="caution">You're offline. This stays saved here until you can send it.</p>}
      {to && <button type="button" className="go big-go handle" disabled={t.busy || offline} onClick={() => void t.run(async () => { const id = await sendTo(c, to, side); say(`Sent to ${to.name}`); onSent(id); })}>{t.busy ? "Sending" : `Send to ${to.name}`}</button>}
    </>
  );
}
