import { useEffect, useMemo, useState } from "react";
import { type Candidate, pairKey, rankSuggestions } from "../domain/gameday.ts";
import { exactPlayer } from "../domain/nfl.ts";
import { shortNames } from "../domain/rule.ts";
import { getStat } from "../domain/stats.ts";
import { pick, suggest, type Suggestion } from "../domain/suggest.ts";
import { type AppState, emptyBuilder, type Roster, type Template } from "../domain/types.ts";
import { dec, signed } from "../engine/decimal.ts";
import { formatProb } from "../engine/odds.ts";
import { buildModel, priceLine } from "../engine/price.ts";
import { heldNfl } from "../providers/nfl.ts";
import { useFill } from "../state/autofill.ts";
import { modelInput, rosterPlayers } from "../state/select.ts";
import { isShared, useAll } from "../state/shared.ts";
import { say, update } from "../state/store.ts";
import { passed, pickRecipient, type SharedTeam, useSocial } from "../net/social.ts";
import { Field, go } from "./bits.tsx";
import { Empty, sessionStart, WeekPick } from "./Board.tsx";
import { rememberPair } from "./Sharing.tsx";

export interface Quick extends Candidate { s: Suggestion; why: string }
const KINDS = [["", "Any kind"], ["players", "1 vs 1"], ["groups", "Groups"]] as const;
const FANTASY = { ppr: "fpPPR", half: "fpHalf", standard: "fpStd", custom: "fpCustom" } as const;
export const STAT_CHOICES = ["", "fantasy", "recYds", "rushYds", "passYds", "rec", "offTD", "scrim"];
const statName = (v: string): string => (v === "" ? "Any stat" : v === "fantasy" ? "Fantasy points" : getStat(v).label);

/** Prices a varied shortlist a few at a time, so the page never freezes. Anything unmatched, locked or missing numbers is left out. */
export function useQuick(s: AppState, buddyId: string, a: Roster | null, b: Roster | null, o: { stat: string; shape: string; favorite: string; limit: number }): { list: (Quick & { key: string })[]; done: boolean; skipped: string[] } {
  const f = heldNfl(s.season);
  const fill = useFill();
  const [got, setGot] = useState<{ list: Quick[]; done: boolean }>({ list: [], done: false });
  const { ids, skipped, lock } = useMemo(() => {
    const lock = new Map<string, number>();
    const skipped: string[] = [];
    const all = a && b ? [...rosterPlayers(s, a.id, false), ...rosterPlayers(s, b.id, false)] : [];
    for (const p of all) {
      const x = f && exactPlayer(f, p);
      const g = x && f.data.slate.find((y) => y.week === s.week && (y.home === x.team || y.away === x.team));
      const why = !f ? "" : !x ? "couldn't be matched to one NFL player" : !g ? "has no game this week" : Date.parse(g.kickoff) <= Date.now() ? "has already kicked off" : p.status === "inactive" ? "is out" : p.status === "bye" ? "is on bye" : !p.origin ? "has no projection" : "";
      if (why) skipped.push(`${p.name} ${why}`); else if (g) lock.set(p.id, Date.parse(g.kickoff));
    }
    return { ids: new Set(lock.keys()), skipped, lock };
  }, [s, a, b, f, fill.state]);
  const picks = useMemo(() => {
    if (!a || !b || !ids.size) return [];
    const scoring = isShared(a.id) ? "ppr" : a.scoring;
    const stat = o.stat === "fantasy" ? FANTASY[scoring] : o.stat;
    const raw = suggest(rosterPlayers(s, a.id, false).filter((p) => ids.has(p.id)), rosterPlayers(s, b.id, false).filter((p) => ids.has(p.id)), { categories: null, statIds: stat ? [stat] : undefined, shape: o.shape === "players" || o.shape === "groups" ? o.shape : null, custom: s.settings.customScoring, fantasyStat: FANTASY[scoring], limit: 60 });
    return pick(raw, "best", Math.max(12, o.limit * 3));
  }, [s, a, b, ids, o.stat, o.shape, o.limit]);
  useEffect(() => {
    let stop = false;
    const out: Quick[] = [];
    setGot({ list: [], done: !picks.length });
    const step = (i: number) => {
      if (stop) return;
      if (i >= picks.length) { setGot({ list: out, done: true }); return; }
      const x = picks[i];
      const m = buildModel(modelInput(s, x.sideA, x.sideB, x.statId));
      if (m.ok) {
        const q = priceLine(m, dec(x.line));
        out.push({ s: x, buddyId, eligible: true, season: s.season, week: s.week, stat: x.statId, scoring: a!.scoring, sideA: x.sideA, sideB: x.sideB, lockAt: Math.min(...[...x.sideA, ...x.sideB].map((p) => lock.get(p) ?? 0)), pricedAt: Date.now(), lineA: x.line, pA: q.pA, pB: q.pB, pPush: q.pPush, confidence: m.confidence, why: `${m.confidence === "medium" ? "Medium" : "Low"} confidence${x.sameGame ? ", same game" : ""}.` });
        if (out.length % 4 === 0) setGot({ list: [...out], done: false });
      }
      setTimeout(() => step(i + 1), 0);
    };
    const t = setTimeout(() => step(0), 0);
    return () => { stop = true; clearTimeout(t); };
  }, [picks]);
  // Offers already out to this buddy, either way round, aren't suggested again.
  const taken = s.challenges.filter((c) => c.remote?.buddyId === buddyId && ["open", "accepted"].includes(c.status)).map((c) => pairKey({ season: c.season, week: c.week, stat: c.statId, sideA: c.sideA.map((p) => p.id), sideB: c.sideB.map((p) => p.id) }));
  return { list: rankSuggestions(got.list, { buddyId, now: Date.now(), limit: o.limit, favoriteStat: o.favorite === "fantasy" && a ? FANTASY[a.scoring] : o.favorite, existingKeys: taken }), done: got.done && (!!f || fill.state === "error"), skipped };
}

/** Straight into the line editor with everyone chosen. Nothing is sent from here. */
export function startFrom(x: Quick, points: number, fresh = false): void {
  pickRecipient(x.buddyId);
  update((s) => ({ ...s, builder: { ...emptyBuilder(), sideA: x.sideA, sideB: x.sideB, statId: x.stat, line: fresh ? "" : String(x.lineA), points } }));
  go("builder");
}
export function QuickRow({ x, s, onPick, who }: { x: Quick; s: AppState; onPick: () => void; who?: string }) {
  const names = (ids: string[]) => shortNames(ids.map((i) => s.players[i]).filter(Boolean));
  const n = x.sideA.length + x.sideB.length;
  return <li><button type="button" className="matchup" onClick={onPick}><span><span className="flex"><small className="kind">{who && <span className="handle">{who}, </span>}{getStat(x.stat).label}{n > 2 && <i>{x.sideA.length}v{x.sideB.length}</i>}</small><b className="aline">A {signed(dec(x.lineA))}</b></span><span className="pair"><span className="a"><span className="score">{names(x.sideA)}</span><small>{formatProb(x.pA)} to win</small></span><em>vs</em><span className="b"><span className="score">{names(x.sideB)}</span><small>{formatProb(x.pB)} to win</small></span></span><small>{x.why}{x.pPush > 0.0005 ? ` Push ${formatProb(x.pPush)}.` : ""}</small></span></button></li>;
}

let wanted: string | null = null;
export const quickWith = (buddy: string | null): void => { wanted = buddy; go("quick"); };
export function QuickPage() {
  const s = useAll();
  const { buddies, shared, me, ready, offline } = useSocial();
  const own = s.rosters.filter((r) => !r.demo && !isShared(r.id));
  const [buddy, setBuddy] = useState(() => wanted ?? shared[0]?.owner ?? buddies[0]?.id ?? "");
  const theirs = shared.filter((t: SharedTeam) => t.owner === buddy);
  const [mine, setMine] = useState(() => (own.some((r) => r.id === s.rosterA) ? s.rosterA! : own[0]?.id ?? ""));
  const [other, setOther] = useState("");
  const b = s.rosters.find((r) => r.id === (theirs.some((t) => t.key === other) ? other : theirs[0]?.key)) ?? null;
  const a = own.find((r) => r.id === mine) ?? own[0] ?? null;
  const [stat, setStat] = useState("");
  const [shape, setShape] = useState("");
  const fav = s.settings.favorite;
  const { list, done, skipped } = useQuick(s, buddy, a, b, { stat, shape, favorite: fav, limit: 5 });
  const [name, setName] = useState("");
  useEffect(() => { if (list.length) passed("suggestion-seen"); }, [list.length > 0]);
  const who = buddies.find((x) => x.id === buddy);
  const load = (t: Template) => { setStat(t.stat); setShape(t.shape); update((x) => ({ ...x, builder: { ...x.builder, points: t.points } })); say(`${t.name}: matchups below are fresh`); };
  if (!me || !buddies.length) return <><h1>Quick challenge</h1><Empty title="Link a buddy first" body="Quick challenge picks matchups between your team and a buddy's." action="Buddies" onGo={() => go("buddies")} /></>;
  return (
    <>
      <div className="title-row"><h1>Quick challenge</h1><WeekPick /></div>
      <div className="grid2"><Field label="Against">{(id) => <select id={id} value={buddy} onChange={(e) => { setBuddy(e.target.value); setOther(""); }}>{buddies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
        {own.length > 1 && <Field label="Your team">{(id) => <select id={id} value={a?.id ?? ""} onChange={(e) => setMine(e.target.value)}>{own.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}</Field>}
        {theirs.length > 1 && <Field label="Their team">{(id) => <select id={id} value={b?.id ?? ""} onChange={(e) => setOther(e.target.value)}>{theirs.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select>}</Field>}</div>
      {!a ? <Empty title="Add your team" body="You only do this once." action="Add my team" onGo={() => { sessionStart("mine"); go("rosters"); }} />
        : !b ? <Empty title={`${who?.name ?? "Your buddy"} hasn't shared a team`} body={offline ? "You're offline, and teams buddies share aren't kept on this device." : !ready ? "Checking." : "Ask to see their team, or build the matchup by hand."} action="Sharing" onGo={() => go("buddies")} second="Open the builder" onSecond={() => { pickRecipient(buddy); go("builder"); }} /> : <>
          <div className="controls sets"><label className="mini"><span className="sr">Stat</span><select value={stat} onChange={(e) => setStat(e.target.value)}>{STAT_CHOICES.map((v) => <option key={v} value={v}>{statName(v)}</option>)}</select></label><label className="mini"><span className="sr">Kind</span><select value={shape} onChange={(e) => setShape(e.target.value)}>{KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
            <button type="button" className="textlink" aria-pressed={fav === stat && !!stat} disabled={!stat} onClick={() => { update((x) => ({ ...x, settings: { ...x.settings, favorite: fav === stat ? "" : stat } })); say(fav === stat ? "Favorite removed" : `${statName(stat)} is your favorite`); }}>{fav === stat && stat ? "Favorite stat ✓" : "Make favorite"}</button></div>
          {list.length > 0 ? <ul className="matchups quick">{list.map((x) => <QuickRow key={x.key} x={x} s={s} onPick={() => { rememberPair(buddy, a.id, b.id); startFrom(x, s.builder.points || 10); }} />)}</ul>
            : done ? <Empty title="Nothing fits right now" body="Everyone may have kicked off already, or need projections. Try another stat or week." action="All matchups" onGo={() => go("matchups")} /> : <div className="skeleton" role="status"><span className="sr">Working out matchups</span><i /><i /><i /></div>}
          <p className="hint">Everyone listed plays in week {s.week} and has a projection. Tap one to set your own line. {fav ? `${statName(fav)} comes up a little more often because it's your favorite. ` : ""}Chances are estimates.</p>
          {skipped.length > 0 && <details className="why"><summary>{skipped.length} player{skipped.length > 1 ? "s" : ""} left out</summary><ul className="assume">{skipped.map((x) => <li key={x}>{x}.</li>)}</ul></details>}
          <button type="button" className="textlink" onClick={() => { pickRecipient(buddy); update((x) => ({ ...x, rosterA: a.id, rosterB: b.id })); go("matchups"); }}>See every matchup and filter</button>
          <section className="finish"><h2>Saved setups</h2>{s.templates.length > 0 && <ul className="ruled">{s.templates.map((t) => <li key={t.name} className="grant"><span className="who"><b>{t.name}</b><small>{statName(t.stat)}, {KINDS.find(([v]) => v === t.shape)?.[1].toLowerCase()}, {t.points} points</small></span><button type="button" onClick={() => load(t)}>Use</button><button type="button" className="textlink" aria-label={`Delete ${t.name}`} onClick={() => update((x) => ({ ...x, templates: x.templates.filter((y) => y.name !== t.name) }))}>Delete</button></li>)}</ul>}
            <form className="row" onSubmit={(e) => { e.preventDefault(); const n = name.trim(); if (!n) return; update((x) => ({ ...x, templates: [...x.templates.filter((y) => y.name !== n), { name: n, stat, shape: shape as Template["shape"], points: x.builder.points || 10 }].slice(-12) })); setName(""); say("Setup saved"); }}><input aria-label="Name this setup" placeholder="Name this setup" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} /><button type="submit" disabled={!name.trim()}>Save setup</button></form>
            <p className="hint">A setup keeps the stat, kind and points only. Players, lines and odds are worked out fresh, and nothing is sent until you send it.</p></section></>}
    </>
  );
}
