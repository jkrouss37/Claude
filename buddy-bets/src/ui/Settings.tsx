import { useState } from "react";
import { exportBackup, parseBackup } from "../domain/persist.ts";
import { defaultCustom, PRESETS, type ScoringRule, scoringError } from "../domain/scoring.ts";
import { type Component, COMPONENTS, COMPONENT_IDS } from "../domain/stats.ts";
import { type AppState, defaultSettings } from "../domain/types.ts";
import { parseDec, toNum } from "../engine/decimal.ts";
import { MODEL_VERSION } from "../engine/price.ts";
import { forget } from "../net/social.ts";
import { eraseAll, recoveredCopy, say, update, useApp } from "../state/store.ts";
import { Confirm, Dialog, Field, FileButton, Icon, Seg, TextOut } from "./bits.tsx";

const COMPS = COMPONENT_IDS.filter((c) => c !== "longRec" && c !== "longRush");

export function SettingsView() {
  const s = useApp();
  const v = s.settings;
  const [erase, setErase] = useState(false);
  const [backup, setBackup] = useState(false);
  const [pending, setPending] = useState<AppState | null>(null);
  const set = (p: Partial<AppState["settings"]>) => update((x) => ({ ...x, settings: { ...x.settings, ...p } }));
  const slide = (k: keyof typeof v.correlations, label: string, hint: string) => <Field label={`${label}: ${v.correlations[k].toFixed(2)}`} hint={hint}>{(id, d) => <input id={id} aria-describedby={d} type="range" min={-0.9} max={0.9} step={0.05} value={v.correlations[k]} onChange={(e) => set({ correlations: { ...v.correlations, [k]: Number(e.target.value) } })} />}</Field>;
  const old = recoveredCopy();
  return (
    <>
      <h1>Settings</h1>
      <section className="set"><h2>You</h2><div className="grid2"><Field label="Your name">{(id) => <input id={id} value={v.name} maxLength={40} onChange={(e) => set({ name: e.target.value || " " })} />}</Field>
        <Field label="Season">{(id) => <input id={id} type="number" min={2000} max={2100} value={s.season} onChange={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= 2000 && n <= 2100) update((x) => ({ ...x, season: n })); }} />}</Field></div></section>
      <section className="set"><h2>Odds</h2><Seg label="Odds format" value={v.odds} options={[["american", "American"], ["decimal", "Decimal"]]} onPick={(o) => set({ odds: o })} />
        <Field label={`Illustrative margin: ${v.overround}%`} hint="Shows a second price with a house-style margin added. For curiosity only. The fair odds never change.">{(id, d) => <input id={id} aria-describedby={d} type="range" min={0} max={15} step={0.5} value={v.overround} onChange={(e) => set({ overround: Number(e.target.value) })} />}</Field></section>
      <Scoring key={JSON.stringify(v.customScoring)} rule={v.customScoring} onSave={(r) => { set({ customScoring: r }); say("Scoring saved"); }} />
      <section className="set"><h2>Model assumptions</h2><p>Players in the same game affect each other. These links are assumptions you control, not measured facts. Set them to 0 to treat everyone as independent.</p>
        {slide("qbReceiver", "QB with his own receivers", "Higher means they have big days together.")}{slide("teammate", "Teammates sharing the ball", "Below 0 means one's big day costs the other.")}{slide("opponent", "Passing games on opposite sides", "Higher means shootouts lift both.")}
        <div className="grid2"><Field label="Simulations per matchup">{(id) => <select id={id} value={v.draws} onChange={(e) => set({ draws: Number(e.target.value) })}>{[5000, 10000, 20000, 50000].map((n) => <option key={n} value={n}>{n.toLocaleString("en-US")}</option>)}</select>}</Field>
          <Field label="Ignore quotes older than">{(id) => <select id={id} value={v.quoteAgeHours} onChange={(e) => set({ quoteAgeHours: Number(e.target.value) })}>{[6, 24, 48, 168].map((n) => <option key={n} value={n}>{n} hours</option>)}</select>}</Field></div>
        <button type="button" onClick={() => { const d = defaultSettings(); set({ correlations: d.correlations, draws: d.draws, quoteAgeHours: d.quoteAgeHours }); say("Model settings reset"); }}>Reset model settings</button></section>
      <section className="set"><h2>Backup and recovery</h2><p>Rosters, projections and challenges live in this browser on this device. They stay here unless you link with a buddy. Then your username, buddies, the challenges you share and any team you choose to share are also stored on the Buddy Bets server. A backup never includes a buddy's team. The server also counts how many people reach steps like adding a team, without saying who. Clearing browser data erases them, so keep a backup.</p>
        <div className="row"><button type="button" onClick={() => setBackup(true)}>Export a backup</button><FileButton label="Restore a backup" accept=".json,application/json" onFile={(f) => { if (f.size > 5_000_000) { say("That file is over 5 MB."); return; } void f.text().then((t) => { try { setPending(parseBackup(t)); } catch (e) { say(`Not restored. ${(e as Error).message}`); } }); }} /></div>
        {old && <TextOut label="Data set aside after a read error" name="buddy-bets-recovered.txt" type="text/plain" text={old} />}</section>
      <section className="set danger-zone"><h2>Erase</h2><p>Deletes every roster, projection, challenge and setting on this device. Export a backup first.</p><div className="row"><button type="button" className="danger" onClick={() => setErase(true)}>Delete everything</button></div></section>
      <p className="hint">NFL stats, schedules and injury reports come from <a href="https://github.com/nflverse/nflverse-data">nflverse</a>, used under CC BY 4.0 and trimmed. Screenshots are read by Tesseract. Not affiliated with the NFL.</p>
      <p className="hint">Buddy Bets, {MODEL_VERSION}. For fun between friends. It takes no money, gives no betting advice, and its estimates can be wrong.</p>
      {backup && <Dialog title="Export a backup" onClose={() => setBackup(false)}><TextOut label="Backup" name="buddy-bets-backup.json" text={exportBackup(s)} /></Dialog>}
      {erase && <Confirm title="Delete everything?" body="This erases every roster, projection, challenge and setting on this device, and signs you out. It can't be undone. To erase what's on the server, delete your username under Buddies first." action="Delete everything" onClose={() => setErase(false)} onYes={() => { forget(); eraseAll(); say("Everything deleted"); }} />}
      {pending && <Confirm title="Replace what's here?" body={`The backup has ${pending.rosters.length} rosters and ${pending.challenges.length} challenges. It replaces everything on this device now.`} action="Restore backup" onClose={() => setPending(null)} onYes={() => { update((x) => ({ ...pending, challenges: [...x.challenges.filter((c) => c.remote), ...pending.challenges.filter((c) => !c.remote)] })); say("Backup restored"); }} />}
    </>
  );
}

function Scoring({ rule, onSave }: { rule: ScoringRule; onSave: (r: ScoringRule) => void }) {
  const [w, setW] = useState<Record<string, string>>(() => Object.fromEntries(COMPS.map((c) => [c, String(rule.weights[c] ?? 0)])));
  const [b, setB] = useState(rule.bonuses.map((x) => ({ component: x.component as Component, threshold: String(x.threshold), points: String(x.points) })));
  const [err, setErr] = useState("");
  const save = () => {
    const n = (t: string) => { const r = parseDec(t); return r.ok ? toNum(r.value) : NaN; };
    const r: ScoringRule = { name: "Your scoring", weights: Object.fromEntries(COMPS.map((c) => [c, n(w[c])])), bonuses: b.map((x) => ({ component: x.component, threshold: n(x.threshold), points: n(x.points) })) };
    const e = scoringError(r);
    setErr(e ?? "");
    if (!e) onSave(r);
  };
  const load = (r: ScoringRule) => { setW(Object.fromEntries(COMPS.map((c) => [c, String(r.weights[c] ?? 0)]))); setB([]); };
  return (
    <section className="set"><h2>Your scoring</h2><p>Points per unit. Used when a roster or stat is set to “your scoring”. Challenges keep the rules they were saved with.</p>
      <div className="row"><button type="button" onClick={() => load(PRESETS.standard)}>Standard</button><button type="button" onClick={() => load(PRESETS.half)}>Half PPR</button><button type="button" onClick={() => load(defaultCustom())}>Full PPR</button></div>
      <div className="grid3 weights">{COMPS.map((c) => <Field key={c} label={COMPONENTS[c].label}>{(id) => <input id={id} inputMode="text" value={w[c]} onChange={(e) => setW({ ...w, [c]: e.target.value })} />}</Field>)}</div>
      <h3>Bonuses</h3>
      {b.map((x, i) => <div className="bonus" key={i}><select aria-label={`Bonus ${i + 1} stat`} value={x.component} onChange={(e) => setB(b.map((y, j) => (j === i ? { ...y, component: e.target.value as Component } : y)))}>{COMPS.map((c) => <option key={c} value={c}>{COMPONENTS[c].label}</option>)}</select><input aria-label={`Bonus ${i + 1} threshold`} value={x.threshold} onChange={(e) => setB(b.map((y, j) => (j === i ? { ...y, threshold: e.target.value } : y)))} /><span>or more adds</span><input aria-label={`Bonus ${i + 1} points`} value={x.points} onChange={(e) => setB(b.map((y, j) => (j === i ? { ...y, points: e.target.value } : y)))} /><button type="button" className="round" aria-label={`Remove bonus ${i + 1}`} onClick={() => setB(b.filter((_, j) => j !== i))}><Icon name="close" /></button></div>)}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row">{b.length < 12 && <button type="button" onClick={() => setB([...b, { component: "recYds", threshold: "100", points: "3" }])}>Add a bonus</button>}<button type="button" className="go" onClick={save}>Save scoring</button></div></section>
  );
}
