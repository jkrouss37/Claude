import { useState } from "react";
import { type Category, getStat, type StatDefinition, STATS } from "../domain/stats.ts";
import { type AppState, emptyBuilder, isBench } from "../domain/types.ts";
import { dec, decStr, neg, parseDec, toNum } from "../engine/decimal.ts";
import { type LineQuote, MAX_PER_SIDE, type Model } from "../engine/price.ts";
import { byPoints, ownerOf, pricePlayer } from "../state/select.ts";
import { useAll } from "../state/shared.ts";
import { update } from "../state/store.ts";
import { Dialog, Face, go, Icon, Seg } from "./bits.tsx";
import { RecipientBar } from "./Buddies.tsx";
import { rosterOwner, WeekPick } from "./Board.tsx";
import { LineEditor, useModel } from "./line.tsx";
import { Review } from "./review.tsx";
import { ProjectionEditor } from "./Rosters.tsx";

const patch = (p: Partial<AppState["builder"]>): void => update((s) => ({ ...s, builder: { ...s.builder, ...p } }));
export const CATS: Category[] = ["Fantasy", "Receiving", "Rushing", "Passing", "Combined", "Other"];
export const StatOptions = ({ skip }: { skip?: (s: StatDefinition) => boolean }) => <>{CATS.map((c) => <optgroup key={c} label={c === "Combined" ? "Combined offense" : c}>{STATS.filter((x) => x.category === c && !skip?.(x)).map((x) => <option key={x.id} value={x.id}>{x.label} ({x.unit})</option>)}</optgroup>)}</>;

export function Builder() {
  const s = useAll();
  const b = s.builder;
  const stat = getStat(b.statId);
  const [picker, setPicker] = useState<"sideA" | "sideB" | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [review, setReview] = useState<{ q: LineQuote | null } | null>(null);
  const sd = parseDec(b.assumedSd);
  const model = useModel(s, b.sideA, b.sideB, b.statId, sd.ok && toNum(sd.value) > 0 ? toNum(sd.value) : null);
  const stored = parseDec(b.line);
  const line = stored.ok ? decStr(stored.value) : "0";
  const any = b.sideA.length > 0 || b.sideB.length > 0;
  const m = model.ok ? model : null;
  return (
    <>
      <div className="title-row"><h1>{b.editing ? "Edit draft" : b.revisionOf ? "New revision" : "Builder"}</h1>
        {any && <button type="button" onClick={() => update((x) => ({ ...x, builder: { ...emptyBuilder(), statId: x.builder.statId, points: x.builder.points } }))}>Start over</button>}</div>
      <RecipientBar />
      <div className="controls sets">
        <label className="mini grow"><span className="sr">Stat</span><select id="stat" value={b.statId} onChange={(e) => patch({ statId: e.target.value })}><StatOptions /></select></label>
        <WeekPick />
      </div>
      <p className="define">{stat.definition}</p>
      <div className="grid">
        <section aria-label="Players">
          <div className="sides">
            <SideBox k="a" who={rosterOwner(s, s.rosterA)} ids={b.sideA} total={m?.meanA ?? null} stat={stat} model={m} onAdd={() => setPicker("sideA")} onDrop={(i) => patch({ sideA: b.sideA.filter((x) => x !== i) })} onEdit={setEdit} />
            <SideBox k="b" who={rosterOwner(s, s.rosterB)} ids={b.sideB} total={m?.meanB ?? null} stat={stat} model={m} onAdd={() => setPicker("sideB")} onDrop={(i) => patch({ sideB: b.sideB.filter((x) => x !== i) })} onEdit={setEdit} />
          </div>
          <button type="button" className="swap" disabled={!any} onClick={() => patch({ sideA: b.sideB, sideB: b.sideA, line: decStr(neg(dec(line))) })}><Icon name="swap" />Swap sides</button>
          {(b.sideA.length > 1 || b.sideB.length > 1) && <p className="hint">{stat.aggregate === "max" ? "Each side counts its single best play." : "Each side's players are added together, then the head start is added once."}</p>}
        </section>
        <article className="editor" aria-label="Set the line">
          <div className="flex"><h2>Set the line</h2><small className="kind">{stat.label}</small></div>
          <LineEditor s={s} sideA={b.sideA} sideB={b.sideB} statId={b.statId} model={model} line={line} onLine={(v) => patch({ line: v })} onEdit={setEdit} assumedSd={b.assumedSd} onSd={(v) => patch({ assumedSd: v })}
            actions={(ready, q) => <button type="button" className="go big-go" disabled={!ready} onClick={() => setReview({ q })}>Review challenge →</button>} />
        </article>
      </div>
      {review && <Review s={s} sideA={b.sideA} sideB={b.sideB} statId={b.statId} line={line} model={model} q={review.q} editing={b.editing} revisionOf={b.revisionOf} onClose={() => setReview(null)} onSaved={(id, opened) => patch({ editing: opened ? null : id, revisionOf: null })} />}
      {picker && <Picker s={s} which={picker} stat={stat} onClose={() => setPicker(null)} />}
      {edit && <ProjectionEditor id={edit} focus={stat.components} onClose={() => setEdit(null)} />}
    </>
  );
}

function SideBox({ k, who, ids, total, stat, model, onAdd, onDrop, onEdit }: { k: "a" | "b"; who: string; ids: string[]; total: number | null; stat: StatDefinition; model: Model | null; onAdd: () => void; onDrop: (id: string) => void; onEdit: (id: string) => void }) {
  const s = useAll();
  const owner = (ids[0] && s.rosters.find((r) => r.name === ownerOf(s, ids[0]))?.owner) || who;
  return (
    <section className={`sidebox ${k}`} aria-label={`Side ${k.toUpperCase()}`}>
      <header><h2>{k.toUpperCase()}<small>{owner}</small></h2></header>
      <ul>{ids.map((i) => {
        const p = pricePlayer(s, i);
        if (!p) return null;
        const v = model?.perPlayer[i];
        return <li key={i}><button type="button" className="who" onClick={() => onEdit(i)} aria-label={`${p.name}, edit projection`}><b>{p.name}</b><small>{[p.position, p.team, p.status !== "active" ? p.status : ""].filter(Boolean).join(", ")}</small><span className="num">{v === undefined ? "Add numbers" : `${v.toFixed(1)} ${stat.unit}`}</span></button><button type="button" className="round" onClick={() => onDrop(i)} aria-label={`Remove ${p.name}`}><Icon name="close" /></button></li>;
      })}</ul>
      {ids.length < MAX_PER_SIDE ? <button type="button" className="add" onClick={onAdd}><Icon name="plus" />{ids.length ? "Add another" : "Add a player"}</button> : <p className="hint">That's the limit of {MAX_PER_SIDE}.</p>}
      <p className="total"><small>{stat.aggregate === "max" ? "Projected best" : ids.length > 1 ? `Sum of ${ids.length}` : "Projected"}</small><b>{total === null ? "–" : total.toFixed(1)}</b></p>
    </section>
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
  const order = r?.scoring ?? "ppr";
  const sorted = byPoints(s, slots, order);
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
        <ul className="picklist">{sorted.map((x) => {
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
