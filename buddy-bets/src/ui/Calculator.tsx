import { useEffect, useMemo, useState } from "react";
import { estimateWeek, type Finder, findPlayer, type NflPlayer } from "../domain/nfl.ts";
import { exactScore, PRESETS, type ScoringRule } from "../domain/scoring.ts";
import { type Component, COMPONENTS, getStat, type Position, relevantComponents } from "../domain/stats.ts";
import { add, dec, type Dec, decStr, isInt, parseDec, sign, signed, sub, ZERO } from "../engine/decimal.ts";
import { formatOdds, formatProb } from "../engine/odds.ts";
import { type PricePlayer, reachChance } from "../engine/price.ts";
import type { Estimate } from "../engine/simulate.ts";
import { loadNfl } from "../providers/nfl.ts";
import { statRule } from "../state/select.ts";
import { useApp } from "../state/store.ts";
import { Field, Icon } from "./bits.tsx";
import { WeekPick } from "./Board.tsx";
import { StatOptions } from "./Builder.tsx";

interface Entry { name: string; position: Position; values: Partial<Record<Component, string>>; from: string }
interface Calc { A: Entry; B: Entry; statId: string; line: string }
const empty = (position: Position): Entry => ({ name: "", position, values: {}, from: "" });
const CALC_POS = ["QB", "RB", "WR", "TE", "K"] as const;
// Kept while the app is open, so a trip to another screen doesn't lose it.
let kept: Calc = { A: empty("WR"), B: empty("WR"), statId: "fpPPR", line: "0" };

type Read = { ok: true; vals: Partial<Record<Component, Dec>>; any: boolean } | { ok: false; errors: Partial<Record<Component, string>> };
function read(e: Entry): Read {
  const vals: Partial<Record<Component, Dec>> = {};
  const errors: Partial<Record<Component, string>> = {};
  let any = false;
  for (const c of relevantComponents(e.position)) {
    const t = e.values[c]?.trim();
    if (!t) { vals[c] = ZERO; continue; }
    const r = parseDec(t);
    if (!r.ok) errors[c] = r.error;
    else if (!isInt(r.value)) errors[c] = "Use a whole number.";
    else if (COMPONENTS[c].kind !== "yards" && sign(r.value) < 0) errors[c] = "This can't be negative.";
    else { vals[c] = r.value; any = true; }
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, vals, any };
}

export function Calculator() {
  const s = useApp();
  const [calc, setCalc] = useState<Calc>(kept);
  const [nfl, setNfl] = useState<Finder | null>(null);
  const [offline, setOffline] = useState("");
  useEffect(() => { kept = calc; }, [calc]);
  useEffect(() => { let on = true; loadNfl(s.season).then((f) => { if (on) setNfl(f); }).catch((e: Error) => { if (on) setOffline(e.name === "TypeError" ? "Couldn't reach the season stats." : e.message); }); return () => { on = false; }; }, [s.season]);
  const stat = getStat(calc.statId);
  const rule = statRule(s, calc.statId);
  const line = parseDec(calc.line);
  const a = read(calc.A);
  const b = read(calc.B);
  const total = (r: Read, e: Entry): Dec | null => {
    if (!r.ok) return null;
    if (rule) return exactScore(rule, r.vals);
    if (!stat.positions.includes(e.position)) return null;
    const sum = stat.components.reduce<Dec>((t, c) => add(t, r.vals[c] ?? ZERO), ZERO);
    return stat.aggregate === "scorers" ? (sign(sum) > 0 ? dec(1) : ZERO) : sum;
  };
  const tA = total(a, calc.A);
  const tB = total(b, calc.B);
  const usesB = b.ok ? b.any : true;
  const margin = tA && tB && line.ok ? add(sub(tA, tB), line.value) : null;
  const who = (k: "A" | "B") => calc[k].name.trim() || `Line ${k}`;
  const set = (k: "A" | "B", p: Partial<Entry>) => setCalc((c) => ({ ...c, [k]: { ...c[k], ...p } }));
  const swap = () => setCalc((c) => ({ ...c, A: c.B, B: c.A, line: line.ok ? decStr({ n: -line.value.n, s: line.value.s }) : c.line }));
  return (
    <>
      <div className="title-row"><h1>Stat line calculator</h1><button type="button" onClick={() => setCalc({ A: empty(calc.A.position), B: empty(calc.B.position), statId: calc.statId, line: "0" })}>Clear</button></div>
      <p className="define">Type a stat line to score it. Fill in both to see who wins with a head start. Blanks count as 0 here.</p>
      {nfl && <datalist id="calc-names">{nfl.data.players.filter((p) => nfl.played(p.id)).map((p) => <option key={p.id} value={p.name}>{`${p.position}, ${p.team}`}</option>)}</datalist>}
      <div className="controls sets">
        <label className="mini grow"><span className="sr">Compare on</span><select value={calc.statId} onChange={(e) => setCalc({ ...calc, statId: e.target.value })}><StatOptions skip={(x) => x.components.some((c) => c === "tackles" || c === "sacks") && x.aggregate !== "fantasy"} /></select></label>
        <WeekPick />
      </div>
      {usesB && <section className="line-panel verdict" aria-label="Result" role="status">
        <div className="prices"><div className="price a"><small className="nm">{who("A")}</small><b className="odds">{tA ? decStr(tA) : "–"}</b></div><div className="price b"><small className="nm">{who("B")}</small><b className="odds">{tB ? decStr(tB) : "–"}</b></div></div>
        <p className="say">{!line.ok ? "Fix the head start to compare." : !margin ? `${stat.label} can't be compared for these positions, or a number needs fixing.` : sign(margin) === 0 ? "Dead even. That's a push." : `${sign(margin) > 0 ? who("A") : who("B")} wins by ${decStr(sign(margin) < 0 ? { n: -margin.n, s: margin.s } : margin)} ${stat.unit}${sign(line.value) ? `, with ${who("A")} at ${signed(line.value)}` : ""}.`}</p>
        <div className="grid2"><Field label={`Head start for ${who("A")}`} error={line.ok ? null : line.error}>{(id, d) => <input id={id} aria-describedby={d} value={calc.line} onFocus={(e) => e.target.select()} onChange={(e) => setCalc({ ...calc, line: e.target.value.slice(0, 40) })} />}</Field><button type="button" className="swap" onClick={swap}><Icon name="swap" />Swap</button></div>
      </section>}
      <div className="sides calc">
        {(["A", "B"] as const).map((k) => <Side key={k} k={k} e={calc[k]} r={k === "A" ? a : b} total={k === "A" ? tA : tB} nfl={nfl} statId={calc.statId} set={(p) => set(k, p)} />)}
      </div>
      <p className="hint">{offline ? `${offline} You can still type any stat line.` : "Real games and chances come from nflverse season stats. Chances are estimates from each player's recent games."}</p>
    </>
  );
}

function Side({ k, e, r, total, nfl, statId, set }: { k: "A" | "B"; e: Entry; r: Read; total: Dec | null; nfl: Finder | null; statId: string; set: (p: Partial<Entry>) => void }) {
  const s = useApp();
  const stat = getStat(statId);
  const rule = statRule(s, statId);
  const found = useMemo<NflPlayer | null>(() => { const m = nfl && e.name.trim().length > 3 ? findPlayer(nfl, e.name, "", "") : null; return m && "player" in m && m.how !== "close" ? m.player : null; }, [nfl, e.name]);
  const games = found ? nfl!.data.games[found.id] ?? [] : [];
  const show = relevantComponents(e.position).filter((c) => c !== "longRec" && c !== "longRush");
  const chance = useMemo(() => {
    if (!found || !total || !r.ok || !r.any || found.position !== e.position) return null;
    const est = estimateWeek(nfl!.data, found, "calc", s.week, "");
    if (!est.ok) return { text: est.why, p: null };
    if (est.projection.status === "bye" || est.projection.status === "inactive") return { text: `${found.name} is ${est.projection.status === "bye" ? "on bye" : "out"} in week ${s.week}.`, p: null };
    const comps: Partial<Record<Component, Estimate>> = {};
    for (const [c, v] of Object.entries(est.projection.comps)) comps[c as Component] = { mean: v!.mean, sd: v!.sd ?? undefined };
    const p: PricePlayer = { id: "calc", name: found.name, team: found.team, opp: est.projection.opp, position: found.position, status: "active", comps, origin: "stats", updatedAt: null };
    const x = reachChance(p, stat, rule, total);
    return x === null ? null : { text: `to reach ${decStr(total)} ${stat.unit} or more in week ${s.week}${p.opp ? ` against ${p.opp}` : ""}`, p: x };
  }, [found, nfl, total && decStr(total), statId, s.week, s.settings.customScoring, e.position]);
  const pickName = (name: string) => {
    const m = nfl ? findPlayer(nfl, name) : null;
    set({ name, from: "", ...(m && "player" in m && m.how === "exact" ? { position: m.player.position } : {}) });
  };
  const loadGame = (week: string) => {
    const g = games.find((x) => String(x.week) === week);
    if (g) set({ position: found!.position, from: week, values: Object.fromEntries(Object.entries(g.line).map(([c, v]) => [c, String(v)])) });
  };
  const presets: [string, ScoringRule][] = [["Full PPR", PRESETS.ppr], ["Half PPR", PRESETS.half], ["Standard", PRESETS.standard], ["Your scoring", s.settings.customScoring]];
  const parts = r.ok && rule ? show.filter((c) => rule.weights[c] && sign(r.vals[c] ?? ZERO)).map((c) => `${COMPONENTS[c].label} ${decStr(exactScore({ ...rule, bonuses: [] }, { [c]: r.vals[c] }))}`) : [];
  const bonus = r.ok && rule ? sub(exactScore(rule, r.vals), exactScore({ ...rule, bonuses: [] }, r.vals)) : ZERO;
  return (
    <section className={`sidebox ${k.toLowerCase()}`} aria-label={`Line ${k}`}>
      <header><h2>{k}<small>Line {k}</small></h2></header>
      <div className="calc-total">{total && r.ok && r.any && <p className="total"><b>{decStr(total)}</b><small>{stat.short}</small></p>}</div>
      <div className="calc-who"><Field label="Player (optional)">{(id) => <input id={id} list="calc-names" value={e.name} maxLength={60} autoComplete="off" onChange={(x) => pickName(x.target.value)} />}</Field>
        <Field label="Position">{(id) => <select id={id} value={e.position} onChange={(x) => set({ position: x.target.value as Position, from: "" })}>{CALC_POS.map((p) => <option key={p}>{p}</option>)}</select>}</Field></div>
      {games.length > 0 && <Field label="Load a real game">{(id) => <select id={id} value={e.from} onChange={(x) => loadGame(x.target.value)}><option value="">Choose a week</option>{[...games].reverse().map((g) => <option key={g.week} value={g.week}>{`Week ${g.week} against ${g.opp}`}</option>)}</select>}</Field>}
      <div className="calc-grid">{show.map((c) => <Field key={c} label={COMPONENTS[c].label} error={r.ok ? null : r.errors[c]}>{(id, d) => <input id={id} aria-describedby={d} inputMode={COMPONENTS[c].kind === "yards" ? "text" : "numeric"} placeholder="0" value={e.values[c] ?? ""} onFocus={(x) => x.target.select()} onChange={(x) => set({ from: "", values: { ...e.values, [c]: x.target.value.slice(0, 12) } })} />}</Field>)}</div>
      {r.ok && r.any && <>
        <dl className="facts">{presets.map(([n, x]) => <div key={n}><dt>{n}</dt><dd>{decStr(exactScore(x, r.vals))} points</dd></div>)}</dl>
        {parts.length > 0 && <p className="hint">{parts.join(", ")}{sign(bonus) ? `, bonuses ${decStr(bonus)}` : ""}.</p>}
        {chance && <p className="notice">{chance.p === null ? chance.text : <><b>{formatProb(chance.p)}</b> {chance.text}. Fair odds {formatOdds(chance.p, s.settings.odds)}.</>}</p>}</>}
    </section>
  );
}
