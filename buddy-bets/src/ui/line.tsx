import { type PtrEv, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { newId } from "../domain/challenge.ts";
import { shortNames, winRule } from "../domain/rule.ts";
import { getStat, type StatDefinition } from "../domain/stats.ts";
import type { AppState, MarketQuoteInput } from "../domain/types.ts";
import { add, cmp, dec, type Dec, decStr, neg, parseDec, signed, sub, toNum } from "../engine/decimal.ts";
import { outcomeAt } from "../engine/distribution.ts";
import { formatOdds, formatProb, probToAmerican, withOverround } from "../engine/odds.ts";
import { buildModel, type LineQuote, type Model, type ModelResult, priceLine, scoringKey, sensitivity } from "../engine/price.ts";
import { modelInput } from "../state/select.ts";
import { say, update } from "../state/store.ts";
import { Field, fmt, Icon, Split, Tag, useSettled, when } from "./bits.tsx";

export function useModel(s: AppState, sideA: string[], sideB: string[], statId: string, assumedSd: number | null = null): ModelResult {
  return useMemo(() => buildModel(modelInput(s, sideA, sideB, statId, assumedSd)), [s.players, s.projections, s.quotes, s.settings, s.week, s.season, sideA, sideB, statId, assumedSd]);
}
/** The line a matchup starts from: a real quote if there is one, or the model's. */
export const startLine = (m: Model): string => (m.baseline && m.provenance !== "projection" ? m.baseline.H0 : String(m.fairLine));

export interface LineProps {
  s: AppState; sideA: string[]; sideB: string[]; statId: string; model: ModelResult;
  /** Always a valid decimal. Half-typed text stays inside this editor. */
  line: string; onLine: (v: string) => void; onEdit: (playerId: string) => void;
  assumedSd?: string; onSd?: (v: string) => void;
  /** Buttons under the prices. `ready` is false while the number isn't usable. */
  actions: (ready: boolean, q: LineQuote | null) => ReactNode;
}

export function LineEditor({ s, sideA, sideB, statId, model, line, onLine, onEdit, assumedSd, onSd, actions }: LineProps) {
  const stat = getStat(statId);
  const H = dec(line);
  const [text, setText] = useState(signed(H));
  // Follow changes from outside (swap, reset, slider) without touching what's being typed.
  useEffect(() => { const t = parseDec(text); if (!t.ok || cmp(t.value, H) !== 0) setText(signed(H)); }, [line, sideA, sideB, statId]);
  const typed = parseDec(text);
  const put = (d: Dec) => { setText(signed(d)); onLine(decStr(d)); };
  const names = (ids: string[]) => ids.map((i) => s.players[i]).filter(Boolean);
  const A = names(sideA);
  const B = names(sideB);
  const [nA, nB] = [shortNames(A), shortNames(B)];
  const scoring = modelInput(s, sideA, sideB, statId).scoring;
  const q = model.ok && typed.ok ? priceLine(model, typed.value) : null;
  const quoted = model.ok && !!model.baseline && model.provenance !== "projection";
  const ready = typed.ok && A.length > 0 && B.length > 0;
  const rule = ready ? winRule(stat, scoring, typed.value, nA, nB) : "";
  const spoken = useSettled(!typed.ok ? "" : q ? `${rule} ${nA} ${formatProb(q.pA)}, ${nB} ${formatProb(q.pB)}${q.pPush > 0 ? `, push ${formatProb(q.pPush)}` : ""}.` : rule, 700);
  const n = typed.ok ? toNum(typed.value) : toNum(H);
  // The slider stretches to fit any typed number, so it never pulls one back.
  const reach = Math.max(Math.ceil(Math.abs(n)), model.ok ? Math.ceil(Math.abs(model.fairLine) + 2.5 * model.sd) : Math.ceil(stat.step * 12), 2);
  const jump = stat.step > 0.5 ? stat.step : 0;
  const step = (d: number, cls: string) => <button type="button" className={cls} disabled={!typed.ok} onClick={() => { if (typed.ok) put(add(typed.value, dec(d))); }} aria-label={`${d < 0 ? "Lower" : "Raise"} the line by ${Math.abs(d)}`}>{cls === "one" ? <Icon name={d < 0 ? "minus" : "plus"} /> : `${d > 0 ? "+" : "−"}${Math.abs(d)}`}</button>;
  return (
    <>
      <div className="line-head">
        <label htmlFor="line">{A.length ? nA : "Side A"} <span>(A)</span></label>
        <button type="button" className="sign" disabled={!typed.ok} onClick={() => { if (typed.ok) put(neg(typed.value)); }} aria-label="Reverse the line's sign">±</button>
        {model.ok ? <button type="button" className="textlink" disabled={typed.ok && signed(typed.value) === signed(dec(model.fairLine))} onClick={() => put(dec(model.fairLine))}>Use fair line {signed(dec(model.fairLine))}</button> : <span />}
      </div>
      <div className={typed.ok ? "stepper" : "stepper bad"}>
        {jump > 0 && step(-jump, "far")}{step(-0.5, "one")}
        <input id="line" type="text" inputMode="text" autoComplete="off" enterKeyHint="done" spellCheck={false} value={text} aria-invalid={!typed.ok} aria-describedby="line-help"
          onChange={(e) => { const v = e.target.value.slice(0, 60); setText(v); const r = parseDec(v); if (r.ok) onLine(decStr(r.value)); }} onFocus={(e) => e.target.select()} onBlur={() => { if (typed.ok) setText(signed(typed.value)); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
        {step(0.5, "one")}{jump > 0 && step(jump, "far")}
      </div>
      <input type="range" min={-reach} max={reach} step={0.5} value={n} disabled={!typed.ok} aria-label="Slide the line" aria-valuetext={`${typed.ok ? signed(typed.value) : text} ${stat.unit}`} onChange={(e) => put(dec(e.target.value))} />
      <p id="line-help" className={typed.ok ? "rule" : "rule err"} role={typed.ok ? undefined : "alert"}>{typed.ok ? rule || "Any number works, including decimals and negatives." : typed.error}</p>
      {q && model.ok ? <Prices model={model} q={q} s={s} A={nA} B={nB} /> : typed.ok && !model.ok && (
        <div className="noprice" role="status"><b>{model.code === "empty" ? "Pick the players" : "No odds yet"}</b><p>{model.reason}</p>
          {model.code === "projection" && model.players.map((i) => <button type="button" key={i} onClick={() => onEdit(i)}>Add numbers for {s.players[i]?.name}</button>)}</div>)}
      <p className="sr" role="status">{spoken}</p>
      {actions(ready, q)}
      {quoted && model.ok && typed.ok && signed(typed.value) !== signed(dec(model.baseline!.H0)) && signed(dec(model.baseline!.H0)) !== signed(dec(model.fairLine)) && <button type="button" className="textlink" onClick={() => put(dec(model.baseline!.H0))}>Back to the quoted line {signed(dec(model.baseline!.H0))}</button>}
      <div className="more-info">
        {q && model.ok && typed.ok && <details><summary>Odds at other lines</summary><FieldChart model={model} H={typed.value} stat={stat} onLine={(v) => put(dec(v))} /></details>}
        {q && model.ok && typed.ok && <Details model={model} H={typed.value} q={q} stat={stat} s={s} />}
        {A.length > 0 && B.length > 0 && <QuoteBox s={s} sideA={sideA} sideB={sideB} stat={stat} model={model.ok ? model : null} needsSd={!model.ok && model.code === "projection"} assumedSd={assumedSd} onSd={onSd} />}
      </div>
    </>
  );
}

function Prices({ model, q, s, A, B }: { model: Model; q: LineQuote; s: AppState; A: string; B: string }) {
  const o = s.settings.odds;
  const over = s.settings.overround;
  const cell = (k: "a" | "b", name: string, c: number | null, p: number) => (
    <div className={`price ${k}`}><span><i>{k.toUpperCase()}</i> <span className="chance">{formatProb(p)}</span><span className="sr"> for {name} to win</span></span><b className="odds">{formatOdds(c, o)}</b>{over > 0 && c !== null && <small className="margin">{formatOdds(withOverround(c, over), o)} with {over}% margin</small>}</div>
  );
  return (
    <div className="prices">
      {cell("a", A, q.qA, q.pA)}<small className="push">{q.pPush > 0 ? `Push ${formatProb(q.pPush)}` : "No push"}</small>{cell("b", B, q.qB, q.pB)}
      <Split a={q.pA} push={q.pPush} />
      <p className="under"><Tag p={model.provenance} demo={model.baseline?.kind === "hypothetical" || model.dataOrigin.includes("demo")} /> {q.qA === null ? "Every outcome is a tie, so there's no price." : "Estimated fair odds, not a sportsbook price."}</p>
      {model.warnings.map((w) => <p key={w} className="caution">{w}</p>)}
    </div>
  );
}

const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x)); const m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };

/** Side A's chance across nearby lines, marked off like a field. */
function FieldChart({ model, H, stat, onLine }: { model: Model; H: Dec; stat: StatDefinition; onLine: (n: number) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(320);
  useEffect(() => { const ro = new ResizeObserver((e) => { const x = e[0].contentRect.width; if (x > 0) setW(Math.max(220, x)); }); ro.observe(ref.current!); return () => ro.disconnect(); }, []);
  const h = 170;
  const foot = 30;
  const span = Math.max(model.sd * 2.2, stat.step * 4);
  const tick = nice((span * 2) / 6);
  const mid = Math.round(Number(startLine(model)) / tick) * tick;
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
  const drag = (e: PtrEv<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); onLine(Math.round(Math.min(hi, Math.max(lo, lo + ((e.clientX - r.left) / r.width) * (hi - lo))) * 2) / 2); };
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += tick) ticks.push(Number(v.toFixed(6)));
  const base = model.baseline && model.provenance !== "projection" ? Number(model.baseline.H0) : null;
  const every = Math.ceil(ticks.length / (w / 46));
  return (
    <div className="fieldchart" ref={ref}>
      <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={`Side A's chance to win from ${lo} to ${hi} ${stat.unit}. At ${signed(H)} it is ${formatProb(qA)} when there's a winner.`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag(e); }} onPointerMove={(e) => { if (e.buttons) drag(e); }}>
        <rect x={0} y={0} width={w} height={h - foot} fill="var(--b)" />
        <path d={`M0,${h - foot} L${path.join(" L")} L${w},${h - foot} Z`} fill="var(--a)" />
        {ticks.map((t, i) => <g key={t}><path d={`M${x(t)},${h - foot - 12} v12`} stroke="#fff" strokeWidth={2} />{[1, 2, 3, 4].map((k) => <path key={k} d={`M${x(t + (tick * k) / 5)},${h - foot - 6} v6`} stroke="#fff" strokeWidth={1.5} opacity={0.7} />)}
          {i % every === 0 && x(t) > 14 && x(t) < w - 14 && <text x={x(t)} y={h - 10} textAnchor="middle" className="yard">{t > 0 ? `+${t}` : t}</text>}</g>)}
        <path d={`M0,${y(0.5)} H${w}`} stroke="#fff" strokeWidth={1.5} strokeDasharray="3 5" />
        {base !== null && <path d={`M${x(base)},0 V${h - foot}`} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="5 4" />}
        {inside && <g><path d={`M${x(n)},0 V${h - foot}`} stroke="var(--ink)" strokeWidth={3} /><circle cx={x(n)} cy={y(qA)} r={7} fill="var(--paper)" stroke="var(--ink)" strokeWidth={3} /></g>}
        <text x={8} y={20} className="zone b">B more likely</text><text x={w - 8} y={h - foot - 20} textAnchor="end" className="zone a">A more likely</text>
      </svg>
      <p className="hint">{inside ? `Drag to move the line.${base !== null ? ` The dashed line is the quote, ${signed(dec(base))}.` : ""}` : `Your line is off this chart, which covers ${lo} to ${hi}. The odds above still use it.`}</p>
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
    ["All outcomes", `A ${formatProb(q.pA)}, push ${q.pPush ? formatProb(q.pPush) : "0%"}, B ${formatProb(q.pB)}`],
    ["When there's a winner", `A ${formatProb(q.qA)}, B ${formatProb(q.qB)}`],
    [o === "american" ? "In decimal odds" : "In American odds", o === "american" ? `A ${formatOdds(q.qA, "decimal")}, B ${formatOdds(q.qB, "decimal")}` : `A ${am(q.qA)}, B ${am(q.qB)}`],
    ["Typical swing", `${fmt(model.sd, stat)} either way`],
    ["If outcomes run tighter or wider", `A ${formatProb(sens.tight)} to ${formatProb(sens.wide)} (spread 25% smaller or larger, rough)`],
    ["Built from", `${base ? "A quote and " : ""}${model.dataOrigin}, ${when(model.dataTime)}`],
    ["Not included", [base ? "" : "sportsbook quotes", "weather", "coaching changes", "injury news since the last update"].filter(Boolean).join(", ")],
    ...(q.margin !== null ? [["Simulation error", `about ±${(q.margin * 100).toFixed(1)} points from ${model.samples!.toLocaleString("en-US")} runs`] as [string, string]] : []),
  ];
  return (
    <details><summary>How this was priced<span className={`conf ${model.confidence}`}>{model.confidence === "low" ? "Low confidence" : "Medium confidence"}</span></summary>
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <ul className="assume">{model.assumptions.map((w) => <li key={w}>{w}</li>)}</ul>
      <p className="hint">{model.method}. Odds leave out pushes. How it settles: {stat.settlement} Model {model.version}, data from {model.dataOrigin}, {when(model.dataTime)}.</p>
    </details>
  );
}

function QuoteBox({ s, sideA, sideB, stat, model, needsSd, assumedSd, onSd }: { s: AppState; sideA: string[]; sideB: string[]; stat: StatDefinition; model: Model | null; needsSd: boolean; assumedSd?: string; onSd?: (v: string) => void }) {
  const [line, setLine] = useState("");
  const [a, setA] = useState("");
  const [bb, setB] = useState("");
  const [src, setSrc] = useState("");
  const [err, setErr] = useState("");
  const same = (x: string[], y: string[]) => [...x].sort().join() === [...y].sort().join();
  const mine = s.quotes.filter((q) => q.statId === stat.id && q.week === s.week && q.season === s.season && ((same(q.sideA, sideA) && same(q.sideB, sideB)) || (same(q.sideA, sideB) && same(q.sideB, sideA))));
  const submit = () => {
    const l = parseDec(line);
    const p = [a, bb].map((t) => { const r = parseDec(t); return r.ok ? toNum(r.value) : NaN; });
    if (!l.ok) return setErr(`Line: ${l.error}`);
    if (p.some((v) => !Number.isFinite(v) || Math.abs(v) < 100)) return setErr("Enter both American prices, like -110 and +105.");
    if (!src.trim()) return setErr("Say where the quote came from.");
    const q: MarketQuoteInput = { id: newId("q"), season: s.season, week: s.week, statId: stat.id, sideA, sideB, lineA: decStr(l.value), priceA: p[0], priceB: p[1], source: src.trim().slice(0, 80), kind: "manual", scoringKey: scoringKey(modelInput(s, sideA, sideB, stat.id).scoring), timestamp: new Date().toISOString() };
    update((x) => ({ ...x, quotes: [q, ...x.quotes.filter((y) => !mine.includes(y))] }));
    setErr(""); setLine(""); setA(""); setB(""); setSrc("");
    say("Quote added. The odds now anchor to it.");
    return undefined;
  };
  return (
    <details><summary>Book quote<span className="conf">{mine.length ? (model && model.provenance !== "projection" ? "In use" : "Not in use") : "Optional"}</span></summary>
      {mine.map((q) => <p key={q.id} className="quote">{q.kind === "hypothetical" ? "Made-up example: " : ""}{signed(dec(q.lineA))} at {q.priceA ?? "?"} / {q.priceB ?? "?"} from {q.source}, {when(q.timestamp)} <button type="button" className="textlink" onClick={() => update((x) => ({ ...x, quotes: x.quotes.filter((y) => y.id !== q.id) }))}>Remove</button></p>)}
      <p className="hint">Have a two-sided head-to-head price for exactly these players and this stat? Enter it and every other line is worked out from it. A single player's over/under isn't the same thing and can't be used here.</p>
      <div className="grid2">
        <Field label={`Side A line (${stat.unit})`}>{(id) => <input id={id} value={line} placeholder="+29.5" onChange={(e) => setLine(e.target.value)} />}</Field>
        <Field label="Source">{(id) => <input id={id} value={src} placeholder="Where you saw it" maxLength={80} onChange={(e) => setSrc(e.target.value)} />}</Field>
        <Field label="Side A price">{(id) => <input id={id} value={a} placeholder="-110" onChange={(e) => setA(e.target.value)} />}</Field>
        <Field label="Side B price">{(id) => <input id={id} value={bb} placeholder="-110" onChange={(e) => setB(e.target.value)} />}</Field>
        {onSd && (needsSd || model?.provenance === "reference") && <Field label={`Assumed spread (${stat.unit})`} hint="Without projections, a quote also needs a guess at how far the difference usually swings.">{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" value={assumedSd ?? ""} placeholder="25" onChange={(e) => onSd(e.target.value.slice(0, 20))} />}</Field>}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row"><button type="button" onClick={submit}>{mine.length ? "Replace quote" : "Use this quote"}</button></div>
    </details>
  );
}
