import { type ReactNode, useEffect, useState } from "react";
import { type Entry, type LeagueRow, rivalries, RULES, weekRecap } from "../domain/league.ts";
import type { ScoringRule } from "../domain/scoring.ts";
import { getStat, STATS } from "../domain/stats.ts";
import { emptyBuilder } from "../domain/types.ts";
import { ask, askThenSync, dropLeague, leagueLink, type LeagueRef, pickPairing, useSocial } from "../net/social.ts";
import { statRule } from "../state/select.ts";
import { say, update, useApp } from "../state/store.ts";
import { loadNfl } from "../providers/nfl.ts";
import { Confirm, copy, Dialog, Field, go, Seg } from "./bits.tsx";
import { Empty } from "./Board.tsx";
import { CATS } from "./Builder.tsx";
import { useTask } from "./Buddies.tsx";
import { openBet } from "./Inbox.tsx";
import { at } from "./Progress.tsx";

export interface Match extends Entry { id: string; season: number; state: string; bet?: string; scoreA?: string | null; scoreB?: string | null; line?: string; lineOn?: "a" | "b" }
interface Round { season: number; week: number; stat: string; scoring: ScoringRule | null; points: number; lock: number }
export interface LeagueData { id: string; name: string; boss: string; season: number; current: number; rules: number; seasons: number[]; invite: string | null; inviteUntil: number | null; members: { id: string; name: string; in: boolean }[]; rounds: Round[]; matches: Match[]; table: LeagueRow[] }

let opened: string | null = null;
export function Leagues() {
  const { me, features, leagues, joiningLeague, offline } = useSocial();
  const [id, setId] = useState<string | null>(opened);
  const [make, setMake] = useState(false);
  const show = (x: string | null) => { opened = x; setId(x); };
  useEffect(() => { const f = () => show(null); window.addEventListener("bb-home", f); return () => window.removeEventListener("bb-home", f); }, []);
  if (!me || !features.includes("leagues")) return <><h1>Leagues</h1>{joiningLeague && !me && <p className="notice">You've been invited to a league. Pick a username to join.</p>}<Empty title="Private leagues" body="Play a ranked matchup every week with a group of friends. You need a username first." action="Pick a username" onGo={() => go("buddies")} /></>;
  if (id) return <League key={id} id={id} onBack={() => show(null)} />;
  return (
    <>
      <div className="title-row"><h1>Leagues</h1><button type="button" className="go" disabled={offline} onClick={() => setMake(true)}>+ New league</button></div>
      {joiningLeague && <JoinLeague code={joiningLeague} onIn={show} />}
      {!leagues.length ? <Empty title="No leagues yet" body="Start one and send your friends the invite. Everyone gets one ranked matchup a week." />
        : <ul className="ruled">{leagues.map((l: LeagueRef) => <li key={l.id}><button type="button" className="rowlink" onClick={() => show(l.id)}><span className="who"><b>{l.name}</b><small>{l.season} season{l.mine ? ", you're the commissioner" : ""}{l.todo ? ". Your matchup needs a challenge" : ""}</small></span><span className="act">Open</span></button></li>)}</ul>}
      <p className="hint">Being in a league doesn't link you as buddies or show anyone your teams.</p>
      {make && <NewLeague onClose={() => setMake(false)} onMade={(x) => { setMake(false); show(x); }} />}
    </>
  );
}

function JoinLeague({ code, onIn }: { code: string; onIn: (id: string) => void }) {
  const [from, setFrom] = useState<{ name: string; boss: string } | null>(null);
  const t = useTask();
  useEffect(() => { void t.run(async () => setFrom(await ask<{ name: string; boss: string }>("league_peek", { code }))); }, [code]);
  return <section className="notice stack" aria-label="League invite"><p>{from ? <><b>{from.boss}</b> invited you to <b>{from.name}</b>.</> : t.error || "Checking your invite."}</p>{from && t.error && <p className="err" role="alert">{t.error}</p>}<div className="row">{from && <button type="button" className="go" disabled={t.busy} onClick={() => void t.run(async () => { const r = await askThenSync<{ id: string; name: string }>("league_join", { code }); dropLeague(); say(`Joined ${r.name}`); onIn(r.id); })}>Join league</button>}<button type="button" onClick={dropLeague}>Dismiss</button></div></section>;
}
function NewLeague({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const s = useApp();
  const [name, setName] = useState("");
  const t = useTask();
  return <Dialog title="New league" onClose={onClose}><Field label="League name" error={t.error || null}>{(id, d) => <input id={id} aria-describedby={d} value={name} maxLength={40} onChange={(e) => { setName(e.target.value); t.clear(); }} />}</Field><p className="hint">For the {s.season} season. You'll be the commissioner, and you can hand that over.</p>
    <details className="why"><summary>How standings work</summary><Rules /></details>
    <button type="button" className="go" disabled={t.busy || !name.trim()} onClick={() => void t.run(async () => onMade((await askThenSync<{ id: string }>("league_new", { name: name.trim(), season: s.season })).id))}>Create league</button></Dialog>;
}
const Rules = () => <ul className="assume">{RULES.map((r) => <li key={r}>{r}</li>)}</ul>;

const STATE: Record<string, string> = { open: "No challenge yet", sent: "Waiting for an answer", accepted: "Accepted", declined: "Declined", passed: "Skipped", void: "Void", bye: "Bye" };
const word = (m: Match, name: (id: string | null) => string): string => (m.state !== "settled" ? STATE[m.state] ?? m.state : `${m.winner === "push" ? "Push" : m.winner ? `${name(m.winner)} won` : "Settled"}${m.scoreA ? `, ${m.scoreA} to ${m.scoreB}` : ""}${m.final ? "" : ", provisional"}`);

function League({ id, onBack }: { id: string; onBack: () => void }) {
  const { me, offline, syncedAt } = useSocial();
  const [d, setD] = useState<LeagueData | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [tab, setTab] = useState<"week" | "table" | "rivals">("week");
  const [sheet, setSheet] = useState<"round" | "invite" | "leave" | "season" | null>(null);
  const [out, setOut] = useState<{ id: string; name: string; what: "remove" | "boss" } | null>(null);
  const t = useTask();
  const load = async () => setD(await ask<LeagueData>("league_view", { id, ...(season ? { season } : {}) }));
  useEffect(() => { if (!offline) void t.run(load); }, [id, season, syncedAt]);
  const act = (name: string, body: object, done: string) => void t.run(async () => { await askThenSync(name, { id, ...body }); await load(); say(done); });
  const back = <button type="button" className="textlink" onClick={onBack}>← All leagues</button>;
  if (!d) return <><div className="title-row"><h1>League</h1>{back}</div><p role="status">{offline ? "You're offline. Leagues need a connection." : t.error || "Loading."}</p></>;
  const mine = d.boss === me?.id;
  const name = (x: string | null): string => (x === me?.id ? "You" : d.members.find((m) => m.id === x)?.name ?? "Former member");
  const live = d.season === d.current;
  const weeks = [...d.rounds].sort((a, b) => b.week - a.week);
  const inside = d.members.filter((m) => m.in);
  return (
    <>
      <div className="title-row"><h1>{d.name}</h1>{back}</div>
      {t.error && <p className="err" role="alert">{t.error}</p>}
      <div className="controls"><Seg label="League page" value={tab} options={[["week", "This week"], ["table", "Standings"], ["rivals", "Rivalries"]]} onPick={setTab} />
        {d.seasons.length > 1 && <label className="mini"><span>Season</span><select value={d.season} onChange={(e) => setSeason(Number(e.target.value))}>{d.seasons.map((x) => <option key={x}>{x}</option>)}</select></label>}</div>
      {tab === "week" && <>
        {!weeks.length && <Empty title="No weeks set up yet" body={mine ? "Choose the stat, the points and when it locks. Pairings are made for you." : "The commissioner sets up each week."} />}
        {weeks.map((r, i) => <Week key={r.week} r={r} d={d} name={name} open={i === 0} onPass={(m) => act("league_pass", { pairing: m.id }, "Skipped this week")} busy={t.busy || offline} />)}
        {mine && live && <button type="button" className={weeks.length ? "" : "go"} disabled={offline || inside.length < 2} onClick={() => setSheet("round")}>Set up a week</button>}
        {mine && inside.length < 2 && <p className="hint">Invite at least one person first.</p>}</>}
      {tab === "table" && <Table d={d} name={name} />}
      {tab === "rivals" && <Rivals d={d} me={me!.id} name={name} />}
      <section className="finish"><h2>Members <small>{inside.length}</small></h2><ul className="ruled">{inside.map((m) => <li key={m.id} className="grant"><span className="who"><b>{m.name}</b><small>{m.id === d.boss ? "Commissioner" : "Member"}</small></span>{mine && m.id !== me!.id && <><button type="button" className="textlink" aria-label={`Make ${m.name} commissioner`} onClick={() => setOut({ ...m, what: "boss" })}>Make commissioner</button><button type="button" className="textlink" aria-label={`Remove ${m.name}`} onClick={() => setOut({ ...m, what: "remove" })}>Remove</button></>}</li>)}</ul>
        <div className="row">{mine && <button type="button" className={inside.length < 2 ? "go" : ""} disabled={offline} onClick={() => setSheet("invite")}>Invite people</button>}{mine && live && d.rounds.length > 0 && <button type="button" disabled={offline} onClick={() => setSheet("season")}>Start next season</button>}<button type="button" disabled={offline} onClick={() => setSheet("leave")}>Leave league</button></div></section>
      {sheet === "round" && <NewRound d={d} onClose={() => setSheet(null)} onDone={() => { setSheet(null); void load(); }} />}
      {sheet === "invite" && <Dialog title="Invite people" onClose={() => setSheet(null)}>{d.invite ? <><Field label="League invite link" hint={`Works for anyone who has it until ${at(d.inviteUntil!)}.`}>{(f, x) => <input id={f} aria-describedby={x} readOnly value={leagueLink(d.invite!)} onFocus={(e) => e.target.select()} />}</Field><div className="row"><button type="button" className="go" onClick={() => void copy(leagueLink(d.invite!), "League invite")}>Copy link</button><button type="button" disabled={t.busy} onClick={() => act("league_invite", {}, "New link made. The old one stopped working.")}>Replace it</button><button type="button" disabled={t.busy} onClick={() => act("league_invite", { off: true }, "Invites are off")}>Turn off</button></div></> : <><p>There's no working invite link.</p><button type="button" className="go" disabled={t.busy} onClick={() => act("league_invite", {}, "Invite link made")}>Make a link</button></>}</Dialog>}
      {sheet === "season" && <Confirm title={`Start the ${d.current + 1} season?`} body={`The ${d.current} standings stay as they are and can still be read. Everyone starts from zero.`} action="Start next season" onClose={() => setSheet(null)} onYes={() => { setSeason(null); act("league_season", { season: d.current + 1 }, `${d.current + 1} season started`); }} />}
      {sheet === "leave" && <Confirm title="Leave this league?" body="Finished results stay in the standings. Matchups nobody has accepted are cancelled." action="Leave league" onClose={() => setSheet(null)} onYes={() => void t.run(async () => { await askThenSync("league_leave", { id }); say(`Left ${d.name}`); onBack(); })} />}
      {out && <Confirm title={out.what === "boss" ? `Make ${out.name} the commissioner?` : `Remove ${out.name}?`} body={out.what === "boss" ? "They'll set up weeks and invites. You'll be a member." : "Their finished results stay. They can't rejoin with the invite link."} action={out.what === "boss" ? "Hand it over" : "Remove"} onClose={() => setOut(null)} onYes={() => act(out.what === "boss" ? "league_transfer" : "league_remove", { user: out.id }, out.what === "boss" ? `${out.name} is the commissioner` : `${out.name} was removed`)} />}
    </>
  );
}

function Week({ r, d, name, open, onPass, busy }: { r: Round; d: LeagueData; name: (id: string | null) => string; open: boolean; onPass: (m: Match) => void; busy: boolean }) {
  const { me } = useSocial();
  const stat = getStat(r.stat);
  const locked = r.lock <= Date.now();
  const list = d.matches.filter((m) => m.week === r.week);
  const mine = list.find((m) => m.a === me!.id || m.b === me!.id);
  const foe = mine?.b ? (mine.a === me!.id ? mine.b : mine.a) : null;
  const can = mine && foe && !locked && ["open", "declined"].includes(mine.state);
  const start = () => {
    pickPairing({ id: mine!.id, league: d.name, to: { id: foe!, name: name(foe) }, statId: r.stat, points: r.points, week: r.week, season: r.season, lock: r.lock });
    update((s) => ({ ...s, season: r.season, week: r.week, builder: { ...emptyBuilder(), statId: r.stat, points: r.points } }));
    go("builder");
  };
  const body: ReactNode = <>
    <p>{stat.label}, {r.points} points. {locked ? `Locked ${at(r.lock)}.` : `Accept by ${at(r.lock)}.`}</p>
    {can && <div className="notice stack"><p><b>You drew {name(foe)}.</b> Either of you can build the challenge, and the other accepts it.</p><div className="row"><button type="button" className="go" disabled={busy} onClick={start}>Set up your matchup</button><button type="button" className="textlink" disabled={busy} onClick={() => onPass(mine)}>Skip this week</button></div></div>}
    <ul className="pairings">{list.map((m) => <li key={m.id} className={m === mine ? "mine" : ""}><span className="pair"><span className="a"><span className="score handle">{name(m.a)}</span>{m.lineOn === "a" && <small>{Number(m.line) > 0 ? "+" : ""}{m.line}</small>}</span><em>{m.b ? "vs" : "bye"}</em>{m.b ? <span className="b"><span className="score handle">{name(m.b)}</span>{m.lineOn === "b" && <small>{Number(m.line) > 0 ? "+" : ""}{m.line}</small>}</span> : <span />}</span><span className="flex"><small>{m.b ? word(m, name) : "Week off"}</small>{m.bet && <button type="button" className="textlink" onClick={() => void openBet(m.bet!)}>Open</button>}</span></li>)}</ul></>;
  const full = <>{body}<Recap r={r} d={d} name={name} /></>;
  return open ? <section aria-label={`Week ${r.week}`}><h2>Week {r.week}</h2>{full}</section> : <details className="why"><summary>Week {r.week}</summary>{full}</details>;
}

function Recap({ r, d, name }: { r: Round; d: LeagueData; name: (id: string | null) => string }) {
  const w = weekRecap(d.matches, d.table.map((x) => x.id), r.week, (n) => d.rounds.find((x) => x.week === n)?.stat ?? "");
  if (!w) return null;
  const unit = getStat(r.stat).unit;
  const early = (f: boolean) => (f ? "" : ", provisional");
  const move = w.moves.filter((m) => m.from !== null && m.from !== m.to);
  return <section className="recap" aria-label={`Week ${r.week} recap`}><h3>Week {r.week} recap</h3><dl className="facts">
    {w.closest && <div><dt>Closest finish</dt><dd>{name(w.closest.winner)} by {w.closest.gap} {unit} over {name(w.closest.winner === w.closest.a ? w.closest.b : w.closest.a)}{early(w.closest.final)}</dd></div>}
    {w.top && <div><dt>Best total</dt><dd>{w.top.ids.map(name).join(" and ")}, {w.top.total} {unit}{early(w.top.final)}</dd></div>}
    {w.bests.map((b) => <div key={b.id}><dt>Season best</dt><dd>{name(b.id)}, {b.total} {unit}, up from {b.before}</dd></div>)}
    {w.streaks.map((b) => <div key={b.id}><dt>Streak</dt><dd>{name(b.id)}, {b.n} wins in a row</dd></div>)}
    {move.map((m) => <div key={m.id}><dt>{m.to < m.from! ? "Up" : "Down"}</dt><dd>{name(m.id)}, from {m.from} to {m.to}</dd></div>)}</dl>
    {w.provisional > 0 && <p className="hint">{w.provisional} of {w.played} results {w.provisional > 1 ? "are" : "is"} provisional. Standings, streaks and season bests use final results only.</p>}</section>;
}

function Table({ d, name }: { d: LeagueData; name: (id: string | null) => string }) {
  const waiting = d.matches.filter((m) => m.state === "settled" && !m.final).length;
  return <section aria-label="Standings"><div className="scroll"><table className="ranks"><thead><tr><th scope="col">Rank</th><th scope="col">Name</th><th scope="col">Pts</th><th scope="col">W-L-P</th><th scope="col">Streak</th></tr></thead><tbody>{d.table.map((r) => <tr key={r.id}><td>{r.rank}</td><th scope="row">{name(r.id)}</th><td className="pts">{r.score}</td><td>{r.win}-{r.loss}-{r.push}</td><td>{r.streak ? `W${r.streak}` : "–"}</td></tr>)}</tbody></table></div>
    {waiting > 0 && <p className="caution">{waiting} provisional result{waiting > 1 ? "s aren't" : " isn't"} counted yet. Stat corrections can still change {waiting > 1 ? "them" : "it"}.</p>}
    <details className="why"><summary>How standings work</summary><Rules /></details></section>;
}
function Rivals({ d, me, name }: { d: LeagueData; me: string; name: (id: string | null) => string }) {
  const row = d.table.find((r) => r.id === me);
  const list = rivalries(d.matches, me);
  return <section aria-label="Your season"><h2>Your {d.season} season</h2>{!row?.played ? <p>Nothing final yet. Your record builds up as results are finalized.</p> : <><dl className="facts"><div><dt>Record</dt><dd>{row.win}-{row.loss}-{row.push}, rank {row.rank}</dd></div><div><dt>Last five</dt><dd>{row.last.join(" ")}</dd></div><div><dt>Best streak</dt><dd>{row.best} win{row.best === 1 ? "" : "s"}</dd></div></dl><h3>Against</h3><ul className="ruled">{list.map((r) => <li key={r.id} className="grant"><span className="who"><b>{name(r.id)}</b><small>{r.win} won, {r.loss} lost{r.push ? `, ${r.push} pushed` : ""}</small></span></li>)}</ul></>}</section>;
}

const local = (n: number): string => { const d = new Date(n - new Date(n).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
function NewRound({ d, onClose, onDone }: { d: LeagueData; onClose: () => void; onDone: () => void }) {
  const s = useApp();
  const used = new Set(d.rounds.map((r) => r.week));
  const [week, setWeek] = useState(() => { let w = s.week; while (used.has(w) && w < 22) w++; return w; });
  const [stat, setStat] = useState("fpPPR");
  const [points, setPoints] = useState(String(d.rounds[0]?.points ?? 10));
  const [lock, setLock] = useState("");
  const t = useTask();
  // Locks at that week's first kickoff unless the commissioner picks something earlier.
  useEffect(() => { let on = true; void loadNfl(d.season).then((f) => { const k = f.data.slate.filter((g) => g.week === week).map((g) => Date.parse(g.kickoff)).filter((x) => x > Date.now()).sort((a, b) => a - b)[0]; if (on) setLock(k ? local(k) : ""); }).catch(() => {}); return () => { on = false; }; }, [week]);
  const n = Number(points);
  return <Dialog title="Set up a week" onClose={onClose}>
    <div className="grid2"><Field label="Week">{(id) => <select id={id} value={week} onChange={(e) => setWeek(Number(e.target.value))}>{Array.from({ length: 22 }, (_, i) => <option key={i} value={i + 1}>Week {i + 1}{used.has(i + 1) ? " (set up)" : ""}</option>)}</select>}</Field>
      <Field label="Points each">{(id) => <input id={id} type="number" inputMode="numeric" min={1} value={points} disabled={d.rounds.length > 0} onChange={(e) => setPoints(e.target.value)} />}</Field></div>
    <Field label="Stat">{(id) => <select id={id} value={stat} onChange={(e) => setStat(e.target.value)}>{CATS.map((c) => <optgroup key={c} label={c}>{STATS.filter((x) => x.category === c && x.rule !== "custom").map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>)}</select>}</Field>
    <Field label="Locks at" hint="Your local time. Nobody can send or accept after this.">{(id, x) => <input id={id} aria-describedby={x} type="datetime-local" value={lock} onChange={(e) => setLock(e.target.value)} />}</Field>
    <p className="hint">Pairings rotate so everyone meets before anyone repeats{d.members.filter((m) => m.in).length % 2 ? ", with one person off each week" : ""}. Points stay the same all season.</p>
    {t.error && <p className="err" role="alert">{t.error}</p>}
    <button type="button" className="go" disabled={t.busy || !lock || !Number.isInteger(n) || n < 1} onClick={() => void t.run(async () => { await askThenSync("league_round", { id: d.id, week, stat, scoring: statRule(s, stat), points: n, lock: new Date(lock).getTime() }); say(`Week ${week} is set`); onDone(); })}>Make pairings</button></Dialog>;
}
