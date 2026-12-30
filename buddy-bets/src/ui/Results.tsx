import { useMemo, useState } from "react";
import { favoriteStats, standings, unanswered } from "../domain/results.ts";
import { sideText } from "../domain/challenge.ts";
import { getStat } from "../domain/stats.ts";
import { STATUSES } from "../domain/types.ts";
import { dec, signed } from "../engine/decimal.ts";
import { useApp } from "../state/store.ts";
import { Empty } from "./Board.tsx";
import { go, Seg } from "./bits.tsx";
import { openChallenge, STATUS_LABEL } from "./Challenges.tsx";

export function Results() {
  const s = useApp();
  const [demo, setDemo] = useState<"real" | "demo">(s.challenges.some((c) => !c.demo) || !s.challenges.length ? "real" : "demo");
  const [week, setWeek] = useState("");
  const [friend, setFriend] = useState("");
  const [stat, setStat] = useState("");
  const [status, setStatus] = useState("");
  const pool = s.challenges.filter((c) => c.demo === (demo === "demo") && c.status !== "draft" && !unanswered(c));
  const people = [...new Map(pool.flatMap((c) => [c.nameA, c.nameB]).map((n) => [n.toLowerCase(), n])).values()].sort();
  const list = useMemo(() => pool.filter((c) => (!week || c.week === Number(week)) && (!friend || [c.nameA, c.nameB].some((n) => n.toLowerCase() === friend)) && (!stat || c.statId === stat) && (!status || c.status === status)), [s.challenges, demo, week, friend, stat, status]);
  const table = standings(list);
  const fav = favoriteStats(list);
  return (
    <>
      <h1>Results</h1>
      <Seg label="Which challenges" value={demo} options={[["real", "Your challenges"], ["demo", "Demo"]]} onPick={setDemo} />
      {!pool.length ? <Empty title={demo === "demo" ? "No demo challenges" : "No results yet"} body="Challenges show up here once they're opened. They count after you enter the final stats." action="See matchups" onGo={() => go("matchups")} /> : <>
        <div className="controls">
          <label className="mini"><span>Week</span><select value={week} onChange={(e) => setWeek(e.target.value)}><option value="">All</option>{[...new Set(pool.map((c) => c.week))].sort((a, b) => a - b).map((w) => <option key={w}>{w}</option>)}</select></label>
          <label className="mini"><span>Person</span><select value={friend} onChange={(e) => setFriend(e.target.value)}><option value="">Everyone</option>{people.map((p) => <option key={p} value={p.toLowerCase()}>{p}</option>)}</select></label>
          <label className="mini"><span>Stat</span><select value={stat} onChange={(e) => setStat(e.target.value)}><option value="">All</option>{[...new Set(pool.map((c) => c.statId))].map((x) => <option key={x} value={x}>{getStat(x).short}</option>)}</select></label>
          <label className="mini"><span>Status</span><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{STATUSES.filter((x) => x !== "draft").map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}</select></label>
        </div>
        <section><h2>Standings</h2><div className="scroll"><table><thead><tr><th scope="col">Name</th><th scope="col">Points</th><th scope="col">W</th><th scope="col">L</th><th scope="col">Push</th><th scope="col">Void</th><th scope="col">Pending</th></tr></thead>
          <tbody>{table.map((r) => <tr key={r.name}><th scope="row">{r.name}</th><td className="pts">{r.points}</td><td>{r.win}</td><td>{r.loss}</td><td>{r.push}</td><td>{r.void}</td><td>{r.pending}</td></tr>)}</tbody></table></div>
          <p className="hint">The winner takes a challenge's points. Pending ones don't count for or against anyone.</p></section>
        {fav.length > 0 && <section><h2>Most played stats</h2><ul className="fav">{fav.map((f) => <li key={f.statId}><span>{getStat(f.statId).short}</span><i style={{ width: `${(f.n / fav[0].n) * 100}%` }} /><b>{f.n}</b></li>)}</ul></section>}
        <section><h2>History</h2><ul className="history">{list.map((c) => <li key={c.id}><button type="button" onClick={() => { openChallenge(c.id); go("challenges"); }}><span className="who"><b>{sideText(c.sideA)} {signed(dec(c.line))} vs {sideText(c.sideB)}</b><small>{getStat(c.statId).short}, week {c.week}. {c.result ? `${c.result.totalA} to ${c.result.totalB}, ${c.result.outcome === "push" ? "push" : `${c.result.outcome === "A" ? c.nameA : c.nameB} won`}` : c.status === "void" ? c.voidReason : "Waiting on final stats"}</small></span><span className={`status ${c.status}`}>{STATUS_LABEL[c.status]}</span></button></li>)}</ul>{!list.length && <p>Nothing matches those filters.</p>}</section></>}
    </>
  );
}
