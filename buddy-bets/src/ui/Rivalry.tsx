import { useEffect, useRef, useState } from "react";
import { rivalry, seasonOf } from "../domain/rivalry.ts";
import { resultLine, toRow } from "../domain/gameday.ts";
import { adjusted } from "../domain/grade.ts";
import { shortNames } from "../domain/rule.ts";
import { getStat } from "../domain/stats.ts";
import type { Challenge } from "../domain/types.ts";
import { exactPlayer } from "../domain/nfl.ts";
import { dec, signed } from "../engine/decimal.ts";
import { stopSharing as stopTeam, useSocial } from "../net/social.ts";
import { loadNfl } from "../providers/nfl.ts";
import { isShared, useAll } from "../state/shared.ts";
import { getState, say, update, useApp } from "../state/store.ts";
import { copy, Dialog, fileSlug, go } from "./bits.tsx";
import { sessionStart } from "./Board.tsx";
import { useTask } from "./Buddies.tsx";
import { openChallenge } from "./Challenges.tsx";
import { type Quick, quickWith, startFrom } from "./Quick.tsx";

const net = (n: number): string => `${n > 0 ? "+" : ""}${n}`;
const WORD = { W: "Win", L: "Loss", P: "Push" } as const;

export function RivalryDialog({ buddy, onClose }: { buddy: { id: string; name: string }; onClose: () => void }) {
  const s = useApp();
  const all = useAll();
  const { me, buddies } = useSocial();
  const seasons = [...new Set([s.season, ...s.challenges.filter((c) => !c.demo && c.remote?.buddyId === buddy.id).map((c) => c.season)])].sort((a, b) => b - a);
  const [season, setSeason] = useState(seasons.find((y) => s.challenges.some((c) => c.season === y && c.remote?.buddyId === buddy.id)) ?? s.season);
  const r = rivalry(s.challenges, me!.id, buddy.id, season);
  const linked = buddies.some((b) => b.id === buddy.id);
  const last = r.rows.find((x) => x.status === "final" || x.status === "provisional");
  const rematch = async (c: Challenge) => {
    // The same kind of matchup if everyone's still playable this week. Otherwise a fresh list.
    const f = await loadNfl(s.season).catch(() => null);
    const ps = [...c.sideA, ...c.sideB];
    const ok = f && ps.every((p) => { const x = exactPlayer(f, p); const g = x && f.data.slate.find((y) => y.week === s.week && (y.home === x.team || y.away === x.team)); return !!g && Date.parse(g.kickoff) > Date.now() && all.rosters.some((t) => t.season === s.season && t.slots.some((y) => y.playerId === p.id)); });
    onClose();
    if (ok) startFrom({ buddyId: buddy.id, sideA: c.sideA.map((p) => p.id), sideB: c.sideB.map((p) => p.id), stat: c.statId, lineA: 0 } as Quick, c.points, true); else { say("Those players can't all be used this week, so here are fresh matchups"); quickWith(buddy.id); }
  };
  const hi = Math.max(0, ...r.trend.map((t) => t.total));
  const lo = Math.min(0, ...r.trend.map((t) => t.total));
  const x = (i: number) => (r.trend.length < 2 ? 150 : 8 + (i * 284) / r.trend.length);
  const y = (v: number) => 70 - ((v - lo) / (hi - lo || 1)) * 60;
  return (
    <Dialog title={`You and ${buddy.name}`} onClose={onClose}>
      {seasons.length > 1 && <label className="mini"><span>Season</span><select value={season} onChange={(e) => setSeason(Number(e.target.value))}>{seasons.map((v) => <option key={v}>{v}</option>)}</select></label>}
      {!r.rows.length ? <p>No challenges yet this season.</p> : <>
        <dl className="facts"><div><dt>{season} record</dt><dd>{r.win}-{r.loss}{r.push ? `-${r.push}` : ""}</dd></div><div><dt>Points between you</dt><dd>{net(r.points)}</dd></div><div><dt>Last {r.last.length > 1 ? r.last.length : "result"}</dt><dd>{r.last.length ? <span className="form">{r.last.map((k, i) => <i key={i} className={k.toLowerCase()} title={WORD[k]}>{k}</i>)}</span> : "None final"}</dd></div></dl>
        {r.trend.length > 1 && <figure className="trend"><svg viewBox="0 0 300 80" role="img" aria-label={`Points between you after each result: ${r.trend.map((t) => net(t.total)).join(", ")}`}><line x1={8} x2={292} y1={y(0)} y2={y(0)} /><polyline points={[`8,${y(0)}`, ...r.trend.map((v, i) => `${x(i + 1)},${y(v.total)}`)].join(" ")} /><circle cx={x(r.trend.length)} cy={y(r.trend[r.trend.length - 1].total)} r={4} /></svg><figcaption>Points between you, weeks {r.trend[0].week} to {r.trend[r.trend.length - 1].week}. Above the line is your lead.</figcaption></figure>}
        {r.provisional > 0 && <p className="hint">{r.provisional} provisional result{r.provisional > 1 ? "s aren't" : " isn't"} counted yet.</p>}
        <ul className="roll">{r.rows.slice(0, 12).map((v) => <li key={v.id} className="side"><p>Week {v.week}, {getStat(v.c.statId).label.toLowerCase()}<br /><small>{v.c.result ? resultLine(v.c) : v.status === "void" ? "Void" : v.status === "open" ? "Offer open" : "In play"}</small></p><span className="res">{v.c.result && v.status !== "void" && <b>{v.outcome === "push" ? "Push" : net(v.viewerPoints)}</b>}<button type="button" className="textlink" onClick={() => { onClose(); openChallenge(v.id); go("challenges"); }}>{v.status === "provisional" ? "Provisional" : "Open"}</button></span></li>)}</ul></>}
      {!linked ? <p className="hint">You aren't linked any more. Finished challenges stay.</p> : last ? <button type="button" className="go" onClick={() => void rematch(last.c)}>Rematch</button> : <button type="button" className="go" onClick={() => { onClose(); quickWith(buddy.id); }}>Quick challenge</button>}
    </Dialog>
  );
}

/* ---------- a picture of a result ---------- */

/** Only what's ticked below goes in the picture. Never a league, a code or anyone else. */
export function ResultCard({ c, onClose }: { c: Challenge; onClose: () => void }) {
  const { me } = useSocial();
  const [names, setNames] = useState(false);
  const [users, setUsers] = useState(true);
  const ref = useRef<HTMLCanvasElement | null>(null);
  const t = useTask();
  const stat = getStat(c.statId);
  const mineA = c.remote!.mine === "A";
  const early = toRow(c, me!.id)?.status === "provisional";
  const won = c.result!.outcome === "push" ? null : c.result!.outcome === c.remote!.mine;
  const you = users ? me!.name : "Me";
  const them = users ? c.remote!.buddy : "My buddy";
  const side = (a: boolean) => ({ who: a === mineA ? you : them, total: a ? c.result!.totalA : c.result!.totalB, players: shortNames(a ? c.sideA : c.sideB) });
  const words = `${won === null ? `${you} and ${them} pushed` : `${won ? you : them} beat ${won ? them : you}`}. ${stat.label}, week ${c.week}${early ? " (provisional)" : ""}: ${side(true).who} ${adjusted(c, c.result!.totalA)} with the line, ${side(false).who} ${c.result!.totalB}. ${c.points} bragging points.`;
  useEffect(() => {
    const paint = () => {
      const g = ref.current?.getContext("2d");
      if (!g) return;
      const css = getComputedStyle(document.documentElement);
      const [ink, blue, coral] = ["--ink", "--blue", "--red"].map((k, i) => css.getPropertyValue(k).trim() || ["#141b24", "#164bdf", "#ff5630"][i]);
      const display = css.getPropertyValue("--display").trim() || "sans-serif";
      const font = (size: number, f = display) => { g.font = `700 ${size}px ${f}`; };
      const fit = (text: string, size: number, w: number, px: number, py: number) => { let n = size; do font(n); while (g.measureText(text).width > w && (n -= 4) > 28); g.fillText(text, px, py, w); };
      g.fillStyle = blue; g.fillRect(0, 0, 1080, 1080);
      g.fillStyle = coral; g.beginPath(); g.moveTo(860, 0); g.lineTo(1080, 0); g.lineTo(1080, 420); g.closePath(); g.fill();
      g.fillStyle = "#fff"; g.textAlign = "left"; font(56); g.fillText("BUDDY BETS", 70, 120);
      fit(won === null ? "PUSH" : `${(won ? you : them)} WINS`.toUpperCase().replace(/^ME WINS$/, "I WON"), 170, 760, 70, 330);
      font(46); g.fillText(`${stat.label}, week ${c.week}${early ? ", provisional" : ""}`, 70, 410, 940);
      g.fillStyle = ink; g.fillRect(0, 480, 1080, 600);
      g.fillStyle = "#fff"; g.fillRect(539, 540, 2, 330);
      [side(true), side(false)].forEach((v, i) => {
        const px = i ? 590 : 70;
        g.fillStyle = "#fff"; fit(v.who, 60, 420, px, 600);
        font(170); g.fillText(v.total, px, 770, 420);
        g.fillStyle = "#c8ced5"; if (names) fit(v.players, 40, 420, px, 840);
      });
      g.fillStyle = "#fff"; font(46); g.fillText(`${side(true).who} had ${signed(dec(c.line))}`, 70, 950, 940);
      g.fillStyle = "#c8ced5"; font(38); g.fillText(`${c.points} bragging points. No money.`, 70, 1015, 940);
    };
    paint();
    void document.fonts?.load(`700 100px ${getComputedStyle(document.documentElement).getPropertyValue("--display") || "sans-serif"}`).then(paint).catch(() => {});
  }, [names, users]);
  const share = () => void t.run(async () => {
    const blob = await new Promise<Blob | null>((ok) => ref.current!.toBlob(ok, "image/png"));
    if (!blob) throw new Error("The picture couldn't be made. Copy the words instead.");
    const file = new File([blob], `${fileSlug(`buddy-bets week ${c.week}`)}.png`, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) { if ((e as Error).name !== "AbortError") throw new Error("Sharing didn't work. Copy the words instead."); } return; }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); say("Picture saved");
  });
  return <Dialog title="Share this result" onClose={onClose}>
    <canvas ref={ref} width={1080} height={1080} className="result-card" role="img" aria-label={words} />
    <label className="check"><input type="checkbox" checked={users} onChange={(e) => setUsers(e.target.checked)} />Show usernames</label><label className="check"><input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} />Show the players</label>
    <p className="hint">{early ? "Stat corrections can still change this result. " : ""}This is everything in the picture. Nothing is sent until you share it.</p>{t.error && <p className="err" role="alert">{t.error}</p>}
    <div className="row"><button type="button" className="go" disabled={t.busy} onClick={share}>{"share" in navigator ? "Share picture" : "Save picture"}</button><button type="button" onClick={() => void copy(words, "Result")}>Copy words</button></div></Dialog>;
}

/* ---------- a new season ---------- */

/** Nothing moves into a new season by itself: teams are picked again and sharing starts over. */
export function NewSeason() {
  const s = useApp();
  const { me, ready, shares, offline } = useSocial();
  // Who can see your teams has to be known before it can be switched off.
  const unsure = !!me && (offline || !ready);
  const next = seasonOf(Date.now());
  const own = s.rosters.filter((r) => !r.demo && !isShared(r.id) && r.season < next);
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState<string[]>([]);
  const t = useTask();
  if (s.season >= next) return null;
  const turn = () => void t.run(async () => {
    for (const id of [...new Set(shares.map((x) => x.roster))]) await stopTeam(id);
    const first = getState().rosters.find((r) => keep.includes(r.id));
    update((x) => ({ ...x, season: next, week: 1, rosterA: first?.id ?? null, rosterB: null, builder: { ...x.builder, sideA: [], sideB: [], line: "", editing: null, revisionOf: null }, rosters: x.rosters.map((r) => (keep.includes(r.id) ? { ...r, season: next, week: 1, link: null } : r)) }));
    say(`Welcome to ${next}`); setOpen(false);
    if (!first) { sessionStart("mine", "home"); go("rosters"); }
  });
  return <section className="notice stack" aria-label="New season"><p><b>The {next} season is here.</b> Your {s.season} results stay as they are.</p><button type="button" className="go" onClick={() => setOpen(true)}>Set up {next}</button>
    {open && <Dialog title={`Set up ${next}`} onClose={() => setOpen(false)}>{own.length > 0 ? <><p>Tick a team only if it's the same this season. Drafted a new one? Leave it off and add the new team next.</p>{own.map((r) => <label key={r.id} className="check"><input type="checkbox" checked={keep.includes(r.id)} onChange={(e) => setKeep((k) => (e.target.checked ? [...k, r.id] : k.filter((v) => v !== r.id)))} />{r.name}, {r.slots.length} players</label>)}</> : <p>You'll add this season's team next.</p>}
      <p className="hint">{shares.length ? "Team sharing stops, and you choose again who sees this season's team. " : ""}Old projections and lines aren't carried over. Unticked teams stay under Rosters, marked {s.season}.</p>{unsure && <p className="hint" role="status">{offline ? "Reconnect first, so team sharing can be stopped." : "Checking who can see your teams."}</p>}{t.error && <p className="err" role="alert">{t.error}</p>}
      <button type="button" className="go" disabled={t.busy || unsure} onClick={turn}>{keep.length ? `Start ${next}` : `Start ${next} and add a team`}</button></Dialog>}</section>;
}
