import { useEffect, useState } from "react";
import { adjusted, standingText, stillNeeds } from "../domain/grade.ts";
import { exactScore } from "../domain/scoring.ts";
import { getStat } from "../domain/stats.ts";
import { closed, closesAt, whyClosed } from "../domain/remote.ts";
import type { Challenge, ChallengePlayer, TrackView } from "../domain/types.ts";
import { add, dec, type Dec, decStr, signed, ZERO } from "../engine/decimal.ts";
import { act, ask, useSocial } from "../net/social.ts";
import { say } from "../state/store.ts";
import { when } from "./bits.tsx";
import { useTask } from "./Buddies.tsx";

const HOURS = 3600e3;
export const at = (n: number): string => when(new Date(n).toISOString());

/** Short words for where an automatic challenge stands. */
export function trackLabel(c: Challenge): string {
  if (closed(c)) return "Closed";
  const t = c.remote?.track;
  if (!t || c.remote!.state === "sent") return "";
  if (c.remote!.state === "accepted") return { scheduled: "Scheduled", live: "In play", awaiting: "Awaiting stats", ready: "Awaiting stats", review: "Needs review", provisional: "", final: "" }[t.state];
  if (c.remote!.state === "settled") return t.state === "provisional" ? "Provisional" : t.state === "review" ? "Needs review" : "Final";
  return "";
}
/** One line for lists. */
export function trackLine(c: Challenge): string {
  const t = c.remote?.track;
  const n = closesAt(c);
  if (c.remote?.state === "sent") return closed(c) ? c.remote.gate?.why || "The games have started, so this offer has closed" : n === null ? c.remote.gate?.note ? "Postponed, no new kickoff time yet" : "" : `Answer by ${at(n)}`;
  if (!t || !c.remote) return "";
  if (c.remote.state !== "accepted") return "";
  if (t.state === "scheduled") return `Locks ${at(t.lock)}, then settles itself`;
  if (t.state === "review") return "Needs a look from you both";
  if (t.state === "live" && t.updated) return standingText(c, t.margin, c.remote.mine);
  return "Awaiting final stats";
}

export function playerTotal(c: Challenge, t: TrackView, p: ChallengePlayer): string | null {
  const l = t.lines[p.id];
  if (!l) return null;
  if (c.scoring) return decStr(exactScore(c.scoring, Object.fromEntries(Object.entries(l.comps).map(([k, v]) => [k, dec(v)]))));
  return decStr(Object.values(l.comps).reduce<Dec>((a, v) => add(a, dec(v)), ZERO));
}
const STATUS = { scheduled: "Not started", live: "In play", final: "Final", postponed: "Postponed", suspended: "Suspended", cancelled: "Cancelled", unlisted: "Off the schedule" } as const;

export function Progress({ c }: { c: Challenge }) {
  const r = c.remote!;
  const t = r.track;
  const { offline, features } = useSocial();
  const task = useTask();
  if (closed(c)) return <p className={r.gate?.why ? "caution" : "hint"}>{whyClosed(c)}</p>;
  if (r.state === "sent" && r.gate?.note) return <p className="notice">{r.gate.note}{closesAt(c) === null ? " It closes at the first kickoff once a time is set." : ` This offer is open until ${at(closesAt(c)!)}.`}</p>;
  if (!t) return features.includes("scoring") && ["sent", "accepted"].includes(r.state) ? <p className="hint">This one is settled by hand. Enter the final stats when the games end, and {r.buddy} confirms them.{r.state === "sent" && r.closes ? ` The offer is open until the first kickoff, ${at(r.closes)}.` : ""}</p> : null;
  const u = getStat(c.statId).unit;
  const started = t.lock <= Date.now();
  const stale = started && r.state === "accepted" && !!t.updated && Date.now() - Date.parse(t.updated) > 12 * HOURS;
  if (r.state === "sent") return <p className="hint">{`Open until the first kickoff, ${at(closesAt(c) ?? t.lock)}. After that it settles itself from final NFL stats.`} If a game is moved or a player has no stat line, you'll both be asked instead.</p>;
  if (!["accepted", "settled"].includes(r.state)) return null;
  const rows = (ps: ChallengePlayer[], k: "a" | "b") => <ul className={k}>{ps.map((p) => { const v = playerTotal(c, t, p); return <li key={p.id}><span>{p.name}</span><b>{v === null ? "–" : v}</b></li>; })}</ul>;
  const moved = t.suggest && Object.keys(t.suggest).length > 0;
  return (
    <section className="track" aria-label="Progress">
      <div className="flex"><h2>{r.state === "settled" ? (t.state === "provisional" ? "Provisional" : t.state === "review" ? "Needs review" : "Final") : trackLabel(c)}</h2><small>{t.updated ? `Stats checked ${when(t.updated)}` : "No stats yet"}</small></div>
      {r.state === "accepted" && started && t.state !== "review" && (Object.keys(t.lines).length > 0 ? <>
        <div className="sums">{rows(c.sideA, "a")}{rows(c.sideB, "b")}</div>
        <p className="say">{standingText(c, t.margin, r.mine)}</p>
        <p className="hint">{t.a}{signed(dec(c.line)) === "0" ? "" : ` ${signed(dec(c.line))} is ${adjusted(c, t.a)}`} against {t.b} {u}. {stillNeeds(c, t.a, t.b)}{t.missing.length ? ` No numbers yet for ${t.missing.join(", ")}.` : ""}</p></> : <p>Awaiting final stats. They usually arrive the morning after a game.</p>)}
      {r.state === "accepted" && !started && <p>Locked in. The first game kicks off {at(t.lock)}.</p>}
      {t.state === "review" && <p className="caution">{t.reason}</p>}
      {t.state === "provisional" && t.finalAt && <p>Stat corrections can still change this until {at(t.finalAt)}.</p>}
      {stale && <p className="caution">There's been no update since {when(t.updated!)}. You can enter the final stats yourselves.</p>}
      {t.games.length > 0 && <ul className="games">{t.games.map((g) => <li key={g.id}><b>{g.away} at {g.home}</b><span>{g.status === "scheduled" && Date.parse(g.kickoff) <= Date.now() ? "No update since kickoff" : STATUS[g.status]}{g.period ? `, ${g.period} ${g.clock}` : ""}{g.status === "scheduled" ? `, ${when(g.kickoff)}` : ""}{g.status === "final" && !g.complete ? ", stats on the way" : ""}</span></li>)}</ul>}
      {task.error && <p className="err" role="alert">{task.error}</p>}
      {moved && !r.proposal && <button type="button" disabled={task.busy || offline} onClick={() => void task.run(async () => { await act(c, "propose", { kind: "result", lines: t.suggest, source: `NFL stats (nflverse), week ${c.week}`, reason: "Later stat correction" }); say(`Sent to ${r.buddy} to confirm`); })}>Ask {r.buddy} to use the new stats</button>}
    </section>
  );
}

interface Entry { n: number; kind: string; outcome: string; a: string | null; b: string | null; source: string; reason: string; at: number }
const WORDS: Record<string, string> = { "auto-result": "Settled from NFL stats", "auto-correct": "Stats corrected", "agreed-result": "You both confirmed", "agreed-void": "Voided, you both agreed" };
/** Every result this challenge has had. Only the last one counts. */
export function ResultHistory({ c }: { c: Challenge }) {
  const { offline } = useSocial();
  const [list, setList] = useState<Entry[] | null>(null);
  useEffect(() => { let on = true; if (!offline && c.remote && ["settled", "void"].includes(c.remote.state)) ask<{ entries: Entry[] }>("ledger", { id: c.remote.id }).then((r) => { if (on) setList(r.entries); }).catch(() => {}); return () => { on = false; }; }, [c.remote?.rev, offline]);
  if (!list || !list.length) return null;
  return <section aria-label="Result history"><h3>Result history</h3><ol className="audit">{list.map((e, i) => <li key={e.n}><time>{at(e.at)}</time><span>{WORDS[e.kind] ?? e.kind}{e.a !== null ? `: ${e.a} to ${e.b}, ${e.outcome === "push" ? "push" : `${e.outcome === "A" ? c.nameA : c.nameB} wins`}` : ""}.{e.reason ? ` ${e.reason}.` : ""}{i === list.length - 1 ? " This one counts." : ""}</span></li>)}</ol></section>;
}
