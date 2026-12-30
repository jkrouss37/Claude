import { useEffect, useMemo, useRef, useState } from "react";
import { withDemo } from "../data/demo.ts";
import { findPlayer, recentTotals } from "../domain/nfl.ts";
import { shortNames } from "../domain/rule.ts";
import { type Category, getStat, POSITIONS, type Position } from "../domain/stats.ts";
import { pick, type Shape, type SortKey, suggest, type Suggestion } from "../domain/suggest.ts";
import { type AppState, emptyBuilder, type Roster } from "../domain/types.ts";
import { dec, signed } from "../engine/decimal.ts";
import { buildModel, type ModelResult } from "../engine/price.ts";
import { heldNfl } from "../providers/nfl.ts";
import { retryFill, useFill } from "../state/autofill.ts";
import { modelInput, rosterPlayers } from "../state/select.ts";
import { isShared, useAll } from "../state/shared.ts";
import { say, update, useApp } from "../state/store.ts";
import { type Corner, Hero, MiniHero } from "./art.tsx";
import { RecipientBar } from "./Buddies.tsx";
import { sawChange, useSocial } from "../net/social.ts";
import { fmt, go, type View, when } from "./bits.tsx";
import { InPlay } from "./Challenges.tsx";
import { LineEditor, useModel } from "./line.tsx";
import { Review } from "./review.tsx";
import { ProjectionEditor } from "./Rosters.tsx";

const YARDS = ["passYds", "rushYds", "recYds", "scrim", "passRushYds"];
const TDS = ["passTD", "rushTD", "recTD", "offTD", "passRushTD"];
const OTHER = ["touches", "offTD", "passRushTD", "fg", "xp", "sacks", "tackles"];
interface Filter { shape?: Shape; categories?: Category[]; statIds?: string[]; size?: number }
const FILTER: Record<string, Filter> = {
  Suggested: {}, Yards: { statIds: YARDS }, Points: { categories: ["Fantasy"] }, TDs: { statIds: TDS }, "2 vs 1": { shape: "groups", size: 3 },
  "Player vs player": { shape: "players" }, "Group vs group": { shape: "groups" }, Receptions: { statIds: ["rec", "tgt"] }, Passing: { categories: ["Passing"] }, Rushing: { categories: ["Rushing"] }, "Everything else": { statIds: OTHER },
};
const TABS = ["Suggested", "Yards", "Points", "TDs", "2 vs 1"];
export const SCORING = [["ppr", "Full PPR"], ["half", "Half PPR"], ["standard", "Standard"], ["custom", "Your scoring"]] as const;
const FANTASY = { ppr: "fpPPR", half: "fpHalf", standard: "fpStd", custom: "fpCustom" } as const;
const PAGE = 12;
export const rosterOwner = (s: AppState, id: string | null): string => s.rosters.find((r) => r.id === id)?.owner ?? "";

const fits = (f: Filter, x: Suggestion): boolean => {
  const n = x.sideA.length + x.sideB.length;
  return (!f.statIds || f.statIds.includes(x.statId)) && (!f.categories || f.categories.includes(getStat(x.statId).category)) && (!f.shape || (f.shape === "groups" ? n > 2 : n === 2)) && (!f.size || n === f.size);
};

/** Which roster form to open when the Rosters screen appears. */
export let pendingAdd: "mine" | "friend" | null = null;
export const sessionStart = (w: "mine" | "friend" | null, back: View | null = null): void => { pendingAdd = w; if (w) comeBack = back; };
/** Where to go once that roster is saved. */
export let comeBack: View | null = null;
export const cameBack = (): void => { comeBack = null; };
const addTeam = (w: "mine" | "friend") => () => { sessionStart(w); go("rosters"); };

/* What you were looking at: filters, chosen row, and lines you've moved. Lasts for this visit. */
interface Kept { tab: string; sort: SortKey; pos: Position | ""; same: boolean; find: string; limit: number; sel: string; lines: Record<string, string>; week: string }
const FRESH: Kept = { tab: "Suggested", sort: "best", pos: "", same: false, find: "", limit: PAGE, sel: "", lines: {}, week: "" };
const KEEP = "buddy-bets.board";
let kept: Kept = (() => { try { return { ...FRESH, ...(JSON.parse(sessionStorage.getItem(KEEP) ?? "{}") as Partial<Kept>) }; } catch { return FRESH; } })();
if (!FILTER[kept.tab]) kept = FRESH;

/** Prices one row at a time so the board stays responsive, and drops answers that arrive late. */
function usePrices(list: Suggestion[], s: AppState): Map<string, ModelResult> {
  const [got, setGot] = useState<Map<string, ModelResult>>(new Map());
  useEffect(() => {
    let stop = false;
    const map = new Map<string, ModelResult>();
    const step = (i: number) => {
      if (stop || i >= list.length) return;
      const x = list[i];
      map.set(x.key, buildModel(modelInput(s, x.sideA, x.sideB, x.statId)));
      setGot(new Map(map));
      setTimeout(() => step(i + 1), 0);
    };
    const t = setTimeout(() => step(0), 0);
    return () => { stop = true; clearTimeout(t); };
  }, [list, s.projections, s.quotes, s.settings, s.week, s.season]);
  return got;
}

const narrow = () => window.matchMedia("(max-width: 800px)").matches;
/** Some embedded viewers refuse history changes. Then Back is just the button on the page. */
const mark = (): boolean => { try { history.pushState({ bbEdit: true }, "", "#matchups"); return true; } catch { return false; } };
const wasEditing = () => !!(history.state as { bbEdit?: boolean } | null)?.bbEdit;

export function Board() {
  const s = useAll();
  const social = useSocial();
  const asked = social.asks.filter((a) => !a.mine).length;
  const [k, setK] = useState<Kept>(kept);
  const keep = (p: Partial<Kept>) => setK((x) => ({ ...x, ...p }));
  useEffect(() => { kept = k; try { sessionStorage.setItem(KEEP, JSON.stringify(k)); } catch { /* fine without it */ } }, [k]);
  const [filters, setFilters] = useState(false);
  const [editing, setEditing] = useState(wasEditing);
  const [review, setReview] = useState(false);
  const [edit, setEdit] = useState<string | null>(null);
  const [past, setPast] = useState(false);
  const heroEnd = useRef<HTMLDivElement | null>(null);
  const scroll = useRef(0);
  const backBtn = useRef<HTMLButtonElement | null>(null);
  const rA = s.rosters.find((r) => r.id === s.rosterA) ?? null;
  const rB = s.rosters.find((r) => r.id === s.rosterB) ?? null;
  const lost = (isShared(s.rosterB) && !rB) || (isShared(s.rosterA) && !rA);
  const scoring = rA?.scoring ?? "ppr";
  const filter = FILTER[k.tab];

  const find = (f: Filter) => (!rA || !rB ? [] : suggest(rosterPlayers(s, rA.id, s.bench), rosterPlayers(s, rB.id, s.bench), {
    categories: f.categories ?? null, statIds: f.statIds, shape: f.shape ?? null, custom: s.settings.customScoring, fantasyStat: FANTASY[scoring], limit: k.limit,
    anchors: s.quotes.filter((q) => q.week === s.week && q.season === s.season).map((q) => ({ ...q, line: Number(q.lineA) })),
  }));
  const deps = [s.players, s.projections, s.rosters, s.quotes, s.settings.customScoring, s.week, s.season, s.bench, rA, rB, scoring];
  const base = useMemo(() => find({}), deps);
  const all = useMemo(() => find(filter).filter((x) => fits(filter, x)), [...deps, k.tab]);
  const text = k.find.trim().toLowerCase();
  const matching = useMemo(() => all.filter((x) => {
    const ids = [...x.sideA, ...x.sideB];
    return (!k.same || x.sameGame) && (!k.pos || ids.some((i) => s.players[i]?.position === k.pos)) && (!text || ids.some((i) => s.players[i]?.name.toLowerCase().includes(text)));
  }), [all, k.same, k.pos, text, s.players]);
  const shown = useMemo(() => pick(matching, k.sort, k.limit, !text), [matching, k.sort, k.limit, text]);
  const prices = usePrices(shown, s);
  const fillState = useFill();
  // A buddy's new lineup can drop the matchup you're working on. Keep it in front of you, and say so.
  const held = useRef<Suggestion | null>(null);
  const found = shown.find((x) => x.key === k.sel) ?? null;
  const gone = !found && !!k.sel && held.current?.key === k.sel && (editing || review) && held.current.sideA.concat(held.current.sideB).every((i) => s.players[i]) ? held.current : null;
  const cur = found ?? gone ?? shown[0] ?? null;
  if (found) held.current = found;
  // Moved lines belong to the week they were set for.
  const stamp = `${s.season}|${s.week}`;
  const lineOf = (x: Suggestion): string => (k.week === stamp && k.lines[x.key]) || String(x.line);

  useEffect(() => {
    const el = heroEnd.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => setPast(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [!!s.rosters.length]);
  useEffect(() => {
    const back = () => {
      if (wasEditing()) { setEditing(true); return; }
      setEditing((was) => {
        if (was) requestAnimationFrame(() => { window.scrollTo(0, scroll.current); document.querySelector<HTMLElement>('.matchup[aria-pressed="true"]')?.focus({ preventScroll: true }); });
        return false;
      });
    };
    const home = () => { if (wasEditing()) history.back(); else back(); };
    window.addEventListener("popstate", back);
    window.addEventListener("bb-home", home);
    return () => { window.removeEventListener("popstate", back); window.removeEventListener("bb-home", home); };
  }, []);
  const choose = (x: Suggestion) => {
    keep({ sel: x.key });
    if (!narrow()) return;
    scroll.current = window.scrollY;
    mark();
    setEditing(true);
    requestAnimationFrame(() => { window.scrollTo(0, 0); backBtn.current?.focus({ preventScroll: true }); });
  };

  const set = (side: "rosterA" | "rosterB", v: string) => update((x) => (side === "rosterA" ? { ...x, rosterA: v, rosterB: x.rosterB === v ? x.rosterA : x.rosterB } : { ...x, rosterB: v, rosterA: x.rosterA === v ? x.rosterB : x.rosterA }));
  const setScoring = (v: string) => update((x) => ({ ...x, rosters: x.rosters.map((r) => (r.id === x.rosterA || r.id === x.rosterB ? { ...r, scoring: v as Roster["scoring"] } : r)) }));
  const corner = (side: "rosterA" | "rosterB", r: Roster | null): Corner => ({
    owner: r?.owner ?? "", name: r?.name ?? "", add: side === "rosterA" ? "Add your roster" : "Add your friend's roster", onAdd: addTeam(side === "rosterA" ? "mine" : "friend"),
    picker: r ? <select value={r.id} onChange={(e) => { if (e.target.value === "+") addTeam(side === "rosterA" ? "mine" : "friend")(); else set(side, e.target.value); }}>{s.rosters.some((x) => isShared(x.id)) ? <><optgroup label="On this device">{s.rosters.filter((x) => !isShared(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.owner})</option>)}</optgroup><optgroup label="Shared by buddies">{s.rosters.filter((x) => isShared(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.owner})</option>)}</optgroup></> : s.rosters.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.owner})</option>)}<option value="+">Add a roster…</option></select> : null,
  });
  const hero = <><Hero a={corner("rosterA", rA)} b={corner("rosterB", rB)} /><div ref={heroEnd} /></>;
  const demoBtn = <button type="button" onClick={() => { update(withDemo); say("Demo loaded. Every player in it is made up."); }}>Try demo</button>;

  if (!s.rosters.length && !lost) return (
    <section className="setup">
      <RecipientBar />
      <h1>Don’t beat the book. <br />Beat your buddies.</h1>
      <p>Compare two fantasy teams, set a line you both like, and play for bragging rights.</p>
      <div className="row"><button type="button" className="go" onClick={addTeam("mine")}>Add your roster</button>{demoBtn}</div>
      {hero}
      <button type="button" className="textlink" onClick={() => go("buddies")}>Link up with a buddy</button>
    </section>
  );

  const projected = [...new Set([...(rA?.slots ?? []), ...(rB?.slots ?? [])].map((x) => x.playerId))];
  const times = projected.map((i) => s.projections[`${i}|${s.season}|${s.week}`]).filter((p) => p && Object.keys(p.comps).length).map((p) => p.updatedAt).sort();
  const fromStats = projected.some((i) => s.projections[`${i}|${s.season}|${s.week}`]?.origin === "stats");
  const gaps = projected.filter((i) => fillState.missing[i]);
  const narrowed = !!(k.pos || k.same || text);
  const clear = () => keep({ tab: "Suggested", pos: "", same: false, find: "", limit: PAGE, sort: "best" });
  const tabs = TABS.filter((t) => t === "Suggested" || t === k.tab || base.some((x) => fits(FILTER[t], x)));
  const noNumbers = !times.length;

  return (
    <div className={editing && cur ? "board editing" : "board"}>
      <div className="title-row intro"><h1>Matchups</h1><div className="row shortcuts"><button type="button" onClick={() => go("buddies")}>Buddies{asked > 0 && <b className="count" aria-label={`${asked} request${asked > 1 ? "s" : ""}`}>{asked}</b>}</button><button type="button" onClick={() => go("rosters")}>View rosters</button></div></div>
      <RecipientBar />
      <SharedNews />
      {hero}
      {past && rA && rB && !editing && <MiniHero a={rA.name} b={rB.name} />}
      <div className="controls sets">
        <WeekPick />
        <label className="mini"><span className="sr">Scoring</span><select value={scoring} onChange={(e) => setScoring(e.target.value)}>{SCORING.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={s.bench} onChange={(e) => update((x) => ({ ...x, bench: e.target.checked }))} />Bench</label>
        <button type="button" className="textlink" aria-expanded={filters} onClick={() => setFilters(!filters)}>Filters{narrowed || k.sort !== "best" ? " (on)" : ""}</button>
      </div>
      {filters && <div className="controls panel-filters" role="group" aria-label="Filters">
        <label className="mini"><span>Show</span><select value={k.tab} onChange={(e) => keep({ tab: e.target.value, limit: PAGE })}>{Object.keys(FILTER).map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="mini"><span>Sort</span><select value={k.sort} onChange={(e) => keep({ sort: e.target.value as SortKey })}><option value="best">Best mix</option><option value="closest">Closest</option><option value="volume">Biggest totals</option><option value="variance">Most unpredictable</option></select></label>
        <label className="mini"><span>Position</span><select value={k.pos} onChange={(e) => keep({ pos: e.target.value as Position | "" })}><option value="">Any</option>{POSITIONS.map((p) => <option key={p}>{p}</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={k.same} onChange={(e) => keep({ same: e.target.checked })} />Same game only</label>
        <label className="search"><span className="sr">Search players</span><input type="search" value={k.find} placeholder="Search players" onChange={(e) => keep({ find: e.target.value })} /></label>
        <button type="button" className="textlink" onClick={clear}>Clear filters</button>
      </div>}

      {lost ? <Empty title="That team isn't shared with you now" body={social.offline ? "Teams buddies share aren't kept on this device. Reconnect to see it again." : !social.ready && social.me ? "Checking with your buddy." : "Your buddy stopped sharing it, or it was removed. Challenges you've both accepted haven't changed."} action="See buddies" onGo={() => go("buddies")} />
        : !rA || !rB ? <Empty title={rA ? "Now add your friend's roster" : "Add your roster"} body={rA ? `${rA.name} is ready. Matchups appear once there's a team on the other side.` : "Matchups need a team on each side."} action={rA ? "Add your friend's roster" : "Add your roster"} onGo={addTeam(rA ? "friend" : "mine")} />
        : noNumbers && fillState.state === "loading" ? <section className="empty" role="status"><h2>Building your matchups</h2><p>Reading this season's stats for your players.</p><progress /></section>
          : noNumbers && fillState.state === "error" ? <Empty title="Couldn't get season stats" body={`${fillState.message} You can try again, or enter projections yourself.`} action="Try again" onGo={retryFill} />
            : noNumbers ? <Empty title="No odds without projections" body={`Nobody on these rosters has numbers for week ${s.week}. Check the names and teams, or add projections yourself.`} action="Open rosters" onGo={() => go("rosters")} />
              : <div className="grid">
                <section className="list" aria-label="Matchups">
                  <div className="tabs" role="group" aria-label="Kind of matchup">{tabs.map((t) => <button type="button" key={t} aria-pressed={t === k.tab} onClick={() => keep({ tab: t, limit: PAGE, sel: "" })}>{t}</button>)}{!TABS.includes(k.tab) && <button type="button" aria-pressed onClick={() => setFilters(true)}>{k.tab}</button>}</div>
                  {!shown.length ? <Empty title="No matchups fit" body="Clear the filters, include the bench, or build your own." action="Clear filters" onGo={clear} second="Open the builder" onSecond={() => go("builder")} />
                    : <ul className="matchups">{shown.map((x) => <Row key={x.key} x={x} m={prices.get(x.key)} s={s} on={x === cur} line={lineOf(x)} onPick={() => choose(x)} />)}</ul>}
                  {matching.length > shown.length && !text && <button type="button" className="more-btn" onClick={() => keep({ limit: k.limit + PAGE })}>Show more</button>}
                  <p className="hint">{(rA.demo || rB.demo) && "Demo data, all made up. "}{`Numbers for ${times.length} of ${projected.length} players, oldest ${when(times[0])}.`}{fromStats && fillState.throughWeek !== null ? ` Based on NFL stats through week ${fillState.throughWeek}.` : ""}</p>
                  {gaps.length > 0 && <details className="gaps"><summary>{gaps.length} player{gaps.length > 1 ? "s" : ""} without numbers</summary><ul className="ruled">{gaps.map((i) => <li key={i}><button type="button" className="rowlink" onClick={() => setEdit(i)}><span className="who"><b>{s.players[i]?.name}</b><small>{fillState.missing[i]}</small></span><span className="act">Add numbers</span></button></li>)}</ul></details>}
                  <InPlay />
                </section>
                {gone && <p className="caution" role="status">A lineup changed while you had this open. Check these players before you send.</p>}
                {cur && <Editor key={cur.key} x={cur} s={s} line={lineOf(cur)} back={backBtn} onLine={(v) => setK((z) => ({ ...z, week: stamp, lines: { ...(z.week === stamp ? z.lines : {}), [cur.key]: v } }))} onEdit={setEdit} review={review} setReview={setReview} />}
              </div>}
      {edit && <ProjectionEditor id={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** Tell people when a buddy's lineup moved, without touching what they're editing. */
function SharedNews() {
  const { changed, shared } = useSocial();
  const t = shared.find((x) => changed.includes(x.key));
  return t ? <div className="notice row"><p><b className="handle">{t.ownerName}</b> changed the {t.name} lineup. Matchups below use the new one.</p><button type="button" className="textlink" onClick={() => sawChange(t.key)}>Got it</button></div> : null;
}

export function WeekPick() {
  const s = useApp();
  return <label className="mini week"><span className="sr">Week</span><select value={s.week} onChange={(e) => update((x) => ({ ...x, week: Number(e.target.value) }))}>{Array.from({ length: 22 }, (_, i) => <option key={i} value={i + 1}>Week {i + 1}, {s.season}</option>)}</select></label>;
}

export const Empty = ({ title, body, action, onGo, second, onSecond }: { title: string; body: string; action?: string; onGo?: () => void; second?: string; onSecond?: () => void }) => (
  <section className="empty"><h2>{title}</h2><p>{body}</p><div className="row">{action && <button type="button" className="go" onClick={onGo}>{action}</button>}{second && <button type="button" onClick={onSecond}>{second}</button>}</div></section>
);

const people = (s: AppState, ids: string[]) => ids.map((i) => s.players[i]).filter(Boolean);
export function Pair({ s, sideA, sideB, statId, m, full }: { s: AppState; sideA: string[]; sideB: string[]; statId: string; m: ModelResult | undefined; full?: boolean }) {
  const stat = getStat(statId);
  const one = (ids: string[], total: number | null, k: "a" | "b") => { const ps = people(s, ids); return <span className={k}><span className="score">{shortNames(ps)}</span>{full && <small>{ps.map((p) => [p.position, p.team].filter(Boolean).join(" ")).join(", ")}</small>}<small className="proj-total">{m?.ok ? `${fmt(total, stat)} projected` : m ? "no projection" : "working it out"}</small></span>; };
  return <span className="pair">{one(sideA, m?.ok ? m.meanA : null, "a")}<em aria-hidden="true">vs</em>{one(sideB, m?.ok ? m.meanB : null, "b")}</span>;
}

function Row({ x, m, s, on, line, onPick }: { x: Suggestion; m: ModelResult | undefined; s: AppState; on: boolean; line: string; onPick: () => void }) {
  const stat = getStat(x.statId);
  const names = (ids: string[]) => people(s, ids).map((p) => p.name).join(" and ");
  const shape = x.sideA.length + x.sideB.length > 2 ? `${x.sideA.length}v${x.sideB.length}` : "";
  return (
    <li><button type="button" className="matchup" aria-pressed={on} onClick={onPick}>
      <span className="sr">Change the line: {names(x.sideA)} against {names(x.sideB)}, {stat.label}{shape ? `, ${shape}` : ""}, side A at {signed(dec(line))}</span>
      <span aria-hidden="true"><span className="flex"><small className="kind">{stat.label}{shape && <i>{shape}</i>}</small><b className="aline">A {signed(dec(line))} <i>↗</i></b></span><Pair s={s} sideA={x.sideA} sideB={x.sideB} statId={x.statId} m={m} /></span>
    </button></li>
  );
}

function Editor({ x, s, line, onLine, onEdit, back, review, setReview }: { x: Suggestion; s: AppState; line: string; onLine: (v: string) => void; onEdit: (id: string) => void; back: { current: HTMLButtonElement | null }; review: boolean; setReview: (v: boolean) => void }) {
  const stat = getStat(x.statId);
  const model = useModel(s, x.sideA, x.sideB, x.statId);
  const [now, setNow] = useState<Parameters<typeof Review>[0]["q"]>(null);
  // Real recent totals are the best argument for or against a line.
  const nfl = heldNfl(s.season);
  const lately = (id: string) => { const p = s.players[id]; const f = nfl && p && !p.demo ? findPlayer(nfl, p.name, p.position, p.team) : null; return f && "player" in f ? recentTotals(nfl!.data, f.player.id, stat, s.week, 4) : null; };
  const la = x.sideA.length === 1 && x.sideB.length === 1 ? lately(x.sideA[0]) : null;
  const lb = la ? lately(x.sideB[0]) : null;
  return (
    <article className="editor" aria-label="Set the line">
      <button type="button" className="textlink mobile" ref={back} onClick={() => window.dispatchEvent(new Event("bb-home"))}>← All matchups</button>
      <div className="flex"><h2>Set the line</h2><small className="kind">{stat.label}</small></div>
      <Pair s={s} sideA={x.sideA} sideB={x.sideB} statId={x.statId} m={model} full />
      {la && lb && <p className="hint form">Last {Math.max(la.length, lb.length)} games: {la.join(", ")} against {lb.join(", ")}.</p>}
      <LineEditor s={s} sideA={x.sideA} sideB={x.sideB} statId={x.statId} model={model} line={line} onLine={onLine} onEdit={onEdit}
        actions={(ready, q) => <>
          <button type="button" className="go big-go" disabled={!ready} onClick={() => { setNow(q); setReview(true); }}>Review challenge →</button>
          <button type="button" className="textlink" onClick={() => { update((z) => ({ ...z, builder: { ...emptyBuilder(), points: z.builder.points, sideA: x.sideA, sideB: x.sideB, statId: x.statId, line } })); go("builder"); }}>Change players in the builder</button></>} />
      {review && <Review s={s} sideA={x.sideA} sideB={x.sideB} statId={x.statId} line={line} model={model} q={now} onClose={() => setReview(false)} />}
    </article>
  );
}
