import { useEffect, useMemo, useRef, useState } from "react";
import { withDemo, withoutDemo } from "../data/demo.ts";
import { newId } from "../domain/challenge.ts";
import { blankRow, blocking, commitRows, type DraftRow, exportRoster, fromHistory, importRoster, parseCsv, type ParseOutcome, parsePasted, reviewRows, rosterToCsv } from "../domain/roster.ts";
import { type Component, COMPONENTS, POSITIONS, type Position, relevantComponents } from "../domain/stats.ts";
import { type AppState, isBench, projKey, type Projection, type Roster } from "../domain/types.ts";
import { parseDec, toNum } from "../engine/decimal.ts";
import { type Finder, joinScan, matchRows, mergeScans, type Scan, scanText, type Teams } from "../domain/nfl.ts";
import { heldNfl, loadNfl } from "../providers/nfl.ts";
import { canRead, checkImage, readImage } from "../providers/ocr.ts";
import { byPoints, fantasyPoints } from "../state/select.ts";
import { useAll } from "../state/shared.ts";
import { say, update, useApp } from "../state/store.ts";
import { useSocial } from "../net/social.ts";
import { Clashes, Manage } from "./Sharing.tsx";
import { LinkedTeam, SleeperImport } from "./Sleeper.tsx";
import { Confirm, Dialog, Field, FileButton, fileSlug, go, Icon, Seg, TextOut, when } from "./bits.tsx";
import { cameBack, comeBack, Empty, pendingAdd, SCORING, sessionStart, WeekPick } from "./Board.tsx";

const SLOT_LIST = ["QB", "RB", "WR", "TE", "FLEX", "SF", "K", "DST", "DL", "LB", "DB", "BN", "IR"];
const SOURCE = { demo: "Demo", manual: "Typed in", csv: "CSV", paste: "Pasted", screenshot: "Screenshot", import: "Roster file" } as const;

export function Rosters() {
  const s = useApp();
  const [adding, setAdding] = useState<"mine" | "friend" | null>(pendingAdd);
  const [other, setOther] = useState<Handoff | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [gone, setGone] = useState<Roster | null>(null);
  const { shares } = useSocial();
  useEffect(() => sessionStart(null), []);
  const onJson = async (f: File) => {
    try {
      const d = importRoster(await f.text());
      const id = newId("r");
      update((x) => ({ ...x, players: { ...x.players, ...Object.fromEntries(d.players.map((p) => [p.id, p])) }, projections: { ...x.projections, ...Object.fromEntries(d.projections.map((p) => [projKey(p.playerId, p.season, p.week), p])) }, rosters: [...x.rosters, { ...d.roster, id, source: "import", importedAt: new Date().toISOString() }], rosterA: x.rosterA ?? id, rosterB: x.rosterA ? x.rosterB ?? id : x.rosterB }));
      say(`${d.roster.name} imported`);
    } catch (e) { say(`Not imported. ${(e as Error).message}`); }
  };
  if (adding) return <AddRoster key={adding} kind={adding} first={other} onDone={(rest) => { if (!rest && comeBack) { const v = comeBack; cameBack(); go(v); } setOther(rest ?? null); setAdding(rest ? (adding === "mine" ? "friend" : "mine") : null); }} />;
  const cur = s.rosters.find((r) => r.id === openId);
  if (cur) return <RosterDetail r={cur} onBack={() => setOpenId(null)} />;
  return (
    <>
      <div className="title-row"><h1>Rosters</h1><WeekPick /></div>
      <Clashes />
      {!s.rosters.length && <Empty title="Start with your roster" body="Then add a friend's, and the matchups fill in." />}
      <ul className="rosters">{s.rosters.map((r) => {
        const have = r.slots.filter((x) => Object.keys(s.projections[projKey(x.playerId, s.season, s.week)]?.comps ?? {}).length).length;
        const bench = r.slots.filter((x) => isBench(x.slot)).length;
        return (
          <li key={r.id} className="card"><div className="card-top"><h2>{r.name}</h2>{r.demo ? <span className="tag demo">Demo</span> : (r.id === s.rosterA || r.id === s.rosterB) && <span className="tag">On the board</span>}</div>
            <dl className="facts"><div><dt>Owner</dt><dd>{r.owner}</dd></div><div><dt>League</dt><dd>{r.league || "Not set"}, {r.season !== s.season ? `${r.season} season` : `week ${r.week}`}</dd></div><div><dt>Players</dt><dd>{r.slots.length - bench} active, {bench} bench</dd></div><div><dt>Scoring</dt><dd>{SCORING.find(([k]) => k === r.scoring)![1]}</dd></div><div><dt>Projections</dt><dd>{have} of {r.slots.length} for week {s.week}</dd></div><div><dt>{r.link ? "Sleeper" : SOURCE[r.source]}</dt><dd>{when(r.importedAt)}</dd></div></dl>
            <div className="row"><button type="button" className="go" onClick={() => setOpenId(r.id)} aria-label={`Edit ${r.name}`}>Edit</button><button type="button" onClick={() => setGone(r)} aria-label={`Remove ${r.name}`}>Remove</button></div></li>
        );
      })}</ul>
      <div className="row"><button type="button" className="go" onClick={() => setAdding("mine")}>Add your roster</button><button type="button" onClick={() => setAdding("friend")}>Add a friend's roster</button><FileButton label="Import roster file" accept=".json,application/json" onFile={(f) => void onJson(f)} />
        {s.rosters.some((r) => r.demo) ? <button type="button" onClick={() => { update((x) => withoutDemo(x)); say("Demo removed. Your own data is untouched."); }}>Remove demo</button> : <button type="button" onClick={() => { update(withDemo); say("Demo loaded. Every player in it is made up."); }}>Load demo</button>}</div>
      <p className="hint">Projections fill in by themselves from this season's stats. Tap a player to change them.</p>
      <p className="hint">Buddy Bets never asks for an ESPN, Yahoo, Sleeper or NFL password. Sleeper teams are read from public league pages. For ESPN and Yahoo, use screenshots.</p>
      {gone && <Confirm title={`Remove ${gone.name}?`} body={`${shares.some((x) => x.roster === gone.id) ? "Buddies you share it with will lose it too. " : ""}Saved challenges keep their own copy of the players. This can't be undone.`} action="Remove roster" onClose={() => setGone(null)} onYes={() => { update((x) => ({ ...x, rosters: x.rosters.filter((r) => r.id !== gone.id), rosterA: x.rosterA === gone.id ? null : x.rosterA, rosterB: x.rosterB === gone.id ? null : x.rosterB })); say("Roster removed"); }} />}
    </>
  );
}

/** The second team from a matchup, with the pictures it came from. */
interface Handoff { rows: DraftRow[]; images: string[] }
const MAX_IMAGES = 10;

type Method = "sleeper" | "screenshot" | "paste" | "csv" | "manual";

function AddRoster({ kind, first, onDone }: { kind: "mine" | "friend"; first: Handoff | null; onDone: (rest?: Handoff) => void }) {
  const s = useApp();
  const sleeper = useSocial().features.includes("sleeper");
  const [method, setMethod] = useState<Method>("screenshot");
  const [rows, setRows] = useState<DraftRow[] | null>(first?.rows ?? null);
  const [rest, setRest] = useState<DraftRow[] | null>(null);
  const [nfl, setNfl] = useState<Finder | null>(null);
  const [notes, setNotes] = useState<string[]>(first ? ["This is the other team from your screenshots. Check the names, then save."] : []);
  const [text, setText] = useState("");
  const [images, setImages] = useState<string[]>(first?.images ?? []);
  const [flipped, setFlipped] = useState(false);
  const [reader, setReader] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<{ p: number; label: string } | null>(null);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const [name, setName] = useState(kind === "mine" ? "My team" : "Friend's team");
  const [owner, setOwner] = useState(kind === "mine" ? s.settings.name : "");
  const [league, setLeague] = useState("");
  const [scoring, setScoring] = useState<Roster["scoring"]>("ppr");
  const [source, setSource] = useState<Roster["source"]>(first ? "screenshot" : "manual");
  const urls = useRef<string[]>(first?.images ?? []);
  const drop = () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; setImages([]); };
  useEffect(() => { let on = true; void canRead().then((e) => { if (on) setReader(e); }); loadNfl(s.season).then((f) => { if (on) setNfl(f); }).catch(() => { /* names just go unchecked */ }); return () => { on = false; }; }, []);
  const checked = useMemo(() => (rows ? reviewRows(rows, s.players) : null), [rows, s.players]);

  const take = (r: ParseOutcome, src: Roster["source"]) => {
    if (r.errors.length && !r.rows.length) { setError(r.errors[0]); return; }
    setError("");
    setNotes([...r.errors, ...(r.skipped.length ? [`Skipped ${r.skipped.length} line${r.skipped.length > 1 ? "s" : ""} that didn't look like players: ${r.skipped.slice(0, 4).map((x) => `“${x.slice(0, 40)}”`).join(", ")}${r.skipped.length > 4 ? " and more" : ""}`] : [])]);
    if (r.owner) setOwner((o) => o || r.owner);
    setSource(src);
    setRows(nfl ? matchRows(nfl, r.rows) : r.rows);
  };
  /** Reads any number of pictures, one after another, into the rows already here. */
  const onImages = async (picked: File[]) => {
    setError("");
    const room = MAX_IMAGES - urls.current.length;
    const skipped: string[] = picked.length > room ? [`Only ${MAX_IMAGES} screenshots fit, so ${picked.length - room} ${picked.length - room > 1 ? "were" : "was"} left out.`] : [];
    const good: File[] = [];
    for (const f of picked.slice(0, Math.max(0, room))) { const bad = await checkImage(f); if (bad) skipped.push(`${f.name}: ${bad}`); else good.push(f); }
    if (!good.length) { setError(skipped.join(" ")); return; }
    urls.current = [...urls.current, ...good.map((f) => URL.createObjectURL(f))];
    setImages(urls.current);
    setSource("screenshot");
    const blanks = () => [blankRow(), blankRow(), blankRow()];
    const had = (rows ?? []).filter((r) => r.name.trim());
    if (!(reader ?? (await canRead()))) { setNotes([...skipped, "Automatic reading isn't available in this copy, so nothing was filled in. Type the players while you look at the pictures."]); setRows(had.length ? had : blanks()); return; }
    let teams: Teams = { rows: had, rest };
    const before = had.length + (rest?.length ?? 0);
    const empty: string[] = [];
    let checked = true;
    try {
      const finder = nfl ?? (await loadNfl(s.season).catch(() => null));
      checked = !!finder;
      for (const [i, f] of good.entries()) {
        const step = (p: number, label: string) => setBusy({ p: (i + p) / good.length, label: good.length > 1 ? `Screenshot ${i + 1} of ${good.length}. ${label}` : label });
        step(0, "Starting");
        const name = good.length > 1 ? `Screenshot ${i + 1}` : "This screenshot";
        try {
          const texts = await readImage(f, step);
          const scan: Scan = finder ? mergeScans(texts.map((t) => scanText(finder, t, blankRow))) : { rows: parsePasted(texts[0]).rows, twoTeams: false };
          if (scan.rows.length) teams = joinScan(teams, scan, flipped); else empty.push(`${name} had no players that could be read.`);
        } catch (x) { empty.push(`${name} couldn't be read. ${(x as Error).message}`); }
      }
    } finally { setBusy(null); }
    const found = teams.rows.length + (teams.rest?.length ?? 0) - before;
    setRows(teams.rows.length ? teams.rows : blanks());
    setRest(teams.rest);
    const count = `${found} ${before ? "more " : ""}player${found === 1 ? "" : "s"}`;
    const summary = teams.rest ? `Found two teams${before ? `, with ${count}` : ""}.` : found || !empty.length ? `Found ${count}.` : "";
    setNotes([...(summary ? [`${summary} Check every name against the ${urls.current.length > 1 ? "pictures" : "picture"} before saving.`] : []), ...empty, ...skipped, ...(checked ? [] : ["Season stats didn't load, so spellings weren't checked."])]);
  };
  const save = () => {
    const use = checked!.filter((r) => r.name.trim() || r.position);
    if (!use.length) { setError("Add at least one player."); return; }
    if (use.some(blocking)) { setError("Every player needs a name and a position."); return; }
    if (!name.trim() || !owner.trim()) { setError("Give the roster a name and an owner."); return; }
    const made = commitRows(use, s.players);
    const id = newId("r");
    const at = new Date().toISOString();
    update((x) => {
      const projections = { ...x.projections };
      use.forEach((r, i) => {
        if (!Object.keys(r.comps).length && !r.opp) return;
        const k = projKey(made.ids[i], x.season, x.week);
        const old = projections[k];
        projections[k] = { playerId: made.ids[i], season: x.season, week: x.week, opp: r.opp || old?.opp || "", status: old?.status ?? "active", comps: { ...old?.comps, ...r.comps }, origin: "csv", updatedAt: at };
      });
      const roster: Roster = { id, name: name.trim(), owner: owner.trim(), league: league.trim(), season: x.season, week: x.week, scoring, slots: made.slots, importedAt: at, source, demo: false, link: null };
      const real = (r: string | null) => x.rosters.some((y) => y.id === r && !y.demo);
      return { ...x, players: { ...x.players, ...Object.fromEntries(made.players.map((p) => [p.id, p])) }, projections, rosters: [...x.rosters, roster], ...(kind === "mine" || !real(x.rosterA) && real(x.rosterB) ? { rosterA: id, rosterB: x.rosterA && real(x.rosterA) && !real(x.rosterB) ? x.rosterA : x.rosterB } : { rosterB: id }) };
    });
    if (!rest?.length) drop();
    say(`${name.trim()} saved with ${made.slots.length} player${made.slots.length > 1 ? "s" : ""}`);
    onDone(rest?.length ? { rows: rest, images } : undefined);
  };
  const recheck = (r: DraftRow) => { if (nfl && r.name.trim().length > 3) setRows((x) => x!.map((y) => (y.key === r.key ? matchRows(nfl, [y])[0] : y))); };
  const edit = (key: string, p: Partial<DraftRow>) => setRows((r) => r!.map((x) => (x.key === key ? { ...x, ...p } : x)));

  return (
    <>
      <div className="title-row"><h1>{kind === "mine" ? "Add your roster" : "Add a friend's roster"}</h1><button type="button" className="textlink" onClick={() => { drop(); onDone(); }}>Cancel</button></div>
      {!rows ? <>
        <Seg<Method> label="How to add players" value={method} options={[["screenshot", "Screenshot"], ...(sleeper ? [["sleeper", "Sleeper"] as const] : []), ["paste", "Paste"], ["csv", "CSV"], ["manual", "Type"]]} onPick={(m) => { setMethod(m); setError(""); }} />
        {method === "screenshot" && <section className={`drop ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const f = [...e.dataTransfer.files]; if (f.length) void onImages(f); }}>
          {busy ? <div role="status"><p>{busy.label}</p><progress max={1} value={busy.p}>{Math.round(busy.p * 100)}%</progress></div> : <>
            <p>{reader === false ? "This copy can't read pictures by itself. You can still attach one and type the names beside it." : "Choose every screenshot of this roster, up to 10, such as starters and bench. Repeated players are only added once. A matchup screenshot fills in both teams."}</p>
            <FileButton label="Choose screenshots" accept="image/png,image/jpeg,image/webp" onFiles={(f) => void onImages(f)} /><p className="hint">PNG, JPG or WEBP, up to 12 MB each. They're read on your phone or computer and never uploaded. The first read downloads about 5 MB.</p></>}
        </section>}
        {method === "sleeper" && <SleeperImport kind={kind} onDone={() => onDone()} />}
        {method === "paste" && <><Field label="Roster text" hint="One player per line. Team, position and slot can be in any order.">{(id, d) => <textarea id={id} aria-describedby={d} rows={10} value={text} placeholder={"QB Dax Hollenbeck NVA\nTobin Vale (RB - CST)\nBench\nSilas Quarrant WR IRN"} onChange={(e) => setText(e.target.value)} />}</Field><button type="button" className="go" disabled={!text.trim()} onClick={() => take(parsePasted(text), "paste")}>Check players</button></>}
        {method === "csv" && <section className="drop"><p>Headers: playerName, team, position, slot, playerId, owner. You can add projection columns such as recYds and recYds_sd.</p><div className="row center"><FileButton label="Choose a CSV" accept=".csv,text/csv,text/plain" onFile={(f) => { if (f.size > 1_000_000) setError("That file is over 1 MB."); else void f.text().then((t) => take(parseCsv(t), "csv")); }} /></div>
          <TextOut label="Example CSV" name="buddy-bets-example.csv" type="text/csv" text={"playerName,team,position,slot,playerId,owner,opponent,recYds,recYds_sd,rec,recTD\nKez Arrowood,NVA,WR,WR,,Sam,IRN,58,30,4.7,0.42\nRory Pemberline,HRB,TE,BN,,Sam,PIK,47,24,4.5,0.38"} /></section>}
        {method === "manual" && <button type="button" className="go" onClick={() => { setSource("manual"); setNotes([]); setRows([blankRow({ position: "QB", slot: "QB" }), blankRow({ position: "RB", slot: "RB" }), blankRow({ position: "RB", slot: "RB" }), blankRow({ position: "WR", slot: "WR" }), blankRow({ position: "WR", slot: "WR" }), blankRow({ position: "TE", slot: "TE" })].map((r) => r)); }}>Start a blank roster</button>}
        {error && <p className="err" role="alert">{error}</p>}
      </> : <>
        {notes.map((n) => <p key={n} className="notice">{n}</p>)}
        {rest && <Seg label="Which team is this?" value="left" options={[["left", "Keep this side"], ["right", "Use the other side"]]} onPick={(v) => { if (v === "right") { const r = rows; setRows(rest); setRest(r); setFlipped(!flipped); } }} />}
        <div className="grid2"><Field label="Roster name">{(id) => <input id={id} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />}</Field><Field label="Owner">{(id) => <input id={id} value={owner} maxLength={40} placeholder="Who manages it" onChange={(e) => setOwner(e.target.value)} />}</Field><Field label="League (optional)">{(id) => <input id={id} value={league} maxLength={60} onChange={(e) => setLeague(e.target.value)} />}</Field><Field label="Scoring">{(id) => <select id={id} value={scoring} onChange={(e) => setScoring(e.target.value as Roster["scoring"])}>{SCORING.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</Field></div>
        {images.length > 0 && (busy ? <div className="notice" role="status"><p>{busy.label}</p><progress max={1} value={busy.p} /></div> : images.length < MAX_IMAGES && <div className="row"><FileButton label="Add more screenshots" accept="image/png,image/jpeg,image/webp" onFiles={(f) => void onImages(f)} /></div>)}
        <div className={images.length ? "review with-image" : "review"}>
          {images.length > 0 && <div className="shots" role="group" aria-label="Your screenshots" tabIndex={images.length > 1 ? 0 : undefined}>{images.map((u, i) => <img key={u} src={u} alt={`Roster screenshot ${i + 1} of ${images.length}, for checking names`} />)}</div>}
          <ul className="edit-rows">{checked!.map((r, i) => <li key={r.key} className={r.flags.length && r.name ? "flag" : ""}>
            <input aria-label={`Player ${i + 1} name`} placeholder="Player name" value={r.name} maxLength={60} list="nfl-names" onChange={(e) => edit(r.key, { name: e.target.value, playerId: null, note: "" })} onBlur={() => recheck(r)} />
            <select aria-label={`Player ${i + 1} position`} value={r.position} onChange={(e) => edit(r.key, { position: e.target.value as Position, slot: !r.slot || r.slot === r.position ? e.target.value : r.slot })}><option value="">Pos</option>{POSITIONS.map((p) => <option key={p}>{p}</option>)}</select>
            <input aria-label={`Player ${i + 1} team`} className="tm" placeholder="Team" value={r.team} maxLength={5} onChange={(e) => edit(r.key, { team: e.target.value.toUpperCase() })} onBlur={() => recheck(r)} />
            <select aria-label={`Player ${i + 1} slot`} value={r.slot} onChange={(e) => edit(r.key, { slot: e.target.value })}><option value="">Slot</option>{[...new Set([...SLOT_LIST, r.slot].filter(Boolean))].map((p) => <option key={p}>{p}</option>)}</select>
            <button type="button" className="round" aria-label={`Remove player ${i + 1}`} onClick={() => setRows((x) => x!.filter((y) => y.key !== r.key))}><Icon name="close" /></button>
            {r.flags.length > 0 && r.name && <p className="flagtext">{r.flags.join(". ")}.</p>}</li>)}</ul>
        </div>
        <button type="button" className="add" onClick={() => setRows((r) => [...r!, blankRow()])}><Icon name="plus" />Add a player</button>
        {error && <p className="err" role="alert">{error}</p>}
        {nfl && <datalist id="nfl-names">{nfl.data.players.filter((p) => nfl.played(p.id)).map((p) => <option key={p.id} value={p.name}>{`${p.position}, ${p.team}`}</option>)}</datalist>}
        <p className="hint">{nfl ? "Names are checked against this season's NFL players. Anything in amber needs a look." : "Names can't be checked right now, so spelling is up to you."}</p>
        {rest && <p className="hint">The other team's {rest.length} players come up next.</p>}
        <div className="row"><button type="button" className="go" disabled={!!busy} onClick={save}>{rest?.length ? "Save and check the other team" : "Save roster"}</button><button type="button" disabled={!!busy} onClick={() => { setRows(null); setRest(null); setFlipped(false); drop(); setError(""); }}>Back</button></div>
      </>}
    </>
  );
}

function RosterDetail({ r, onBack }: { r: Roster; onBack: () => void }) {
  const s = useApp();
  const [edit, setEdit] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [manage, setManage] = useState(false);
  const { shares, features, me } = useSocial();
  const seenBy = shares.filter((x) => x.roster === r.id).length;
  const [n, setN] = useState("");
  const [pos, setPos] = useState<Position>("WR");
  const [tm, setTm] = useState("");
  const set = (p: Partial<Roster>) => update((x) => ({ ...x, rosters: x.rosters.map((y) => (y.id === r.id ? { ...y, ...p } : y)) }));
  const addOne = () => {
    if (!n.trim()) { say("Type a player's name first."); return; }
    const typed = blankRow({ name: n, position: pos, team: tm, slot: pos });
    const known = heldNfl(s.season);
    const m = commitRows(known ? matchRows(known, [typed]) : [typed], s.players);
    if (r.slots.some((x) => x.playerId === m.ids[0])) { say(`${n.trim()} is already on this roster.`); return; }
    update((x) => ({ ...x, players: { ...x.players, [m.ids[0]]: m.players[0] }, rosters: x.rosters.map((y) => (y.id === r.id ? { ...y, slots: [...y.slots, m.slots[0]] } : y)) }));
    setN(""); setTm("");
  };
  const total = (list: Roster["slots"]) => list.reduce((t, x) => t + (fantasyPoints(s, x.playerId, r.scoring) ?? 0), 0);
  return (
    <>
      <div className="title-row"><h1>{r.name}</h1><button type="button" className="textlink" onClick={onBack}>← All rosters</button></div>
      <div className="grid2"><Field label="Roster name">{(id) => <input id={id} value={r.name} maxLength={60} onChange={(e) => set({ name: e.target.value || " " })} />}</Field><Field label="Owner">{(id) => <input id={id} value={r.owner} maxLength={40} onChange={(e) => set({ owner: e.target.value || " " })} />}</Field><Field label="League">{(id) => <input id={id} value={r.league} maxLength={60} onChange={(e) => set({ league: e.target.value })} />}</Field><Field label="Scoring">{(id) => <select id={id} value={r.scoring} onChange={(e) => set({ scoring: e.target.value as Roster["scoring"] })}>{SCORING.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</Field></div>
      {r.link && <LinkedTeam r={r} />}
      <div className="title-row"><h2>Players</h2><WeekPick /></div>
      <p className="hint">Sorted by projected fantasy points, {SCORING.find(([k]) => k === r.scoring)![1]}.{r.scoring === "custom" && s.settings.customScoring.bonuses.length > 0 && " Yardage bonuses aren't included."}</p>
      {([["Starters", byPoints(s, r.slots.filter((x) => !isBench(x.slot)), r.scoring)], ["Bench", byPoints(s, r.slots.filter((x) => isBench(x.slot)), r.scoring)]] as const).map(([name, list]) => list.length > 0 && <section key={name}><h3 className="divider">{name} <small>{list.length}</small><span>{total(list).toFixed(1)} pts</span></h3><ul className="slots">{list.map((x) => {
        const p = s.players[x.playerId];
        const j = s.projections[projKey(x.playerId, s.season, s.week)];
        const c = Object.keys(j?.comps ?? {}).length;
        const pts = fantasyPoints(s, x.playerId, r.scoring);
        return <li key={x.playerId} className={j && (j.status === "inactive" || j.status === "bye") ? "out" : ""}><select aria-label={`${p.name} slot`} value={x.slot} onChange={(e) => set({ slots: r.slots.map((y) => (y === x ? { ...y, slot: e.target.value } : y)) })}>{[...new Set([...SLOT_LIST, x.slot])].map((v) => <option key={v}>{v}</option>)}</select><span className="who"><b>{p.name}</b><small>{[p.position, p.team, j?.status && j.status !== "active" ? j.status : "", c ? (j?.origin === "stats" ? "season stats" : "") : "no numbers yet"].filter(Boolean).join(", ")}</small></span><span className="fpts">{pts === null ? <span className="sr">No projected points</span> : <>{pts.toFixed(1)}<small> pts</small></>}</span>
          <button type="button" onClick={() => setEdit(p.id)} aria-label={`Projections for ${p.name}`}>Numbers</button><button type="button" className="round" aria-label={`Remove ${p.name}`} onClick={() => { set({ slots: r.slots.filter((y) => y !== x) }); say(`${p.name} removed`); }}><Icon name="close" /></button></li>;
      })}</ul></section>)}
      <section className="finish"><h2>Add a player</h2><div className="edit-rows single"><input aria-label="New player name" placeholder="Player name" value={n} maxLength={60} onChange={(e) => setN(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addOne(); }} /><select aria-label="New player position" value={pos} onChange={(e) => setPos(e.target.value as Position)}>{POSITIONS.map((p) => <option key={p}>{p}</option>)}</select><input aria-label="New player team" className="tm" placeholder="Team" value={tm} maxLength={5} onChange={(e) => setTm(e.target.value.toUpperCase())} /><button type="button" className="go" onClick={addOne}>Add</button></div></section>
      {!r.demo && me && features.includes("sharing") && <section className="finish"><h2>Sharing</h2><p>{seenBy ? `${seenBy} budd${seenBy > 1 ? "ies" : "y"} can see this team. They get lineup changes automatically.` : "Nobody else can see this team."}</p><div className="row"><button type="button" onClick={() => setManage(true)}>Manage sharing</button></div></section>}
      <div className="row"><button type="button" onClick={() => setShare(true)}>Export this roster</button></div>
      {manage && <Manage title={`Sharing ${r.name}`} roster={r} onClose={() => setManage(false)} />}
      {edit && <ProjectionEditor id={edit} onClose={() => setEdit(null)} />}
      {share && <Dialog title="Export roster" onClose={() => setShare(false)}><TextOut label="Roster file" name={`${fileSlug(r.name)}.json`} text={exportRoster(r, s.players, s.projections)} /><TextOut label="CSV" name={`${fileSlug(r.name)}.csv`} type="text/csv" text={rosterToCsv(r, s.players, s.projections, s.season, s.week)} /></Dialog>}
    </>
  );
}

/** Rough share-of-mean spreads for yardage, always marked as assumed. */
const typical = (c: Component, mean: number): number => { const d = COMPONENTS[c]; return Math.max("hint" in d ? d.hint * 0.4 : 3, Math.round(Math.abs(mean) * (c === "passYds" ? 0.26 : c === "recYds" ? 0.5 : 0.45))); };

export function ProjectionEditor({ id, focus, onClose }: { id: string; focus?: Component[]; onClose: () => void }) {
  const s = useAll();
  const p = s.players[id];
  const k = projKey(id, s.season, s.week);
  const old = s.projections[k];
  type Row = { mean: string; sd: string; assumed: boolean };
  const comps = useMemo(() => { const base = relevantComponents(p.position); return [...base.filter((c) => focus?.includes(c)), ...base.filter((c) => !focus?.includes(c))]; }, []);
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(comps.map((c) => { const e = old?.comps[c]; return [c, { mean: e ? String(e.mean) : "", sd: e?.sd ? String(e.sd) : "", assumed: e?.sdAssumed ?? false }]; })));
  const [opp, setOpp] = useState(old?.opp ?? "");
  const [team, setTeam] = useState(p.team);
  const [status, setStatus] = useState<Projection["status"]>(old?.status ?? "active");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [hist, setHist] = useState("");
  const [histC, setHistC] = useState<Component | "">(comps[0] ?? "");
  const [used, setUsed] = useState(old?.origin === "history");
  const set = (c: string, x: Partial<Row>) => setRows((r) => ({ ...r, [c]: { ...r[c], ...x } }));
  const needs = comps.filter((c) => COMPONENTS[c].kind === "yards" && rows[c].mean.trim() && !rows[c].sd.trim());
  const save = () => {
    const errs: Record<string, string> = {};
    const out: Projection["comps"] = {};
    for (const c of comps) {
      const r = rows[c];
      if (!r.mean.trim()) { if (r.sd.trim()) errs[c] = "Add the projection too."; continue; }
      const m = parseDec(r.mean);
      if (!m.ok) { errs[c] = m.error; continue; }
      const mean = toNum(m.value);
      if (COMPONENTS[c].kind !== "yards" && mean < 0) { errs[c] = "This can't be negative."; continue; }
      if (Math.abs(mean) > (COMPONENTS[c].kind === "yards" ? 1000 : 100)) { errs[c] = "That's outside the range this can price."; continue; }
      let sd: number | null = null;
      if (r.sd.trim()) { const v = parseDec(r.sd); if (!v.ok || toNum(v.value) <= 0 || toNum(v.value) > 500) { errs[c] = "The spread must be above 0 and no more than 500."; continue; } sd = toNum(v.value); }
      out[c] = { mean, sd, sdAssumed: sd !== null && r.assumed };
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    update((x: AppState) => ({ ...x, players: { ...x.players, [id]: { ...p, ...x.players[id], team: team.trim().toUpperCase().slice(0, 5) } }, projections: { ...x.projections, [k]: { playerId: id, season: x.season, week: x.week, opp: opp.trim().toUpperCase().slice(0, 5), status, comps: out, origin: p.demo ? "demo" : used ? "history" : "manual", updatedAt: new Date().toISOString() } } }));
    say(`${p.name} updated for week ${s.week}`);
    onClose();
  };
  return (
    <Dialog title={`${p.name}, week ${s.week}`} onClose={onClose}>
      <div className="grid3"><Field label="Team">{(i) => <input id={i} value={team} maxLength={5} onChange={(e) => setTeam(e.target.value)} />}</Field><Field label="Opponent">{(i) => <input id={i} value={opp} maxLength={5} onChange={(e) => setOpp(e.target.value)} />}</Field><Field label="Status">{(i) => <select id={i} value={status} onChange={(e) => setStatus(e.target.value as Projection["status"])}><option value="active">Active</option><option value="questionable">Questionable</option><option value="inactive">Inactive</option><option value="bye">Bye</option></select>}</Field></div>
      {comps.length === 0 ? <p>Team defenses can't be priced yet, but you can keep them on the roster.</p> : <>
        <div className="proj" role="group" aria-label="Projections"><div className="proj-head" aria-hidden="true"><span>Stat</span><span>Projection</span><span>Spread</span></div>
          {comps.map((c) => <div key={c} className={errors[c] ? "proj-row bad" : "proj-row"}><span>{COMPONENTS[c].label}</span><input aria-label={`${COMPONENTS[c].label} projection`} inputMode="text" value={rows[c].mean} onChange={(e) => set(c, { mean: e.target.value })} /><input aria-label={`${COMPONENTS[c].label} spread`} inputMode="decimal" value={rows[c].sd} placeholder={COMPONENTS[c].kind === "yards" ? "needed" : "auto"} onChange={(e) => set(c, { sd: e.target.value, assumed: false })} />{errors[c] && <p className="err" role="alert">{errors[c]}</p>}{rows[c].assumed && <p className="hint">Typical spread, assumed</p>}</div>)}</div>
        <p className="hint">Spread is how far a normal week lands from the projection. Yards need one. Leave a stat blank if you don't have a number; blank isn't zero.</p>
        {needs.length > 0 && <button type="button" onClick={() => needs.forEach((c) => { const m = parseDec(rows[c].mean); if (m.ok) set(c, { sd: String(typical(c, toNum(m.value))), assumed: true }); })}>Fill missing spreads with typical values</button>}
        <details className="why"><summary>Work it out from past games</summary><div className="grid2"><Field label="Stat">{(i) => <select id={i} value={histC} onChange={(e) => setHistC(e.target.value as Component)}>{comps.map((c) => <option key={c} value={c}>{COMPONENTS[c].label}</option>)}</select>}</Field><Field label="Game totals" hint="At least three, separated by commas.">{(i, d) => <input id={i} aria-describedby={d} value={hist} placeholder="64, 41, 88, 57" onChange={(e) => setHist(e.target.value)} />}</Field></div>
          <button type="button" onClick={() => { const h = fromHistory(hist); if (!h.ok) { say(h.error); return; } if (!histC) return; set(histC, { mean: String(h.mean), sd: h.sd > 0 ? String(h.sd) : "", assumed: false }); setUsed(true); say(`Average ${h.mean}, spread ${h.sd}, from ${h.n} games`); }}>Use these games</button></details></>}
      <div className="row end"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="go" onClick={save}>Save</button></div>
    </Dialog>
  );
}
