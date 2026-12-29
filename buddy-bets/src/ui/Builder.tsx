import { type PtrEv, useEffect, useMemo, useRef, useState } from "react";
import { createChallenge, editDraft, lineSentence, newId, open, snapshot, type NewChallenge } from "../domain/challenge.ts";
import { type Category, getStat, type StatDefinition, STATS } from "../domain/stats.ts";
import { type AppState, emptyBuilder, isBench, type MarketQuoteInput } from "../domain/types.ts";
import { add, dec, type Dec, decStr, neg, parseDec, signed, sub, toNum } from "../engine/decimal.ts";
import { outcomeAt } from "../engine/distribution.ts";
import { formatOdds, formatProb, probToAmerican, withOverround } from "../engine/odds.ts";
import { buildModel, type LineQuote, MAX_PER_SIDE, type Model, priceLine, scoringKey, sensitivity } from "../engine/price.ts";
import { modelInput, ownerOf, pricePlayer } from "../state/select.ts";
import { say, update, useApp } from "../state/store.ts";
import { rosterOwner, Split, WeekPick } from "./Board.tsx";
import { openChallenge } from "./Challenges.tsx";
import { Dialog, Face, Field, fmt, go, Icon, Seg, Tag, when } from "./bits.tsx";
import { ProjectionEditor } from "./Rosters.tsx";

const patch = (p: Partial<AppState["builder"]>): void => update((s) => ({ ...s, builder: { ...s.builder, ...p } }));
const CATS: Category[] = ["Fantasy", "Receiving", "Rushing", "Passing", "Combined", "Other"];

export function Builder() {
  const s = useApp();
  const b = s.builder;
  const stat = getStat(b.statId);
  const [picker, setPicker] = useState<"sideA" | "sideB" | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const line = parseDec(b.line);
  const sd = parseDec(b.assumedSd);
  const assumedSd = sd.ok && toNum(sd.value) > 0 ? toNum(sd.value) : null;
  const model = useMemo(() => buildModel(modelInput(s, b.sideA, b.sideB, b.statId, assumedSd)), [s.players, s.projections, s.quotes, s.settings, s.week, s.season, b.sideA, b.sideB, b.statId, assumedSd]);
  const q = model.ok && line.ok ? priceLine(model, line.value) : null;
  const names = (ids: string[]) => ids.map((i) => s.players[i]).filter(Boolean);
  const A = names(b.sideA);
  const B = names(b.sideB);
  const [nameA, setNameA] = useState<string | null>(null);
  const [nameB, setNameB] = useState<string | null>(null);
  const holder = (ids: string[], fallback: string | null) => { const r = s.rosters.find((x) => ids[0] && x.slots.some((y) => y.playerId === ids[0]) && (x.id === s.rosterA || x.id === s.rosterB)); return r?.owner ?? rosterOwner(s, fallback); };
  const autoA = holder(b.sideA, s.rosterA) || s.settings.name;
  const autoB = holder(b.sideB, s.rosterB) || "Friend";
  const pA = nameA ?? autoA;
  const pB = nameB ?? (autoB === autoA ? "Friend" : autoB);

  const setLine = (d: Dec) => patch({ line: decStr(d) });
  const nudge = (k: 1 | -1) => { if (line.ok) setLine(add(line.value, dec(k * stat.step))); };
  const swap = () => { patch({ sideA: b.sideB, sideB: b.sideA, line: line.ok ? decStr(neg(line.value)) : b.line }); setNameA(pB); setNameB(pA); };
  const reset = () => { if (model.ok) patch({ line: model.baseline?.H0 ?? String(model.fairLine) }); };

  const draft = (): NewChallenge | null => {
    if (!A.length || !B.length) { say("Add a player to each side first."); return null; }
    if (!line.ok) { say("Fix the line first."); return null; }
    if (!pA.trim() || !pB.trim()) { say("Name both people first."); return null; }
    if (pA.trim().toLowerCase() === pB.trim().toLowerCase()) { say("Use two different names, so results go to the right person."); return null; }
    if (!model.ok && (model.code === "stat" || model.code === "duplicate" || model.code === "size")) { say(model.reason); return null; }
    const ps = (x: typeof A) => x.map((p) => ({ id: p.id, name: p.name, position: p.position, team: p.team, projected: model.ok ? model.perPlayer[p.id] ?? null : null }));
    return { season: s.season, week: s.week, statId: b.statId, scoring: modelInput(s, b.sideA, b.sideB, b.statId).scoring, sideA: ps(A), sideB: ps(B), nameA: pA.trim(), nameB: pB.trim(), line: decStr(line.value), points: b.points, snapshot: model.ok && q ? snapshot(model, q) : null, demo: [...A, ...B].some((p) => p.demo) };
  };
  const save = (then: "draft" | "open") => {
    const n = draft();
    if (!n) return;
    const old = b.editing ? s.challenges.find((c) => c.id === b.editing && c.status === "draft") : undefined;
    const from = b.revisionOf ? s.challenges.find((c) => c.id === b.revisionOf) : undefined;
    let c = old ? editDraft(old, n) : createChallenge(n, from);
    if (then === "open") c = open(c);
    update((x) => ({ ...x, challenges: old ? x.challenges.map((y) => (y.id === c.id ? c : y)) : [c, ...x.challenges], builder: { ...x.builder, editing: then === "draft" ? c.id : null, revisionOf: null } }));
    if (then === "open") { openChallenge(c.id, true); go("challenges"); } else say(old ? "Draft updated" : "Draft saved");
  };

  return (
    <>
      <div className="title-row"><h1>{b.editing ? "Edit draft" : b.revisionOf ? "New revision" : "Build a matchup"}</h1>
        {(b.sideA.length > 0 || b.sideB.length > 0) && <button type="button" className="ghost" onClick={() => { update((x) => ({ ...x, builder: { ...emptyBuilder(), statId: x.builder.statId, points: x.builder.points } })); setNameA(null); setNameB(null); }}>Start over</button>}</div>
      <div className="controls">
        <label className="mini grow"><span>Stat</span><select id="stat" value={b.statId} onChange={(e) => patch({ statId: e.target.value })}>{CATS.map((c) => <optgroup key={c} label={c === "Combined" ? "Combined offense" : c}>{STATS.filter((x) => x.category === c).map((x) => <option key={x.id} value={x.id}>{x.label} ({x.unit})</option>)}</optgroup>)}</select></label>
        <WeekPick />
      </div>
      <p className="define">{stat.definition}</p>

      <div className="sides">
        <SideBox k="a" who={pA} ids={b.sideA} total={model.ok ? model.meanA : null} stat={stat} model={model.ok ? model : null} onAdd={() => setPicker("sideA")} onDrop={(i) => patch({ sideA: b.sideA.filter((x) => x !== i) })} onEdit={setEdit} />
        <button type="button" className="swap" onClick={swap} disabled={!A.length && !B.length}><Icon name="swap" /><span>Swap sides</span></button>
        <SideBox k="b" who={pB} ids={b.sideB} total={model.ok ? model.meanB : null} stat={stat} model={model.ok ? model : null} onAdd={() => setPicker("sideB")} onDrop={(i) => patch({ sideB: b.sideB.filter((x) => x !== i) })} onEdit={setEdit} />
      </div>

      <section className="line-panel" aria-label="Line and odds">
        <div className="line-entry">
          <button type="button" className="step" onClick={() => nudge(-1)} disabled={!line.ok} aria-label={`Lower the line by ${stat.step}`}><Icon name="minus" /></button>
          <div className={`line-field ${line.ok ? "" : "bad"}`}>
            <label htmlFor="line">Head start for side A, in {stat.unit}</label>
            <input id="line" type="text" inputMode="text" autoComplete="off" enterKeyHint="done" spellCheck={false} value={line.ok && b.line === decStr(line.value) ? signed(line.value) : b.line} onChange={(e) => patch({ line: e.target.value.slice(0, 60) })} onFocus={(e) => e.target.select()} aria-describedby="line-help" aria-invalid={!line.ok} />
          </div>
          <button type="button" className="step" onClick={() => nudge(1)} disabled={!line.ok} aria-label={`Raise the line by ${stat.step}`}><Icon name="plus" /></button>
        </div>
        <p id="line-help" className={line.ok ? "say" : "say err"} role={line.ok ? undefined : "alert"}>{!line.ok ? line.error : A.length ? `${lineSentence({ nameA: pA, line: b.line, sideA: A, statId: b.statId })}. ${B.length ? `Side B is ${signed(neg(line.value))}.` : ""}` : "Any number works, including decimals and negatives."}</p>

        {model.ok && line.ok && q ? <Prices model={model} q={q} s={s} A={A.map((p) => p.name).join(" + ")} B={B.map((p) => p.name).join(" + ")} />
          : line.ok && !model.ok && <div className="noprice" role="status"><b>{model.code === "empty" ? "Pick the players" : "No odds yet"}</b><p>{model.reason}</p>
            {model.code === "projection" && <div className="row"><button type="button" className="go" onClick={() => setEdit(model.players[0])}>Add projections</button></div>}</div>}
        {model.ok && line.ok && <FieldChart model={model} H={line.value} stat={stat} onLine={(n) => patch({ line: String(n) })} />}
        {model.ok && <div className="row center"><button type="button" onClick={reset}>Reset to {model.baseline && model.provenance !== "projection" ? "quoted" : "fair"} line</button>
          {model.baseline && model.provenance !== "projection" && <button type="button" onClick={() => patch({ line: String(model.fairLine) })}>Use fair line ({signed(dec(model.fairLine))})</button>}</div>}
      </section>

      {model.ok && line.ok && q && <Details model={model} H={line.value} q={q} stat={stat} s={s} />}
      {A.length > 0 && B.length > 0 && <QuoteBox s={s} stat={stat} model={model.ok ? model : null} needsSd={!model.ok && model.code === "projection"} />}

      <section className="finish">
        <h2>Make it a challenge</h2>
        <div className="grid2">
          <Field label="Side A belongs to">{(id) => <input id={id} value={pA} maxLength={40} onChange={(e) => setNameA(e.target.value)} />}</Field>
          <Field label="Side B belongs to">{(id) => <input id={id} value={pB} maxLength={40} onChange={(e) => setNameB(e.target.value)} />}</Field>
          <Field label="Bragging points" hint="Virtual. The winner gets them.">{(id, d) => <input id={id} aria-describedby={d} type="number" min={0} max={1000000} step={1} value={b.points} onChange={(e) => { const n = Math.round(Number(e.target.value)); if (Number.isFinite(n)) patch({ points: Math.min(1e6, Math.max(0, n)) }); }} />}</Field>
        </div>
        <div className="row"><button type="button" className="go" onClick={() => save("open")}>Create and share</button><button type="button" onClick={() => save("draft")}>{b.editing ? "Update draft" : "Save draft"}</button></div>
      </section>

      {picker && <Picker s={s} which={picker} stat={stat} onClose={() => setPicker(null)} />}
      {edit && <ProjectionEditor id={edit} focus={stat.components} onClose={() => setEdit(null)} />}
    </>
  );
}

function SideBox({ k, who, ids, total, stat, model, onAdd, onDrop, onEdit }: { k: "a" | "b"; who: string; ids: string[]; total: number | null; stat: StatDefinition; model: Model | null; onAdd: () => void; onDrop: (id: string) => void; onEdit: (id: string) => void }) {
  const s = useApp();
  return (
    <section className={`sidebox ${k}`} aria-label={`Side ${k.toUpperCase()}`}>
      <header><h2>Side {k.toUpperCase()}<small>{who}</small></h2><p className="total"><b>{total === null ? "–" : total.toFixed(1)}</b><small>{stat.aggregate === "max" ? "projected best" : `projected ${stat.unit}`}</small></p></header>
      <ul>{ids.map((i) => {
        const p = pricePlayer(s, i);
        if (!p) return null;
        const v = model?.perPlayer[i];
        return <li key={i}><Face name={p.name} side={k} /><button type="button" className="who link" onClick={() => onEdit(i)} aria-label={`${p.name}, edit projection`}><b>{p.name}</b><small>{[p.position, p.team, ownerOf(s, i), p.status !== "active" ? p.status : ""].filter(Boolean).join(", ")}</small></button><span className="num">{v === undefined ? "–" : v.toFixed(1)}</span><button type="button" className="round" onClick={() => onDrop(i)} aria-label={`Remove ${p.name}`}><Icon name="close" /></button></li>;
      })}</ul>
      {ids.length < MAX_PER_SIDE ? <button type="button" className="add" onClick={onAdd}><Icon name="plus" />{ids.length ? "Add another" : "Add a player"}</button> : <p className="hint">That's the limit of {MAX_PER_SIDE}.</p>}
    </section>
  );
}

function Prices({ model, q, s, A, B }: { model: Model; q: LineQuote; s: AppState; A: string; B: string }) {
  const o = s.settings.odds;
  const over = s.settings.overround;
  const cell = (k: "a" | "b", name: string, c: number | null, p: number) => (
    <div className={`price ${k}`}><small className="nm">{name}</small><b className="odds">{formatOdds(c, o)}</b><span>{formatProb(p)} to win</span>{over > 0 && c !== null && <span className="margin">{formatOdds(withOverround(c, over), o)} with {over}% margin</span>}</div>
  );
  return (
    <div className="prices" aria-live="polite" aria-atomic="true">
      {cell("a", A, q.qA, q.pA)}{cell("b", B, q.qB, q.pB)}
      <Split a={q.pA} push={q.pPush} />
      <p className="under"><Tag p={model.provenance} demo={model.baseline?.kind === "hypothetical" || model.dataOrigin.includes("demo")} /><span>{q.pPush > 0 ? `${formatProb(q.pPush)} chance of a push. ` : "No push possible. "}{q.qA === null ? "Every outcome is a tie, so there's no price." : "Estimated fair odds, not a sportsbook price."}</span></p>
    </div>
  );
}

const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x)); const m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };

/** The curve of Side A's chance across nearby lines, marked off like a field. */
function FieldChart({ model, H, stat, onLine }: { model: Model; H: Dec; stat: StatDefinition; onLine: (n: number) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(340);
  useEffect(() => { const ro = new ResizeObserver((e) => setW(Math.max(240, e[0].contentRect.width))); ro.observe(ref.current!); return () => ro.disconnect(); }, []);
  const h = 170;
  const foot = 30;
  const span = Math.max(model.sd * 2.2, stat.step * 4);
  const tick = nice((span * 2) / 6);
  const mid = Math.round((model.baseline && model.provenance !== "projection" ? Number(model.baseline.H0) : model.fairLine) / tick) * tick;
  const lo = mid - Math.ceil(span / tick) * tick;
  const hi = mid + Math.ceil(span / tick) * tick;
  const n = toNum(H);
  const x = (v: number) => ((v - lo) / (hi - lo)) * w;
  const y = (p: number) => 8 + (1 - p) * (h - foot - 16);
  const path = useMemo(() => {
    const step = Math.max(0.5, Math.round(((hi - lo) / 90) * 2) / 2);
    const pts: string[] = [];
    for (let v = lo; v <= hi + 1e-9; v += step) { const u = Number.isInteger(v) && model.dist.kind === "empirical" && stat.scale === 1 ? v + 0.5 : v; pts.push(`${x(v).toFixed(1)},${y(outcomeAt(model.dist, dec(Number(Math.min(u, hi).toFixed(4)))).qA ?? 0.5).toFixed(1)}`); }
    return pts;
  }, [model, w, lo, hi]);
  const qA = outcomeAt(model.dist, H).qA ?? 0.5;
  const inside = n >= lo && n <= hi;
  const snap = (v: number) => { const t = Math.min(hi, Math.max(lo, v)); return stat.scale === 1 ? Math.floor(t) + 0.5 : Math.round(t * 2) / 2; };
  const drag = (e: PtrEv<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); onLine(snap(lo + ((e.clientX - r.left) / r.width) * (hi - lo))); };
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += tick) ticks.push(Number(v.toFixed(6)));
  const base = model.baseline && model.provenance !== "projection" ? Number(model.baseline.H0) : null;
  return (
    <div className="fieldchart" ref={ref}>
      <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={`Side A's chance to win from ${lo} to ${hi} ${stat.unit}. At ${signed(H)} it is ${formatProb(qA)} when there's a winner.`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag(e); }} onPointerMove={(e) => { if (e.buttons) drag(e); }}>
        <rect x={0} y={0} width={w} height={h - foot} fill="var(--b-wash)" />
        <path d={`M0,${h - foot} L${path.join(" L")} L${w},${h - foot} Z`} fill="var(--a-wash)" />
        {ticks.map((t) => <g key={t}><path d={`M${x(t)},0 V${h - foot}`} stroke="var(--rule)" strokeWidth={1} />{[1, 2, 3, 4].map((k) => <path key={k} d={`M${x(t + (tick * k) / 5)},${h - foot - 5} v5`} stroke="var(--dim)" strokeWidth={1} opacity={0.6} />)}
          {x(t) > 14 && x(t) < w - 14 && <text x={x(t)} y={h - 11} textAnchor="middle" className="yard">{t > 0 ? `+${t}` : t}</text>}</g>)}
        <path d={`M0,${y(0.5)} H${w}`} stroke="var(--chalk)" strokeWidth={1} strokeDasharray="2 5" opacity={0.5} />
        <path d={`M${path.join(" L")}`} fill="none" stroke="var(--a)" strokeWidth={2.5} strokeLinejoin="round" />
        {base !== null && <g><path d={`M${x(base)},0 V${h - foot}`} stroke="var(--chalk)" strokeWidth={1.5} strokeDasharray="5 4" /></g>}
        {inside && <g><path d={`M${x(n)},0 V${h - foot}`} stroke="var(--chalk)" strokeWidth={2.5} /><circle cx={x(n)} cy={y(qA)} r={7} fill="var(--chalk)" stroke="var(--ground)" strokeWidth={2} /></g>}
        <text x={8} y={18} className="zone">B more likely</text><text x={w - 8} y={h - foot - 10} textAnchor="end" className="zone">A more likely</text>
      </svg>
      <input type="range" className="slider" min={lo} max={hi} step={0.5} value={Math.min(hi, Math.max(lo, n))} aria-label="Slide the line" aria-valuetext={`${signed(H)} ${stat.unit}`} onChange={(e) => onLine(snap(Number(e.target.value)))} />
      <p className="hint">{inside ? `Drag the field or type any number.${base !== null ? ` Dashed line marks the quote at ${signed(dec(base))}.` : ""}` : `Your line is off this chart, which covers ${lo} to ${hi}. The odds above still use it.`}</p>
    </div>
  );
}

function Details({ model, H, q, stat, s }: { model: Model; H: Dec; q: LineQuote; stat: StatDefinition; s: AppState }) {
  const base = model.baseline && model.provenance !== "projection" ? model.baseline : null;
  const sens = sensitivity(model, H);
  const o = s.settings.odds;
  const am = (p: number | null) => { const a = p === null ? null : probToAmerican(p); return a === null ? "n/a" : formatOdds(p, "american"); };
  const rows: [string, string][] = [
    ...(base ? [["Quoted line", `${signed(dec(base.H0))} at ${base.priceA > 0 ? "+" : ""}${base.priceA} / ${base.priceB > 0 ? "+" : ""}${base.priceB}, ${base.source}, ${when(base.timestamp)}`] as [string, string], ["Moved from quote", `${signed(sub(H, dec(base.H0)))} ${stat.unit}`] as [string, string]] : []),
    ["Model fair line", `${signed(dec(model.fairLine))} ${stat.unit}`], ["Your line", `${signed(H)} ${stat.unit}`],
    ["All outcomes", `A ${formatProb(q.pA)}, push ${formatProb(q.pPush).replace("<0.1%", q.pPush ? "<0.1%" : "0%")}, B ${formatProb(q.pB)}`],
    ["When there's a winner", `A ${formatProb(q.qA)}, B ${formatProb(q.qB)}`],
    ["Odds in both formats", o === "american" ? `A ${formatOdds(q.qA, "decimal")}, B ${formatOdds(q.qB, "decimal")} decimal` : `A ${am(q.qA)}, B ${am(q.qB)} American`],
    ["Typical swing", `${fmt(model.sd, stat)} either way`],
    ["If outcomes run tighter or wider", `A ${formatProb(sens.tight)} to ${formatProb(sens.wide)} (spread 25% smaller or larger, rough)`],
    ...(q.margin !== null ? [["Simulation error", `about ±${(q.margin * 100).toFixed(1)} points from ${model.samples!.toLocaleString("en-US")} runs`] as [string, string]] : []),
  ];
  return (
    <details className="why"><summary>How this was priced<span className={`conf ${model.confidence}`}>{model.confidence === "low" ? "Low confidence" : "Medium confidence"}</span></summary>
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {model.warnings.length > 0 && <ul className="warns">{model.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      <ul className="assume">{model.assumptions.map((w) => <li key={w}>{w}</li>)}</ul>
      <p className="hint">{model.method}. Odds leave out pushes. How it settles: {stat.settlement} Model {model.version}, data from {model.dataOrigin}, {when(model.dataTime)}.</p>
    </details>
  );
}

function QuoteBox({ s, stat, model, needsSd }: { s: AppState; stat: StatDefinition; model: Model | null; needsSd: boolean }) {
  const b = s.builder;
  const [line, setLine] = useState("");
  const [a, setA] = useState("");
  const [bb, setB] = useState("");
  const [src, setSrc] = useState("");
  const [err, setErr] = useState("");
  const same = (x: string[], y: string[]) => [...x].sort().join() === [...y].sort().join();
  const mine = s.quotes.filter((q) => q.statId === b.statId && q.week === s.week && q.season === s.season && ((same(q.sideA, b.sideA) && same(q.sideB, b.sideB)) || (same(q.sideA, b.sideB) && same(q.sideB, b.sideA))));
  const submit = () => {
    const l = parseDec(line);
    const p = [a, bb].map((t) => { const r = parseDec(t); return r.ok ? toNum(r.value) : NaN; });
    if (!l.ok) return setErr(`Line: ${l.error}`);
    if (p.some((v) => !Number.isFinite(v) || Math.abs(v) < 100)) return setErr("Enter both American prices, like -110 and +105.");
    if (!src.trim()) return setErr("Say where the quote came from.");
    const input = modelInput(s, b.sideA, b.sideB, b.statId);
    const q: MarketQuoteInput = { id: newId("q"), season: s.season, week: s.week, statId: b.statId, sideA: b.sideA, sideB: b.sideB, lineA: decStr(l.value), priceA: p[0], priceB: p[1], source: src.trim().slice(0, 80), kind: "manual", scoringKey: scoringKey(input.scoring), timestamp: new Date().toISOString() };
    update((x) => ({ ...x, quotes: [q, ...x.quotes.filter((y) => !mine.includes(y))] }));
    setErr(""); setLine(""); setA(""); setB(""); setSrc("");
    say("Quote added. The odds now anchor to it.");
    return undefined;
  };
  return (
    <details className="why"><summary>Market quote<span className="conf">{mine.length ? (model && model.provenance !== "projection" ? "In use" : "Not in use") : "Optional"}</span></summary>
      {mine.map((q) => <p key={q.id} className="quote">{q.kind === "hypothetical" ? "Made-up example: " : ""}{signed(dec(q.lineA))} at {q.priceA ?? "?"} / {q.priceB ?? "?"} from {q.source}, {when(q.timestamp)} <button type="button" className="link" onClick={() => update((x) => ({ ...x, quotes: x.quotes.filter((y) => y.id !== q.id) }))}>Remove</button></p>)}
      <p className="hint">Have a two-sided head-to-head price for exactly these players and this stat? Enter it and every other line is worked out from it. A single player's over/under isn't the same thing and can't be used here.</p>
      <div className="grid2">
        <Field label={`Side A line (${stat.unit})`}>{(id) => <input id={id} value={line} placeholder="+29.5" onChange={(e) => setLine(e.target.value)} />}</Field>
        <Field label="Source">{(id) => <input id={id} value={src} placeholder="Where you saw it" maxLength={80} onChange={(e) => setSrc(e.target.value)} />}</Field>
        <Field label="Side A price">{(id) => <input id={id} value={a} placeholder="-110" onChange={(e) => setA(e.target.value)} />}</Field>
        <Field label="Side B price">{(id) => <input id={id} value={bb} placeholder="-110" onChange={(e) => setB(e.target.value)} />}</Field>
        {(needsSd || model?.provenance === "reference") && <Field label={`Assumed spread (${stat.unit})`} hint="Without projections, a quote also needs a guess at how far the difference usually swings.">{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={b.assumedSd} placeholder="25" onChange={(e) => patch({ assumedSd: e.target.value.slice(0, 20) })} />}</Field>}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row"><button type="button" onClick={submit}>{mine.length ? "Replace quote" : "Use this quote"}</button></div>
    </details>
  );
}

function Picker({ s, which, stat, onClose }: { s: AppState; which: "sideA" | "sideB"; stat: StatDefinition; onClose: () => void }) {
  const pref = which === "sideA" ? s.rosterA : s.rosterB;
  const [rid, setRid] = useState(pref ?? s.rosters[0]?.id ?? "");
  const [find, setFind] = useState("");
  const other = s.builder[which === "sideA" ? "sideB" : "sideA"];
  const mine = s.builder[which];
  const r = s.rosters.find((x) => x.id === rid);
  const f = find.trim().toLowerCase();
  const slots = (f ? [...new Map(s.rosters.flatMap((x) => x.slots).map((x) => [x.playerId, x])).values()] : r?.slots ?? []).filter((x) => !f || s.players[x.playerId]?.name.toLowerCase().includes(f));
  const why = (id: string): string | null => {
    const p = pricePlayer(s, id)!;
    if (other.includes(id)) return "On the other side";
    if (!stat.positions.includes(p.position)) return `No ${stat.short.toLowerCase()} for a ${p.position}`;
    if (p.status === "inactive" || p.status === "bye") return p.status === "bye" ? "On bye" : "Inactive";
    return null;
  };
  const toggle = (id: string) => update((x) => { const cur = x.builder[which]; return { ...x, builder: { ...x.builder, [which]: cur.includes(id) ? cur.filter((i) => i !== id) : cur.length < MAX_PER_SIDE ? [...cur, id] : cur } }; });
  return (
    <Dialog title={`Players for side ${which === "sideA" ? "A" : "B"}`} onClose={onClose}>
      {!s.rosters.length ? <><p>Add a roster first, then pick from it here.</p><button type="button" className="go" onClick={() => { onClose(); go("rosters"); }}>Go to rosters</button></> : <>
        <Seg label="Roster" value={rid} options={s.rosters.map((x) => [x.id, x.name] as const)} onPick={setRid} />
        <label className="search"><span className="sr">Search every roster</span><input type="search" value={find} placeholder="Search every roster" onChange={(e) => setFind(e.target.value)} /></label>
        <ul className="picklist">{slots.map((x) => {
          const p = pricePlayer(s, x.playerId);
          if (!p) return null;
          const no = why(p.id);
          const on = mine.includes(p.id);
          const est = stat.components.length === 1 ? p.comps[stat.components[0]]?.mean : undefined;
          return <li key={p.id}><button type="button" aria-pressed={on} disabled={!!no || (!on && mine.length >= MAX_PER_SIDE)} onClick={() => toggle(p.id)}><Face name={p.name} side={which === "sideA" ? "a" : "b"} /><span className="who"><b>{p.name}</b><small>{no ?? [p.position, p.team, isBench(x.slot) ? "bench" : "", p.status === "questionable" ? "questionable" : "", p.origin ? "" : "no projection yet"].filter(Boolean).join(", ")}</small></span><span className="num">{est !== undefined ? est.toFixed(1) : ""}</span><span className="tick" aria-hidden="true">{on ? "Added" : no ? "" : "Add"}</span></button></li>;
        })}</ul>
        {!slots.length && <p>No players match.</p>}
        <div className="row end"><button type="button" className="go" onClick={onClose}>Done</button></div></>}
    </Dialog>
  );
}
