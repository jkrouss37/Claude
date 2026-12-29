import { useEffect, useState } from "react";
import { needsMe } from "../domain/remote.ts";
import { headToHead } from "../domain/results.ts";
import type { Challenge } from "../domain/types.ts";
import { answerBuddy, askBuddy, canLink, deleteAccount, dropInvite, inviteLink, joinBuddy, newInvite, newRecovery, peek, type Person, recover, sendTo, signOut, signUp, sync, unlinkBuddy, useSocial } from "../net/social.ts";
import { sideText } from "../domain/challenge.ts";
import { say, useApp } from "../state/store.ts";
import { Confirm, copy, Dialog, Face, Field, go, Seg } from "./bits.tsx";
import { openChallenge } from "./Challenges.tsx";

/** Run something slow once at a time, and say what went wrong. */
export function useTask(): { busy: boolean; error: string; run: (f: () => Promise<unknown>) => Promise<boolean>; clear: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return { busy, error, clear: () => setError(""), run: async (f) => { if (busy) return false; setBusy(true); setError(""); try { await f(); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(false); } } };
}

export function Buddies() {
  const { me, joining, problem } = useSocial();
  const [code, setCode] = useState<string | null>(null);
  if (!canLink) return <><h1>Buddies</h1><p>Linking needs the website. This saved copy can't do it.</p></>;
  return (
    <>
      <h1>{me ? "Buddies" : "Compete with a buddy"}</h1>
      {problem && <p className="notice" role="alert">{problem}</p>}
      {joining && me && <Join code={joining} />}
      {me ? <Linked onCode={setCode} /> : <SignUp invite={joining} onCode={setCode} />}
      {code && <Recovery code={code} onClose={() => setCode(null)} />}
    </>
  );
}

function usePeek(code: string | null): { name: string; error: string } {
  const [r, setR] = useState({ name: "", error: "" });
  useEffect(() => { if (!code) return undefined; let on = true; peek(code).then((x) => { if (on) setR({ name: x.name, error: "" }); }).catch((e: Error) => { if (on) setR({ name: "", error: e.message }); }); return () => { on = false; }; }, [code]);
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
    onCode(await signUp(name, invite && from.name ? invite : null));
  });
  return (
    <form className="set plain" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {invite && <p className="notice">{from.name ? <><b>{from.name}</b> wants to compete with you. Pick a username and you're linked.</> : from.error || "Checking your invite."}</p>}
      {!back && !invite && <p>Pick a username, send your buddy a link, and challenges go straight to each other's phones. You'll share one running score.</p>}
      <Field label="Username" hint={back ? undefined : "3 to 20 letters, numbers or underscores. Buddies will see it."}>{(id, d) => <input id={id} aria-describedby={d} value={name} maxLength={20} autoComplete="username" spellCheck={false} onChange={(e) => setName(e.target.value)} />}</Field>
      {back && <Field label="Recovery code" hint="The code you saved when you picked your username.">{(id, d) => <input id={id} aria-describedby={d} value={code} maxLength={40} autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value)} />}</Field>}
      {t.error && <p className="err" role="alert">{t.error}</p>}
      <div className="row"><button type="submit" className="go" disabled={t.busy || !name.trim() || (back && !code.trim())}>{t.busy ? "One moment" : back ? "Get back in" : invite && from.name ? `Join ${from.name}` : "Claim username"}</button>
        <button type="button" className="ghost" onClick={() => { setBack(!back); t.clear(); }}>{back ? "Pick a new username" : "I already have one"}</button></div>
      {!back && <p className="hint">No email or password. Your username, buddies and shared challenges are stored on the Buddy Bets server. Rosters and screenshots stay on this device.</p>}
    </form>
  );
}

function Recovery({ code, onClose }: { code: string; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <Dialog title="Save your recovery code" onClose={() => { if (saved) onClose(); else say("Save the code first, then check the box."); }}>
      <p>This is the only way back to your username if you switch phones or clear your browser. It won't be shown again.</p>
      <p className="recovery" aria-label="Recovery code">{code}</p>
      <div className="row"><button type="button" onClick={() => void copy(code, "Recovery code")}>Copy</button></div>
      <label className="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I saved it somewhere safe</label>
      <div className="row end"><button type="button" className="go" disabled={!saved} onClick={onClose}>Done</button></div>
    </Dialog>
  );
}

function Join({ code }: { code: string }) {
  const from = usePeek(code);
  const t = useTask();
  return <section className="notice stack" role="status"><p>{from.name ? <><b>{from.name}</b> wants to compete with you.</> : from.error || "Checking your invite."}</p>{t.error && <p className="err">{t.error}</p>}
    <div className="row">{from.name && <button type="button" className="go" disabled={t.busy} onClick={() => void t.run(async () => { say(`You're linked with ${await joinBuddy(code)}`); })}>Link up</button>}<button type="button" onClick={dropInvite}>Not now</button></div></section>;
}

function Linked({ onCode }: { onCode: (c: string) => void }) {
  const { me, invite, buddies, asks, ready } = useSocial();
  const s = useApp();
  const [name, setName] = useState("");
  const [sheet, setSheet] = useState<"out" | "delete" | "reset" | "code" | null>(null);
  const [drop, setDrop] = useState<Person | null>(null);
  const t = useTask();
  const link = invite ? inviteLink(invite) : "";
  const share = async () => {
    const text = `${me!.name} wants to compete with you on Buddy Bets.`;
    try { await navigator.share({ title: "Buddy Bets", text, url: link }); } catch (e) { if ((e as Error).name !== "AbortError") await copy(link, "Invite link"); }
  };
  const incoming = asks.filter((a) => !a.mine);
  const outgoing = asks.filter((a) => a.mine);
  const waiting = s.challenges.filter(needsMe);
  return (
    <>
      <p>You're <b>{me!.name}</b>.{!ready && " Checking for news."}</p>
      {t.error && <p className="err" role="alert">{t.error}</p>}
      {waiting.length > 0 && <section className="notice stack"><p><b>{waiting.length} challenge{waiting.length > 1 ? "s" : ""}</b> waiting on you.</p><div className="row"><button type="button" className="go" onClick={() => { if (waiting.length === 1) openChallenge(waiting[0].id); go("challenges"); }}>{waiting.length === 1 ? "Open it" : "See them"}</button></div></section>}
      {incoming.map((a) => <section key={a.id} className="notice stack"><p><b>{a.name}</b> wants to be your buddy.</p><div className="row"><button type="button" className="go" disabled={t.busy} onClick={() => void t.run(async () => { await answerBuddy(a.id, true); say(`You're linked with ${a.name}`); })}>Accept {a.name}</button><button type="button" disabled={t.busy} onClick={() => void t.run(() => answerBuddy(a.id, false))}>No thanks</button></div></section>)}
      {buddies.length > 0 && <ul className="rosters">{buddies.map((b) => {
        const h = headToHead(s.challenges.filter((c) => !c.demo), b.id);
        return <li key={b.id} className="card"><div className="card-top"><h2>{b.name}</h2><span className="tag">{h.live ? `${h.live} in play` : "None in play"}</span></div>
          <div className="prices"><div className="price a"><small className="nm">{me!.name}</small><b className="odds">{h.myPoints}</b></div><div className="price b"><small className="nm">{b.name}</small><b className="odds">{h.theirPoints}</b></div></div>
          <p className="meta">You're {h.win} and {h.loss}{h.push ? ` with ${h.push} push${h.push > 1 ? "es" : ""}` : ""} against {b.name}.</p>
          <div className="row"><button type="button" className="go" onClick={() => go("matchups")} aria-label={`Challenge ${b.name}`}>Challenge</button><button type="button" onClick={() => setDrop(b)} aria-label={`Unlink ${b.name}`}>Unlink</button></div></li>;
      })}</ul>}
      <section className="set"><h2>{buddies.length ? "Add another buddy" : "Invite your buddy"}</h2>
        <p>Send this link. When your buddy opens it and picks a username, you're linked.</p>
        <Field label="Your invite link">{(id) => <input id={id} readOnly value={link || "Loading"} onFocus={(e) => e.target.select()} />}</Field>
        <div className="row">{"share" in navigator && <button type="button" className="go" disabled={!link} onClick={() => void share()}>Send invite</button>}<button type="button" className={"share" in navigator ? "" : "go"} disabled={!link} onClick={() => void copy(link, "Invite link")}>Copy link</button></div>
        <form className="edit-rows single asking" onSubmit={(e) => { e.preventDefault(); void t.run(async () => { const r = await askBuddy(name); setName(""); say(r.state === "linked" ? `You're linked with ${r.name}` : `Request sent to ${r.name}`); }); }}><input aria-label="Buddy's username" placeholder="Or type a username" value={name} maxLength={20} spellCheck={false} autoComplete="off" onChange={(e) => setName(e.target.value)} /><button type="submit" disabled={t.busy || !name.trim()}>Send request</button></form>
        {outgoing.length > 0 && <p className="hint">Waiting on {outgoing.map((a) => a.name).join(", ")}.</p>}</section>
      <details className="why"><summary>Your username</summary>
        <p className="hint">Buddies can see your username, your record against them, and challenges you share. Rosters and screenshots stay on this device.</p>
        <div className="row"><button type="button" onClick={() => setSheet("reset")}>Replace invite link</button><button type="button" onClick={() => setSheet("code")}>New recovery code</button><button type="button" onClick={() => setSheet("out")}>Sign out</button><button type="button" className="danger" onClick={() => setSheet("delete")}>Delete username</button></div></details>
      {drop && <Confirm title={`Unlink ${drop.name}?`} body="Offers nobody has answered are taken back. Accepted and finished challenges stay." action="Unlink" onClose={() => setDrop(null)} onYes={() => void t.run(() => unlinkBuddy(drop.id))} />}
      {sheet === "reset" && <Confirm title="Replace your invite link?" body="The old link stops working. Buddies you already have stay linked." action="Replace link" onClose={() => setSheet(null)} onYes={() => void t.run(newInvite)} />}
      {sheet === "code" && <Confirm title="Make a new recovery code?" body="Your old code stops working." action="Make a new code" onClose={() => setSheet(null)} onYes={() => void t.run(async () => onCode(await newRecovery()))} />}
      {sheet === "out" && <Confirm title="Sign out?" body="You'll need your recovery code to get back in. If you don't have it, make a new one first." action="Sign out" onClose={() => setSheet(null)} onYes={() => void t.run(signOut)} />}
      {sheet === "delete" && <Confirm title="Delete your username?" body="This erases your username, buddies and every shared challenge from the server, for you and your buddies. It can't be undone." action="Delete username" onClose={() => setSheet(null)} onYes={() => void t.run(async () => { await deleteAccount(); say("Username deleted"); })} />}
    </>
  );
}

/** The top of the share sheet: hand a challenge straight to a buddy. */
export function SendToBuddy({ c, onSent }: { c: Challenge; onSent: (id: string) => void }) {
  const { me, buddies } = useSocial();
  const s = useApp();
  const mineFirst = s.rosters.find((r) => r.id === s.rosterA);
  const guess = c.nameB === me?.name || (c.nameA !== me?.name && !!mineFirst?.slots.some((x) => x.playerId === c.sideB[0]?.id)) ? "B" : "A";
  const [side, setSide] = useState<"A" | "B">(guess);
  const t = useTask();
  useEffect(() => { void sync().catch(() => {}); }, []);
  if (!canLink) return null;
  if (!me || !buddies.length) return <section className="notice stack"><p>{me ? "Link a buddy and this goes straight to his phone." : "Pick a username to send this straight to your buddy's phone and keep one shared score."}</p><div className="row"><button type="button" className="go" onClick={() => go("buddies")}>{me ? "Invite a buddy" : "Set up a username"}</button></div></section>;
  return (
    <section className="stack">
      <Field label="Your side">{() => <Seg label="Your side" value={side} options={[["A", sideText(c.sideA)], ["B", sideText(c.sideB)]]} onPick={setSide} />}</Field>
      {t.error && <p className="err" role="alert">{t.error}</p>}
      {buddies.map((b) => <button type="button" key={b.id} className="go buddy" disabled={t.busy} onClick={() => void t.run(async () => { const id = await sendTo(c, b, side); say(`Sent to ${b.name}`); onSent(id); })}><Face name={b.name} />Send to {b.name}</button>)}
    </section>
  );
}
