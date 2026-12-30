import { useState } from "react";
import { isBench, type Roster } from "../domain/types.ts";
import { askForTeam, ignoreAsk, type Person, pickRecipient, type Scope, sawChange, settleClash, shareTeam, type SharedTeam, stopSharing, useSocial } from "../net/social.ts";
import { say, update, useApp } from "../state/store.ts";
import { Dialog, Field, go, when } from "./bits.tsx";
import { sessionStart } from "./Board.tsx";
import { useTask } from "./Buddies.tsx";

/** The last teams compared with each buddy, so it's asked only once. */
const PAIRS = "buddy-bets.pairs";
const pairs = (): Record<string, { mine: string; theirs: string }> => { try { return JSON.parse(localStorage.getItem(PAIRS) ?? "{}") as Record<string, { mine: string; theirs: string }>; } catch { return {}; } };
export function rememberPair(buddy: string, mine: string, theirs: string): void { try { localStorage.setItem(PAIRS, JSON.stringify({ ...pairs(), [buddy]: { mine, theirs } })); } catch { /* asked again next time */ } }

/** Both teams on the board, with the buddy picked. Returns false when there's a choice to make first. */
export function compareWith(buddy: string, theirs: SharedTeam[], own: Roster[], pick?: { mine?: string; theirs?: string }): boolean {
  const last = pairs()[buddy];
  const t = theirs.find((x) => x.key === (pick?.theirs ?? last?.theirs)) ?? (theirs.length === 1 ? theirs[0] : null);
  const m = own.find((x) => x.id === (pick?.mine ?? last?.mine)) ?? (own.length === 1 ? own[0] : null);
  if (!t || (own.length && !m)) return false;
  if (m) rememberPair(buddy, m.id, t.key);
  update((s) => ({ ...s, rosterA: m?.id ?? null, rosterB: t.key, week: Math.max(s.week, 1) }));
  sawChange(t.key);
  pickRecipient(buddy);
  go("matchups");
  return true;
}
const addMine = () => { sessionStart("mine", "buddies"); go("rosters"); };

export function ShareDialog({ buddy, roster, onClose }: { buddy: Person | null; roster?: Roster; onClose: () => void }) {
  const s = useApp();
  const { buddies, shares, offline } = useSocial();
  const own = s.rosters.filter((r) => !r.demo);
  const [who, setWho] = useState(buddy?.id ?? "");
  const [id, setId] = useState(roster?.id ?? (own.length === 1 ? own[0].id : ""));
  const now = shares.find((x) => x.roster === id && x.buddy === who);
  const [scope, setScope] = useState<Scope>(now?.scope ?? "starters");
  const t = useTask();
  const r = own.find((x) => x.id === id);
  const b = buddies.find((x) => x.id === who);
  const list = (r?.slots ?? []).filter((x) => s.players[x.playerId] && (scope === "bench" || !isBench(x.slot)));
  return (
    <Dialog title={b ? `Share a team with ${b.name}` : "Share a team"} onClose={onClose}>
      {!buddy && <Field label="Share with">{(f) => <select id={f} value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose a buddy</option>{buddies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>}
      {!own.length ? <><p>Add your team once and buddies you choose will see it here, with no uploading for you.</p><button type="button" className="go" onClick={() => { onClose(); addMine(); }}>Add my team</button></> : <>
        {!roster && <Field label="Team">{(f) => <select id={f} value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose a team</option>{own.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>}
        <fieldset className="choices"><legend>What to share</legend>
          <label className="check"><input type="radio" name="scope" checked={scope === "starters"} onChange={() => setScope("starters")} />Starters only</label>
          <label className="check"><input type="radio" name="scope" checked={scope === "bench"} onChange={() => setScope("bench")} />Include bench</label></fieldset>
        {r && <div className="preview"><b>{r.name}</b><small>{list.length} player{list.length === 1 ? "" : "s"}, week {r.week}</small><ul>{list.map((x) => <li key={x.playerId}><small className="kind">{x.slot}</small> {s.players[x.playerId].name}, {s.players[x.playerId].team || s.players[x.playerId].position}</li>)}</ul></div>}
        {b && <p>{b.name} will see your team name, {scope === "bench" ? "every player" : "starting players"}, lineup slots and future lineup changes until you stop sharing.</p>}
        <p className="hint">This much is kept on the Buddy Bets server while you share it, and erased when you stop. Screenshots, your own projections and your league stay on this device.</p>
        {t.error && <p className="err" role="alert">{t.error}</p>}
        <div className="row"><button type="button" className="go" disabled={t.busy || offline || !b || !r || !list.length} onClick={() => void t.run(async () => { await shareTeam(r!, b!.id, scope); say(`${b!.name} can see ${r!.name}`); onClose(); })}>{t.busy ? "Sharing" : b ? `Share with ${b.name}` : "Share"}</button><button type="button" onClick={onClose}>Keep private</button></div></>}
    </Dialog>
  );
}

/** One buddy's row: what's shared each way, and the single most useful next step. */
export function ShareLine({ b }: { b: Person }) {
  const s = useApp();
  const { shares, shared, wants, offline, features, changed } = useSocial();
  const [open, setOpen] = useState<"" | "share" | "manage">("");
  const [pick, setPick] = useState(false);
  const t = useTask();
  if (!features.includes("sharing")) return null;
  const own = s.rosters.filter((r) => !r.demo);
  const mine = shares.filter((x) => x.buddy === b.id);
  const theirs = shared.filter((x) => x.owner === b.id);
  const wanted = wants.some((w) => !w.mine && w.id === b.id);
  const asked = wants.some((w) => w.mine && w.id === b.id);
  const names = mine.map((x) => own.find((r) => r.id === x.roster)?.name ?? "a team from your other device");
  return (
    <div className="shareline">
      {theirs.length > 0 ? <p>{theirs.map((x) => `${x.name} (${x.scope === "bench" ? "with bench" : "starters"})`).join(", ")}, updated {when(new Date(Math.max(...theirs.map((x) => x.updated))).toISOString())}{theirs.some((x) => changed.includes(x.key)) && <b className="fresh"> New lineup</b>}</p>
        : <p>{mine.length ? `Waiting for ${b.name} to share a team.` : `${b.name} hasn't shared a team.`}</p>}
      <p className="hint">{mine.length ? `${b.name} sees ${names.join(" and ")}.` : `${b.name} can't see your teams.`}</p>
      {wanted && !mine.length && <p className="caution">{b.name} asked to see your team.</p>}
      {t.error && <p className="err" role="alert">{t.error}</p>}
      <div className="row">
        {theirs.length > 0 && <button type="button" className="go" onClick={() => { if (!compareWith(b.id, theirs, own)) setPick(true); }}>Compare teams</button>}
        <button type="button" disabled={offline} onClick={() => setOpen(mine.length ? "manage" : "share")}>{!own.length ? "Add my team" : mine.length ? "Manage sharing" : "Share my team"}</button>
        {!theirs.length && !asked && <button type="button" disabled={offline || t.busy} onClick={() => void t.run(async () => { await askForTeam(b.id); say(`Asked ${b.name}`); })}>Request team</button>}
        {!theirs.length && asked && <span className="hint">Asked</span>}
        {wanted && !mine.length && <button type="button" className="textlink" disabled={offline || t.busy} onClick={() => void t.run(() => ignoreAsk(b.id))}>Ignore</button>}
      </div>
      {open === "manage" && <Manage title={`Sharing with ${b.name}`} buddy={b} onClose={() => setOpen("")} />}
      {open === "share" && <ShareDialog buddy={b} onClose={() => setOpen("")} />}
      {pick && <PickTeams b={b} theirs={theirs} own={own} onClose={() => setPick(false)} />}
    </div>
  );
}

function PickTeams({ b, theirs, own, onClose }: { b: Person; theirs: SharedTeam[]; own: Roster[]; onClose: () => void }) {
  const [mine, setMine] = useState(own[0]?.id ?? "");
  const [other, setOther] = useState(theirs[0].key);
  return <Dialog title="Choose the teams" onClose={onClose}><p>You're only asked once. Change either one later on Matchups.</p>
    {own.length > 0 && <Field label="Your team">{(f) => <select id={f} value={mine} onChange={(e) => setMine(e.target.value)}>{own.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>}
    <Field label={`${b.name}'s team`}>{(f) => <select id={f} value={other} onChange={(e) => setOther(e.target.value)}>{theirs.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select>}</Field>
    <button type="button" className="go" onClick={() => { compareWith(b.id, theirs, own, { mine, theirs: other }); onClose(); }}>Compare teams</button></Dialog>;
}

/** Every grant for one buddy or one team, each with its own off switch. */
export function Manage({ title, buddy, roster, onClose }: { title: string; buddy?: Person; roster?: Roster; onClose: () => void }) {
  const s = useApp();
  const { shares, buddies, offline } = useSocial();
  const [add, setAdd] = useState(false);
  const t = useTask();
  const list = shares.filter((x) => (!buddy || x.buddy === buddy.id) && (!roster || x.roster === roster.id));
  if (add) return <ShareDialog buddy={buddy ?? null} roster={roster} onClose={onClose} />;
  return (
    <Dialog title={title} onClose={onClose}>
      {!list.length && <p>Nobody can see {roster ? roster.name : "your teams"}.</p>}
      {t.error && <p className="err" role="alert">{t.error}</p>}
      <ul className="ruled">{list.map((x) => { const r = s.rosters.find((y) => y.id === x.roster); const who = buddies.find((y) => y.id === x.buddy)?.name ?? "A buddy"; const label = buddy ? r?.name ?? "A team from your other device" : who; return (
        <li key={`${x.buddy}${x.roster}`} className="grant"><span className="who"><b>{label}</b><small>{x.updated ? `Last sent ${when(new Date(x.updated).toISOString())}` : "Not sent yet"}</small></span>
          <label className="mini"><span className="sr">What {who} sees</span><select value={x.scope} disabled={!r || offline || t.busy} onChange={(e) => void t.run(async () => { await shareTeam(r!, x.buddy, e.target.value as Scope); say("Sharing updated"); })}><option value="starters">Starters</option><option value="bench">With bench</option></select></label>
          <button type="button" className="danger" disabled={offline || t.busy} aria-label={`Stop sharing ${label}`} onClick={() => void t.run(async () => { await stopSharing(x.roster, x.buddy); say(`Stopped sharing with ${who}`); })}>Stop</button></li>); })}</ul>
      <button type="button" onClick={() => setAdd(true)}>{buddy ? "Share another team" : "Share with a buddy"}</button>
      <p className="hint">Stopping takes effect on the server right away. A buddy's phone that's offline can still show what it already had until it reconnects. Challenges you've both accepted keep their terms.</p>
    </Dialog>
  );
}

/** Two devices changed the same shared team. */
export function Clashes() {
  const s = useApp();
  const { clash } = useSocial();
  const t = useTask();
  return <>{clash.map((id) => { const r = s.rosters.find((x) => x.id === id); return r && <div key={id} className="notice stack" role="alert"><p><b>{r.name}</b> was also changed on another device. Which lineup should buddies see?</p>{t.error && <p className="err">{t.error}</p>}<div className="row"><button type="button" disabled={t.busy} onClick={() => void t.run(() => settleClash(id, "here"))}>This device's</button><button type="button" disabled={t.busy} onClick={() => void t.run(() => settleClash(id, "there"))}>The other one</button></div></div>; })}</>;
}

/** After linking: one clear offer, made once per buddy. */
export function FirstShare() {
  const s = useApp();
  const { buddies, shares, features, ready } = useSocial();
  const KEY = "buddy-bets.asked";
  const [done, setDone] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]; } catch { return []; } });
  const [open, setOpen] = useState(false);
  const b = buddies.find((x) => !done.includes(x.id) && !shares.some((y) => y.buddy === x.id));
  if (!ready || !features.includes("sharing") || !b) return null;
  const later = () => { const n = [...done, b.id]; setDone(n); try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* asked again next visit */ } };
  const has = s.rosters.some((r) => !r.demo);
  return <section className="notice stack" aria-label="Share a team"><p><b>{has ? `Share a team with ${b.name}?` : `Add your team to play ${b.name}`}</b> {has ? "You upload once, and your lineup changes reach them by themselves." : "You only do this once. You choose who sees it."}</p>
    <div className="row"><button type="button" className="go" onClick={() => (has ? setOpen(true) : addMine())}>{has ? "Choose what to share" : "Add my team"}</button><button type="button" onClick={later}>Later</button></div>
    {open && <ShareDialog buddy={b} onClose={() => { setOpen(false); later(); }} />}</section>;
}
