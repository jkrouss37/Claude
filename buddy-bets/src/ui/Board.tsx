import { useEffect, useMemo, useState } from "react";
import { withDemo } from "../data/demo.ts";
import { createChallenge, lineSentence, snapshot } from "../domain/challenge.ts";
import { type Category, getStat, POSITIONS, type Position } from "../domain/stats.ts";
import { type SortKey, pick, type Shape, suggest, type Suggestion } from "../domain/suggest.ts";
import { type AppState, emptyBuilder, type Roster } from "../domain/types.ts";
import { dec, neg, signed } from "../engine/decimal.ts";
import { formatOdds, formatProb } from "../engine/odds.ts";
import { buildModel, type ModelResult, priceLine } from "../engine/price.ts";
import { findPlayer, recentTotals } from "../domain/nfl.ts";
import { heldNfl } from "../providers/nfl.ts";
import { retryFill, useFill } from "../state/autofill.ts";
import { modelInput, rosterPlayers } from "../state/select.ts";
import { say, update, useApp } from "../state/store.ts";
import { Face, fmt, go, Mark, Tag, when } from "./bits.tsx";

const CHIPS = ["Suggested", "Player vs Player", "Group vs Group", "Fantasy Points", "Yardage", "Touchdowns", "Receptions", "Passing", "Rushing", "Other"] as const;
type Chip = (typeof CHIPS)[number];
const YARDS = ["passYds", "rushYds", "recYds", "scrim", "passRushYds"];
const FILTER: Record<Chip, { shape?: Shape; categories?: Category[]; statIds?: string[] }> = {
  Suggested: {}, "Player vs Player": { shape: "players" }, "Group vs Group": { shape: "groups" }, "Fantasy Points": { categories: ["Fantasy"] }, Yardage: { statIds: YARDS },
  Touchdowns: { statIds: ["passTD", "rushTD", "recTD", "offTD", "passRushTD"] }, Receptions: { statIds: ["rec", "tgt"] }, Passing: { categories: ["Passing"] }, Rushing: { categories: ["Rushing"] }, Other: { categories: ["Other", "Combined"], statIds: ["touches", "offTD", "passRushTD", "fg", "xp", "sacks", "tackles"] },
};
export const SCORING = [["ppr", "Full PPR"], ["half", "Half PPR"], ["standard", "Standard"], ["custom", "Your scoring"]] as const;
const FANTASY = { ppr: "fpPPR", half: "fpHalf", standard: "fpStd", custom: "fpCustom" } as const;

export const rosterOwner = (s: AppState, id: string | null): string => s.rosters.find((r) => r.id === id)?.owner ?? "";

/** Prices one card at a time so the board stays responsive. */
function usePrices(list: Suggestion[], s: AppState): Map<string, ModelResult> {
  const [got, setGot] = useState<{ key: string; map: Map<string, ModelResult> }>({ key: "", map: new Map() });
  const key = useMemo(() => ({ list, p: s.projections, q: s.quotes, c: s.settings, w: s.week }), [list, s.projections, s.quotes, s.settings, s.week]);
  useEffect(() => {
    let stop = false;
    const map = new Map<string, ModelResult>();
    const step = (i: number) => {
      if (stop || i >= list.length) return;
      const x = list[i];
      map.set(x.key, buildModel(modelInput(s, x.sideA, x.sideB, x.statId)));
      setGot({ key: "", map: new Map(map) });
      setTimeout(() => step(i + 1), 0);
    };
    setGot({ key: "", map: new Map() });
    const t = setTimeout(() => step(0), 0);
    return () => { stop = true; clearTimeout(t); };
  }, [key]);
  return got.map;
}

export const openInBuilder = (x: { sideA: string[]; sideB: string[]; statId: string; line: string }): void => {
  update((s) => ({ ...s, builder: { ...emptyBuilder(), points: s.builder.points, sideA: x.sideA, sideB: x.sideB, statId: x.statId, line: x.line } }));
  go("builder");
};

export function Welcome() {
  return (
    <section className="welcome">
      <span className="wordmark"><Mark />Buddy Bets</span>
      <h1>Don’t beat the book. <br />Beat your buddies.</h1>
      <p>Snap a screenshot of two fantasy rosters and get matchups built from this season's stats. Slide any line until you both like it, and the odds move with you. It's for points and pride, never money.</p>
      <div className="stack">
        <button type="button" className="go" onClick={() => { sessionStart("mine"); go("rosters"); }}>Add your roster</button>
        <button type="button" onClick={() => { sessionStart("friend"); go("rosters"); }}>Add a friend's roster</button>
        <button type="button" onClick={() => go("buddies")}>Link up with a buddy</button>
        <button type="button" className="ghost" onClick={() => { update(withDemo); say("Demo loaded. Every player in it is made up."); go("matchups"); }}>Try the demo with made-up players</button>
      </div>
    </section>
  );
}
/** Which roster form to open when the Rosters screen appears. */
export let pendingAdd: "mine" | "friend" | null = null;
export const sessionStart = (w: "mine" | "friend" | null): void => { pendingAdd = w; };

export function Board() {
  const s = useApp();
  const [chip, setChip] = useState<Chip>("Suggested");
  const [sort, setSort] = useState<SortKey>("best");
  const [pos, setPos] = useState<Position | "">("");
  const [same, setSame] = useState(false);
  const [find, setFind] = useState("");
  const [limit, setLimit] = useState(12);
  const rA = s.rosters.find((r) => r.id === s.rosterA) ?? null;
  const rB = s.rosters.find((r) => r.id === s.rosterB) ?? null;
  const scoring = rA?.scoring ?? "ppr";

  const all = useMemo(() => {
    if (!rA || !rB) return [];
    const f = FILTER[chip];
    return suggest(rosterPlayers(s, rA.id, s.bench), rosterPlayers(s, rB.id, s.bench), {
      categories: chip === "Other" ? null : f.categories ?? null, statIds: f.statIds, shape: f.shape ?? null, custom: s.settings.customScoring, fantasyStat: FANTASY[scoring], limit,
      anchors: s.quotes.filter((q) => q.week === s.week && q.season === s.season).map((q) => ({ ...q, line: Number(q.lineA) })),
    });
  }, [s.players, s.projections, s.rosters, s.quotes, s.settings.customScoring, s.week, s.season, s.bench, rA, rB, chip, scoring]);
  const q = find.trim().toLowerCase();
  const matching = useMemo(() => all.filter((x) => {
    const ids = [...x.sideA, ...x.sideB];
    return (!same || x.sameGame) && (!pos || ids.some((i) => s.players[i]?.position === pos)) && (!q || ids.some((i) => s.players[i]?.name.toLowerCase().includes(q)));
  }), [all, same, pos, q, s.players]);
  const shown = useMemo(() => pick(matching, sort, limit, !q), [matching, sort, limit, q]);
  const prices = usePrices(shown, s);

  const fillState = useFill();
  if (!s.rosters.length) return <Welcome />;
  const set = (k: "rosterA" | "rosterB", v: string) => update((x) => (k === "rosterA" ? { ...x, rosterA: v, rosterB: x.rosterB === v ? x.rosterA : x.rosterB } : { ...x, rosterB: v, rosterA: x.rosterA === v ? x.rosterB : x.rosterA }));
  const setScoring = (v: string) => update((x) => ({ ...x, rosters: x.rosters.map((r) => (r.id === x.rosterA || r.id === x.rosterB ? { ...r, scoring: v as Roster["scoring"] } : r)) }));

  const projected = [...new Set([...(rA?.slots ?? []), ...(rB?.slots ?? [])].map((x) => x.playerId))];
  const times = projected.map((i) => s.projections[`${i}|${s.season}|${s.week}`]).filter((p) => p && Object.keys(p.comps).length).map((p) => p.updatedAt).sort();
  const fromStats = projected.some((i) => s.projections[`${i}|${s.season}|${s.week}`]?.origin === "stats");
  const gaps = projected.map((i) => fillState.missing[i]).filter((x): x is string => !!x);
  const options = <><option value="">Choose a roster</option>{s.rosters.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</>;

  return (
    <>
      <div className="topbar"><span className="wordmark"><Mark />Buddy Bets</span><WeekPick /></div>
      <header className="versus">
        <h1 className="sr">Matchups</h1>
        <label className="team a"><span>{rA?.owner ?? "Side A"}</span><select value={s.rosterA ?? ""} onChange={(e) => set("rosterA", e.target.value)}>{options}</select></label>
        <span className="vs" aria-hidden="true">vs</span>
        <label className="team b"><span>{rB?.owner ?? "Side B"}</span><select value={s.rosterB ?? ""} onChange={(e) => set("rosterB", e.target.value)}>{options}</select></label>
      </header>
      <p className="fresh">{(rA?.demo || rB?.demo) && <b>Demo data, all made up. </b>}{times.length ? `Projections for ${times.length} of ${projected.length} players, oldest ${when(times[0])}.` : fillState.state === "loading" ? "Getting this season's stats." : "No numbers for this week yet."}{fromStats && fillState.throughWeek !== null ? ` Based on NFL stats through week ${fillState.throughWeek}.` : ""}</p>
      {gaps.length > 0 && <details className="why filters"><summary>{gaps.length} player{gaps.length > 1 ? "s" : ""} without an estimate</summary><ul className="assume">{gaps.map((g) => <li key={g}>{g}</li>)}</ul></details>}
      <div className="chips" role="group" aria-label="Kind of matchup">{CHIPS.map((c) => <button type="button" key={c} aria-pressed={c === chip} onClick={() => { setChip(c); setLimit(12); }}>{c}</button>)}</div>
      <details className="why filters"><summary>Search and filter<span className="conf">{[SCORING.find(([k]) => k === scoring)![1], s.bench ? "bench in" : "", pos, same ? "same game" : "", q ? `“${q}”` : ""].filter(Boolean).join(", ")}</span></summary>
        <div className="controls">
          <label className="search"><span className="sr">Search players</span><input type="search" value={find} placeholder="Search players" onChange={(e) => setFind(e.target.value)} /></label>
          <label className="mini"><span>Scoring</span><select value={scoring} onChange={(e) => setScoring(e.target.value)}>{SCORING.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
          <label className="mini"><span>Sort</span><select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}><option value="best">Best mix</option><option value="closest">Closest</option><option value="volume">Biggest totals</option><option value="variance">Most unpredictable</option></select></label>
          <label className="mini"><span>Position</span><select value={pos} onChange={(e) => setPos(e.target.value as Position | "")}><option value="">Any</option>{POSITIONS.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="check"><input type="checkbox" checked={s.bench} onChange={(e) => update((x) => ({ ...x, bench: e.target.checked }))} />Include bench</label>
          <label className="check"><input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} />Same game only</label>
        </div></details>
      {!rA || !rB ? <Empty title="Pick two rosters" body="Matchups need a roster on each side." action="Add a roster" onGo={() => { sessionStart(rA ? "friend" : "mine"); go("rosters"); }} />
        : !times.length && fillState.state === "loading" ? <section className="empty" role="status"><h2>Building your matchups</h2><p>Reading this season's stats for your players.</p><progress /></section>
          : !times.length && fillState.state === "error" ? <Empty title="Couldn't get season stats" body={`${fillState.message} You can try again, or enter projections yourself.`} action="Try again" onGo={retryFill} />
          : !times.length ? <Empty title="No odds without projections" body={`Nobody on these rosters has numbers for week ${s.week}. Check the names and teams, or add projections yourself.`} action="Open rosters" onGo={() => go("rosters")} />
          : !shown.length ? <Empty title="No matchups fit" body="Try another filter, include the bench, or build your own." action="Open the builder" onGo={() => go("builder")} />
            : <><ul className="board">{shown.map((x) => <Card key={x.key} x={x} m={prices.get(x.key)} s={s} />)}</ul>
              {matching.length > shown.length && !q && <button type="button" className="more-btn" onClick={() => setLimit(limit + 12)}>Show more</button>}</>}
    </>
  );
}

export function WeekPick() {
  const s = useApp();
  return <label className="mini"><span>Week</span><select value={s.week} onChange={(e) => update((x) => ({ ...x, week: Number(e.target.value) }))}>{Array.from({ length: 22 }, (_, i) => <option key={i} value={i + 1}>{i + 1}, {s.season}</option>)}</select></label>;
}

export const Empty = ({ title, body, action, onGo }: { title: string; body: string; action?: string; onGo?: () => void }) => (
  <section className="empty"><h2>{title}</h2><p>{body}</p>{action && <button type="button" className="go" onClick={onGo}>{action}</button>}</section>
);

function Card({ x, m, s }: { x: Suggestion; m: ModelResult | undefined; s: AppState }) {
  const stat = getStat(x.statId);
  const names = (ids: string[]) => ids.map((i) => s.players[i]).filter(Boolean);
  const A = names(x.sideA);
  const B = names(x.sideB);
  const demo = [...A, ...B].some((p) => p.demo);
  const H = dec(x.line);
  const q = m?.ok ? priceLine(m, H) : null;
  const o = s.settings.odds;
  // Real recent totals are the best argument for or against a line.
  const nfl = heldNfl(s.season);
  const lately = (p: (typeof A)[number]) => { const f = nfl && !p.demo ? findPlayer(nfl, p.name, p.position, p.team) : null; return f && "player" in f ? recentTotals(nfl!.data, f.player.id, stat, s.week, 4) : null; };
  const la = A.length === 1 && B.length === 1 ? lately(A[0]) : null;
  const lb = la ? lately(B[0]) : null;
  const form = la && lb ? `Last ${Math.max(la.length, lb.length)} games: ${la.join(", ")} against ${lb.join(", ")}. ` : "";
  const saveDraft = () => {
    if (!m?.ok || !q) return;
    const players = (ps: typeof A) => ps.map((p) => ({ id: p.id, name: p.name, position: p.position, team: p.team, projected: m.perPlayer[p.id] ?? null }));
    const c = createChallenge({ season: s.season, week: s.week, statId: x.statId, scoring: modelInput(s, x.sideA, x.sideB, x.statId).scoring, sideA: players(A), sideB: players(B), nameA: rosterOwner(s, s.rosterA) || "Side A", nameB: rosterOwner(s, s.rosterB) || "Side B", line: String(x.line), points: s.builder.points, snapshot: snapshot(m, q), demo });
    update((v) => ({ ...v, challenges: [c, ...v.challenges] }));
    say("Saved to Challenges as a draft");
  };
  const side = (ps: typeof A, line: string, k: "a" | "b", prob: number | null, fair: number | null) => (
    <div className={`side ${k}`}>
      <span className="faces">{ps.map((p) => <Face key={p.id} name={p.name} side={k} />)}</span>
      <span className="who"><b>{ps.map((p) => p.name).join(" + ")}</b><small>{ps.map((p) => [p.position, p.team].filter(Boolean).join(" ")).join(", ")}</small></span>
      <span className="ln">{line}</span>
      <span className="px"><b>{q ? formatOdds(fair, o) : "…"}</b><small>{q ? formatProb(prob) : "pricing"}</small></span>
    </div>
  );
  return (
    <li className="card">
      <div className="card-top"><h2>{stat.label}</h2>{m?.ok && <Tag p={m.provenance} demo={demo} />}</div>
      {side(A, x.line === 0 ? "even" : signed(H), "a", q?.pA ?? null, q?.qA ?? null)}
      <Split a={q?.pA ?? 0.5} push={q?.pPush ?? 0} />
      {side(B, x.line === 0 ? "even" : signed(neg(H)), "b", q?.pB ?? null, q?.qB ?? null)}
      <p className="meta">{m && !m.ok ? m.reason : m ? `${lineSentence({ nameA: "", line: String(x.line), sideA: A, statId: x.statId })}. Projected ${fmt(m.meanA)} to ${fmt(m.meanB, stat)}${q && q.pPush >= 0.001 ? `, ${formatProb(q.pPush)} push` : ""}. ${form}${m.confidence === "low" ? "Low" : "Medium"} confidence.` : "Working out the odds."}</p>
      <div className="row"><button type="button" className="go" onClick={() => openInBuilder({ ...x, line: String(x.line) })} aria-label={`Change the line: ${A.map((p) => p.name).join(" and ")} against ${B.map((p) => p.name).join(" and ")}, ${stat.label}`}>Change the line</button><button type="button" disabled={!m?.ok} onClick={saveDraft}>Save draft</button></div>
    </li>
  );
}

export const Split = ({ a, push }: { a: number; push: number }) => <div className="split" aria-hidden="true"><i className="a" style={{ flexGrow: a }} />{push > 0 && <i className="p" style={{ flexGrow: push }} />}<i className="b" style={{ flexGrow: Math.max(0, 1 - a - push) }} /></div>;
