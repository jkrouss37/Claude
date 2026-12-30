import { useEffect, useState } from "react";
import { type Prefs, savePrefs, seeInbox, sync, useSocial } from "../net/social.ts";
import { type PushState, pushState, turnOff, turnOn } from "../net/push.ts";
import { getState, say } from "../state/store.ts";
import { go, when } from "./bits.tsx";
import { useTask } from "./Buddies.tsx";
import { openChallenge } from "./Challenges.tsx";
import { Empty } from "./Board.tsx";

/** Open a challenge named by an alert, after checking it's still yours to see. */
export async function openBet(bet: string, pushed = false): Promise<void> {
  await sync().catch(() => {});
  const id = `net-${bet}`;
  if (!getState().challenges.some((c) => c.id === id)) { go("inbox"); say("That challenge isn't available anymore"); return; }
  openChallenge(id);
  go("challenges");
  if (pushed) await seeInbox(undefined, true);
}
/** Opened from an alert? */
export function takeAlert(): boolean {
  const m = /^#challenge-([a-z0-9]{16})$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, "", "#challenges");
  void openBet(m[1], true);
  return true;
}

export function Inbox() {
  const { me, inbox, unread, offline, features } = useSocial();
  if (!me || !features.length) return <><h1>Inbox</h1><Empty title="Nothing here yet" body="Challenges from buddies and finished results show up here once you've picked a username." action="Buddies" onGo={() => go("buddies")} /></>;
  return (
    <>
      <div className="title-row"><h1>Inbox</h1>{unread > 0 && <button type="button" onClick={() => void seeInbox()}>Mark all read</button>}</div>
      {offline && <p className="caution">You're offline. This is what was here last time.</p>}
      {!inbox.length ? <p>No news yet. Offers, answers and results will show up here.</p>
        : <ul className="ruled">{inbox.map((i) => <li key={i.id}><button type="button" className={`rowlink ${i.seen ? "" : "unread"}`} onClick={() => { void seeInbox(i.id); void openBet(i.bet); }}><span className="who"><b>{i.title}</b><small>{when(new Date(i.at).toISOString())}{i.seen ? "" : ", new"}</small></span><span className="act">Open</span></button></li>)}</ul>}
      <Alerts />
    </>
  );
}

const WHAT = [["sent", "A buddy sends you a challenge"], ["accepted", "Your challenge is accepted"], ["completed", "A result is ready"], ["corrected", "A result changes"]] as const;
const zone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export function Alerts() {
  const { prefs, pushKey, offline, features } = useSocial();
  const [state, setState] = useState<PushState | null>(null);
  const t = useTask();
  useEffect(() => { void pushState().then(setState); }, []);
  if (!features.includes("push") || !pushKey || !prefs || !state) return null;
  const save = (p: Partial<Prefs>) => void t.run(() => savePrefs({ ...prefs, ...p }));
  return (
    <section className="finish" aria-label="Alerts"><h2>Alerts on this device</h2>
      {state === "unsupported" && <p>This browser can't show alerts. Everything still arrives in this inbox.</p>}
      {state === "blocked" && <p>Alerts are blocked for this site. Allow them in your browser's site settings, then come back.</p>}
      {state === "install" && <><p>On iPhone and iPad, alerts need Buddy Bets on your Home Screen:</p><ol className="steps"><li>Open this site in Safari.</li><li>Tap Share, then Add to Home Screen.</li><li>Open Buddy Bets from its icon and come back to Inbox.</li></ol></>}
      {state === "off" && <p>Hear about new offers and results when Buddy Bets is closed. Your browser will ask once you tap this.</p>}
      {t.error && <p className="err" role="alert">{t.error}</p>}
      {state === "off" && <div className="row"><button type="button" className="go" disabled={t.busy || offline} onClick={() => void t.run(async () => { await turnOn(); setState("on"); say("Alerts are on"); })}>Enable challenge alerts</button></div>}
      {state === "on" && <>
        {WHAT.map(([k, label]) => <label key={k} className="check"><input type="checkbox" checked={prefs.on[k]} disabled={t.busy} onChange={(e) => save({ on: { ...prefs.on, [k]: e.target.checked } })} />{label}</label>)}
        <label className="check"><input type="checkbox" checked={prefs.hidden} disabled={t.busy} onChange={(e) => save({ hidden: e.target.checked })} />Hide details on the lock screen</label>
        <label className="check"><input type="checkbox" checked={!!prefs.quiet} disabled={t.busy} onChange={(e) => save({ quiet: e.target.checked ? { from: "22:00", to: "08:00", tz: zone() } : null })} />Quiet hours</label>
        {prefs.quiet && <div className="row"><label className="mini"><span>From</span><input type="time" value={prefs.quiet.from} onChange={(e) => e.target.value && save({ quiet: { ...prefs.quiet!, from: e.target.value, tz: zone() } })} /></label><label className="mini"><span>to</span><input type="time" value={prefs.quiet.to} onChange={(e) => e.target.value && save({ quiet: { ...prefs.quiet!, to: e.target.value, tz: zone() } })} /></label></div>}
        <div className="row"><button type="button" disabled={t.busy} onClick={() => void t.run(async () => { await turnOff(); setState("off"); say("Alerts are off"); })}>Turn off alerts here</button></div></>}
    </section>
  );
}
/** Offered once, after someone has linked with a buddy. */
export function AlertNudge() {
  const { buddies, features, pushKey } = useSocial();
  const KEY = "buddy-bets.alerts-asked";
  const [show, setShow] = useState(false);
  useEffect(() => { let seen = false; try { seen = !!localStorage.getItem(KEY); } catch { seen = true; } if (!seen) void pushState().then((s) => setShow(s === "off" || s === "install")); }, []);
  if (!show || !buddies.length || !pushKey || !features.includes("push")) return null;
  const done = () => { try { localStorage.setItem(KEY, "1"); } catch { /* may be offered again */ } setShow(false); };
  return <section className="notice stack" aria-label="Alerts"><p>Want to know when {buddies.length === 1 ? buddies[0].name : "a buddy"} sends you a challenge, even with Buddy Bets closed?</p><div className="row"><button type="button" onClick={() => { done(); go("inbox"); }}>Set up alerts</button><button type="button" className="textlink" onClick={done}>Not now</button></div></section>;
}
