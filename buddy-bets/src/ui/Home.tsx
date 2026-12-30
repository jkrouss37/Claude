import { useEffect, useMemo, useState } from "react";
import { withDemo } from "../data/demo.ts";
import { currentWeek, type DayRow, gameDay, resultLine, toRow } from "../domain/gameday.ts";
import { adjusted, standingText } from "../domain/grade.ts";
import { needsMe } from "../domain/remote.ts";
import { shortNames } from "../domain/rule.ts";
import { getStat } from "../domain/stats.ts";
import type { Challenge } from "../domain/types.ts";
import { dec, neg, signed } from "../engine/decimal.ts";
import { askForTeam, passed, reconnect, useSocial } from "../net/social.ts";
import { heldNfl, loadNfl } from "../providers/nfl.ts";
import { isShared, useAll } from "../state/shared.ts";
import { say, update, useApp } from "../state/store.ts";
import { go, Seg, when } from "./bits.tsx";
import { sessionStart } from "./Board.tsx";
import { useTask } from "./Buddies.tsx";
import { openChallenge } from "./Challenges.tsx";
import { at, playerTotal } from "./Progress.tsx";
import { NewSeason, RivalryDialog } from "./Rivalry.tsx";
import { QuickRow, quickWith, startFrom, useQuick } from "./Quick.tsx";
import { compareWith, FirstShare } from "./Sharing.tsx";

const open = (c: Challenge) => () => { openChallenge(c.id); go("challenges"); };
/** Final stats arrive overnight, so an update from earlier today is still fresh. */
const STALE = 12 * 3600e3;
type Tab = "all" | "turn" | "play" | "done";

/** What's left to do before a first challenge, with the next step standing out. Gone once it's done. */
export function Start() {
  const s = useApp();
  const { me, buddies, shares, shared, features, ready, joining } = useSocial();
  const team = s.rosters.some((r) => !r.demo);
  const sent = s.challenges.some((c) => c.remote);
  const steps: { done: boolean; title: string; text: string; act: string; on: () => void }[] = [
    { done: !!me, title: "Pick a username", text: joining ? "Your invite is waiting. It links you as soon as you do." : "No email or password.", act: "Pick a username", on: () => go("buddies") },
    { done: team, title: "Add your team", text: "From screenshots, Sleeper, or by typing. You only do it once.", act: "Add my team", on: () => { sessionStart("mine", "home"); go("rosters"); } },
    { done: buddies.length > 0, title: "Link with a buddy", text: "Send them your invite link.", act: "Invite a buddy", on: () => go("buddies") },
    { done: sent, title: "Send your first challenge", text: shared.length ? "Their team is ready." : features.includes("sharing") && !shares.length ? "Share teams with each other and suggestions fill in." : "Pick a matchup and set your line.", act: "Quick challenge", on: () => quickWith(null) },
  ];
  const next = steps.findIndex((x) => !x.done);
  if (next < 0 || (me && !ready)) return null;
  return <section className="start" aria-label="Get started"><h2>Get started</h2><ol>{steps.map((x, i) => <li key={x.title} className={x.done ? "done" : i === next ? "next" : ""}><span className="who"><b>{x.title}</b>{!x.done && <small>{x.text}</small>}</span>{x.done ? <span className="tick">Done</span> : i === next ? <button type="button" className="go" onClick={x.on}>{x.act}</button> : <button type="button" className="textlink" onClick={x.on}>{x.act}</button>}</li>)}</ol>
    {!team && <button type="button" className="textlink" onClick={() => { update(withDemo); say("Sample loaded. Every player in it is made up."); go("matchups"); }}>Just look around with sample teams</button>}</section>;
}

let caught = false;
/** Move on from a finished week, once per visit. Anyone can still go back to look. */
function catchUp(slate: { week: number; kickoff: string }[]): void {
  const cal = caught ? null : currentWeek(slate, Date.now());
  caught = true;
  if (cal) update((x) => (x.week < cal.week && cal.week <= 22 ? { ...x, week: cal.week } : x));
}

export function Home() {
  const s = useAll();
  const social = useSocial();
  const { me, buddies, asks, wants, shared, offline, ready, features, leagues } = social;
  const [tab, setTab] = useState<Tab>("all");
  const [, tick] = useState(0);
  useEffect(() => { void loadNfl(s.season).then((f) => { tick(1); catchUp(f.data.slate); }).catch(() => {}); const t = setInterval(() => tick((n) => n + 1), 60_000); return () => clearInterval(t); }, [s.season]);
  const slate = heldNfl(s.season)?.data.slate ?? [];
  const now = Date.now();
  const cal = slate.length ? currentWeek(slate, now) : undefined;
  const day = useMemo(() => gameDay(s.challenges.flatMap((c) => (me ? [toRow(c, me.id)] : [])).filter((x): x is DayRow => !!x), { viewerId: me?.id ?? "", season: s.season, now, staleMs: STALE }), [s.challenges, me?.id, s.season, Math.floor(now / 60000)]);
  // Real decisions first: offers, then things to confirm, then people asking.
  const confirm = s.challenges.filter((c) => c.remote?.state !== "sent" && needsMe(c));
  const people = asks.filter((a) => !a.mine);
  const teams = wants.filter((w) => !w.mine);
  const league = leagues.filter((l) => l.todo > 0);
  const turns = day.actions.length + confirm.length + people.length + teams.length + league.length;
  const own = s.rosters.filter((r) => !r.demo && !isShared(r.id));
  useEffect(() => { if (own.length) passed("team-added"); if (day.recent.length) passed("result-seen"); }, [own.length > 0, day.recent.length > 0, ready]);
  const show = (t: Tab) => tab === "all" || tab === t;
  const vs = (c: Challenge) => `${shortNames(c.sideA)} vs ${shortNames(c.sideB)}`;
  const pts = (n: number) => `${n > 0 ? "+" : ""}${n}`;
  const none = me && ready && !day.activeCount && !day.recent.length && !turns;
  return (
    <div className="home-page">
      <div className="title-row"><h1>Game day</h1>{buddies.length > 0 && <button type="button" className="go" onClick={() => quickWith(null)}>+ Quick challenge</button>}</div>
      {offline && <div className="notice warn" role="alert"><p>You're offline. This is the last version seen here.</p><button type="button" onClick={reconnect}>Try again</button></div>}
      <NewSeason />
      <Start />
      {me && <section className="nameplate mast" aria-label="Your season"><dl><div><dt>Active</dt><dd>{day.activeCount}</dd></div><div><dt>{s.season} record</dt><dd>{day.record.wins}-{day.record.losses}{day.record.pushes ? `-${day.record.pushes}` : ""}</dd></div><div><dt>Net points</dt><dd>{pts(day.record.points)}</dd></div></dl></section>}
      <p className="hint">{cal === undefined ? "" : cal === null ? `The ${s.season} season's games are done. Results stay here. Next season opens in August.` : `Week ${cal.week}${cal.next ? `. Next kickoff ${at(cal.next)}` : ""}.`} {day.recent.some((r) => r.status === "provisional") ? "Provisional results aren't in your record yet." : ""}</p>
      {me && !ready && !offline && !s.challenges.length && <div className="skeleton" role="status"><span className="sr">Loading your challenges</span><i /><i /></div>}
      {me && <FirstShare />}
      {me && (day.activeCount > 0 || day.recent.length > 0 || turns > 0) && <Seg<Tab> label="Show" value={tab} options={[["all", "Overview"], ["turn", turns ? `Your turn (${turns})` : "Your turn"], ["play", "In play"], ["done", "Results"]]} onPick={setTab} />}
      <div className="day">
        <div className="col">
          {show("turn") && (turns > 0 || tab === "turn") && <section aria-label="Your turn"><h2 className="under-rule">Your turn {turns > 0 && <small>{turns}</small>}</h2>{!turns && <p className="hint pad">Nothing is waiting on you.</p>}<ul className="roll">
            {day.actions.map((r) => <li key={r.id}><p><b className="handle">{r.c.remote!.buddy}</b> {r.c.remote!.counter ? "countered" : "sent you a challenge"}<br />{getStat(r.c.statId).label}, {vs(r.c)}</p><small className="kind">A {signed(dec(r.c.line))}, {r.c.points} points{Number.isFinite(r.lockAt) ? `, answer by ${at(r.lockAt)}` : ""}</small><button type="button" className="go" onClick={open(r.c)}>Review offer</button></li>)}
            {confirm.map((c) => <li key={c.id}><p><b className="handle">{c.remote!.buddy}</b> {c.remote!.proposal!.kind === "void" ? "wants to void" : "entered a result for"} {vs(c)}</p><button type="button" className="go" onClick={open(c)}>{c.remote!.proposal!.kind === "void" ? "Answer" : "Check result"}</button></li>)}
            {league.map((l) => <li key={l.id}><p>Your week in <b>{l.name}</b> needs a challenge.</p><button type="button" onClick={() => go("leagues")}>Open league</button></li>)}
            {people.map((a) => <li key={a.id}><p><b className="handle">{a.name}</b> wants to connect.</p><button type="button" onClick={() => go("buddies")}>Answer</button></li>)}
            {teams.map((w) => <li key={w.id}><p><b className="handle">{buddies.find((b) => b.id === w.id)?.name ?? "A buddy"}</b> asked to see your team.</p><button type="button" onClick={() => go("buddies")}>Choose what to share</button></li>)}</ul></section>}
          {show("play") && (day.activeCount > 0 || tab === "play") && <section aria-label="In play"><h2 className="under-rule">In play</h2>{!day.activeCount && <p className="hint pad">No accepted challenges yet.</p>}
            {day.progress.map((r) => <LiveCard key={r.id} r={r} me={me!.id} />)}
            <ul className="roll">{day.upcoming.map((r) => <li key={r.id} className="side"><p><b className="handle">{r.c.remote!.buddy}</b><br />{getStat(r.c.statId).label}, {vs(r.c)}<br /><small>{Number.isFinite(r.lockAt) ? `Kicks off ${at(r.lockAt)}` : `Week ${r.week}, settled by hand`}, A {signed(dec(r.c.line))}</small></p><button type="button" onClick={open(r.c)}>View terms</button></li>)}</ul></section>}
          {show("done") && (day.recent.length > 0 || tab === "done") && <section aria-label="Recent results"><h2 className="under-rule">Recent results</h2>{!day.recent.length && <p className="hint pad">No results yet.</p>}<ul className="roll">{day.recent.slice(0, tab === "done" ? 30 : 4).map((r) => <li key={r.id} className="side"><p><b className="handle">{r.c.remote!.buddy}</b>, {getStat(r.c.statId).label.toLowerCase()}<br />{r.status === "void" ? "Void" : r.status === "provisional" ? "Provisional" : "Final"}{r.corrected && r.status !== "void" ? ", corrected" : ""}{r.review ? ", needs a look" : ""}<br /><small>{r.status === "void" ? r.c.voidReason : resultLine(r.c)}</small></p><span className="res">{r.status !== "void" && <b>{r.outcome === "push" ? "Push" : `${pts(r.viewerPoints)} pts`}</b>}<button type="button" className="textlink" onClick={open(r.c)}>{r.corrected ? "See correction" : "View result"}</button></span></li>)}</ul>{day.recent.length > 4 && tab !== "done" && <button type="button" className="textlink" onClick={() => setTab("done")}>See all</button>}</section>}
        </div>
        {tab === "all" && me && buddies.length > 0 && <div className="col">
          <section aria-label="Your buddies"><h2 className="under-rule">Your buddies</h2><ul className="roll">{buddies.slice(0, 5).map((b) => <BuddyRow key={b.id} b={b} teams={shared.filter((t) => t.owner === b.id)} own={own} asked={wants.some((w) => w.mine && w.id === b.id)} on={features.includes("sharing")} />)}</ul>{buddies.length > 5 && <button type="button" className="textlink" onClick={() => go("buddies")}>All buddies</button>}</section>
          {shared.length > 0 && own.length > 0 && <Suggested buddy={shared[0].owner} />}
        </div>}
      </div>
      {none && buddies.length > 0 && <p className="hint">Nothing in play. Quick challenge picks a few even matchups to start from.</p>}
    </div>
  );
}

function LiveCard({ r, me }: { r: DayRow & { stale: boolean }; me: string }) {
  const c = r.c;
  const t = c.remote!.track!;
  const mineA = c.remote!.mine === "A";
  const has = Object.keys(t.lines).length > 0;
  const side = (k: "A" | "B") => <span className={k.toLowerCase()}><small className="handle">{(k === "A") === mineA ? "You" : c.remote!.buddy}</small><span className="score">{shortNames(k === "A" ? c.sideA : c.sideB)} {signed(k === "A" ? dec(c.line) : neg(dec(c.line)))}</span>{has && <b>{k === "A" ? t.a : t.b}</b>}{(k === "A" ? c.sideA : c.sideB).length > 1 && has && <small>{(k === "A" ? c.sideA : c.sideB).map((p) => playerTotal(c, t, p) ?? "–").join(" + ")}</small>}</span>;
  const live = t.games.find((g) => g.status === "live");
  return <article className="live" data-me={me}><span className="flex"><small className="kind">{getStat(c.statId).label}</small><small className="kind">{r.review ? "Needs review" : live ? `In play${live.period ? `, ${live.period} ${live.clock}` : ""}` : r.status === "in_play" ? "In play" : "Awaiting stats"}</small></span>
    <span className="pair">{side("A")}<em>vs</em>{side("B")}</span>
    {has ? <p><b>{standingText(c, t.margin, c.remote!.mine)}</b><br /><small>A {adjusted(c, t.a)} against B {t.b}. </small></p> : <p>Final stats usually arrive the morning after.</p>}
    <span className="flex"><small>{t.updated ? `Updated ${when(t.updated)}${r.stale ? ". Nothing newer yet" : ""}` : "No update yet"}</small><button type="button" onClick={open(c)}>View progress</button></span></article>;
}

function BuddyRow({ b, teams, own, asked, on }: { b: { id: string; name: string }; teams: ReturnType<typeof useSocial>["shared"]; own: Parameters<typeof compareWith>[2]; asked: boolean; on: boolean }) {
  const t = useTask();
  const [open, setOpen] = useState(false);
  return <li className="side">{open && <RivalryDialog buddy={b} onClose={() => setOpen(false)} />}<p><button type="button" className="namelink handle" aria-label={`You and ${b.name}`} onClick={() => setOpen(true)}>{b.name}</button><br /><small>{teams.length ? `Team ready, updated ${when(new Date(Math.max(...teams.map((x) => x.updated))).toISOString())}` : asked ? "Asked for their team" : on ? "Hasn't shared a team" : "Linked"}</small></p>
    {teams.length ? <button type="button" onClick={() => { if (!compareWith(b.id, teams, own)) quickWith(b.id); }}>Compare</button> : on && !asked ? <button type="button" disabled={t.busy} onClick={() => void t.run(async () => { await askForTeam(b.id); say(`Asked ${b.name}`); })}>Request team</button> : <button type="button" onClick={() => go("buddies")}>Open</button>}</li>;
}
function Suggested({ buddy }: { buddy: string }) {
  const s = useAll();
  const { shared } = useSocial();
  const t = shared.find((x) => x.owner === buddy);
  const a = s.rosters.find((r) => r.id === s.rosterA && !r.demo && !isShared(r.id)) ?? s.rosters.find((r) => !r.demo && !isShared(r.id)) ?? null;
  const b = s.rosters.find((r) => r.id === t?.key) ?? null;
  const { list, done } = useQuick(s, buddy, a, b, { stat: "", shape: "", favorite: s.settings.favorite, limit: 3 });
  if (done && !list.length) return null;
  return <section aria-label="Suggested"><h2 className="under-rule">Suggested</h2>{!list.length ? <div className="skeleton" role="status"><span className="sr">Working out matchups</span><i /><i /></div> : <ul className="matchups quick">{list.map((x) => <QuickRow key={x.key} x={x} s={s} who={t!.ownerName} onPick={() => startFrom(x, s.builder.points || 10)} />)}</ul>}<button type="button" className="textlink" onClick={() => quickWith(buddy)}>More for {t?.ownerName}</button></section>;
}
