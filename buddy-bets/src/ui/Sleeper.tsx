import { useState } from "react";
import type { NflPlayer } from "../domain/nfl.ts";
import { newId } from "../domain/challenge.ts";
import { readLeagues, readLineup, readTeams, readUser, searchPlayer, type SleeperLeague, type SleeperLineup, type SleeperTeam, type SleeperUser } from "../domain/sleeper.ts";
import { isBench, type Roster } from "../domain/types.ts";
import { useSocial } from "../net/social.ts";
import { loadNfl } from "../providers/nfl.ts";
import { disconnectTeam, lookup, resetTeam, syncTeam } from "../state/sleeper.ts";
import { say, update, useApp } from "../state/store.ts";
import { Confirm, Field, go, when } from "./bits.tsx";
import { SCORING } from "./Board.tsx";
import { useTask } from "./Buddies.tsx";

interface Got { league: unknown; rosters: unknown; teams: SleeperTeam[] }
/** Four short steps: username, league, team, then a look before anything is saved. */
export function SleeperImport({ kind, onDone }: { kind: "mine" | "friend"; onDone: () => void }) {
  const s = useApp();
  const { me, offline } = useSocial();
  const [name, setName] = useState("");
  const [user, setUser] = useState<SleeperUser | null>(null);
  const [leagues, setLeagues] = useState<SleeperLeague[] | null>(null);
  const [league, setLeague] = useState<SleeperLeague | null>(null);
  const [got, setGot] = useState<Got | null>(null);
  const [team, setTeam] = useState<SleeperTeam | null>(null);
  const [look, setLook] = useState<SleeperLineup | null>(null);
  const [named, setNamed] = useState<Record<string, NflPlayer>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const t = useTask();
  if (!me) return <section className="notice stack"><p>Pick a Buddy Bets username first. Then you can bring a team in from Sleeper.</p><button type="button" className="go" onClick={() => go("buddies")}>Pick a username</button></section>;
  const find = () => void t.run(async () => {
    const u = readUser(await lookup("user", { name: name.trim() }));
    if (!u) throw new Error("Sleeper doesn't have that username.");
    const l = readLeagues(await lookup("leagues", { user: u.id, season: s.season }));
    setUser(u); setLeagues(l);
  });
  const open = (l: SleeperLeague) => void t.run(async () => {
    const [detail, rosters, users] = await Promise.all([lookup("league", { league: l.id }), lookup("rosters", { league: l.id }), lookup("users", { league: l.id })]);
    setGot({ league: detail, rosters, teams: readTeams(rosters, users, user!.id) }); setLeague(l);
  });
  const show = (x: SleeperTeam, n = named) => void t.run(async () => { setLook(readLineup(got!.league, got!.rosters, x.rosterId, await loadNfl(s.season), n)); setTeam(x); });
  const fix = (id: string) => void t.run(async () => { const p = searchPlayer(await loadNfl(s.season), typed[id] ?? ""); if (!p) throw new Error("That name doesn't match one NFL player. Try his full name."); const n = { ...named, [id]: p }; setNamed(n); setLook(readLineup(got!.league, got!.rosters, team!.rosterId, await loadNfl(s.season), n)); });
  const save = () => {
    const id = newId("r");
    const at = new Date().toISOString();
    const r: Roster = { id, name: team!.name.slice(0, 60), owner: kind === "mine" ? s.settings.name : team!.owner.slice(0, 40) || "Friend", league: league!.name, season: league!.season, week: s.week, scoring: look!.scoring, slots: look!.slots, importedAt: at, source: "import", demo: false, link: { provider: "sleeper", leagueId: league!.id, rosterId: team!.rosterId, ownerId: team!.ownerId || "none", season: league!.season, leagueName: league!.name, syncedAt: at, base: look!.slots, changes: [], problem: "", stopped: false, named: Object.fromEntries(Object.entries(named).map(([k, p]) => [k, p.id])) } };
    update((x) => { const side = kind === "mine" ? "rosterA" : "rosterB"; return { ...x, players: { ...x.players, ...Object.fromEntries(look!.players.map((p) => [p.id, p])) }, rosters: [...x.rosters, r], [side]: id }; });
    say(`${r.name} imported from Sleeper`);
    onDone();
  };
  const err = t.error && <p className="err" role="alert">{t.error}</p>;
  if (look && team && league) return (
    <section className="finish" aria-label="Check the team"><h2>{team.name}</h2>
      <dl className="facts"><div><dt>Manager</dt><dd>{team.owner}</dd></div><div><dt>League</dt><dd>{league.name}, {league.season}</dd></div><div><dt>Scoring</dt><dd>{SCORING.find(([k]) => k === look.scoring)![1]}{look.differs.length ? `. This league also uses ${look.differs.join(", ")}, which matchups here don't` : ""}</dd></div>{look.empty > 0 && <div><dt>Empty</dt><dd>{look.empty} starting slot{look.empty > 1 ? "s" : ""}</dd></div>}</dl>
      {([["Starters", look.slots.filter((x) => !isBench(x.slot))], ["Bench and reserve", look.slots.filter((x) => isBench(x.slot))]] as const).map(([h, xs]) => <div key={h}><h3 className="divider">{h} <small>{xs.length}</small></h3><ul className="slots plainrows">{xs.map((x) => { const p = look.players.find((y) => y.id === x.playerId)!; return <li key={x.playerId}><small className="kind">{x.slot}</small><span className="who"><b>{p.name}</b><small>{p.position}, {p.team}</small></span></li>; })}</ul></div>)}
      {look.unknown.length > 0 && <div className="notice stack"><p><b>{look.unknown.length} player{look.unknown.length > 1 ? "s" : ""} couldn't be matched for certain.</b> Name them, or leave them out and add them later.</p>{look.unknown.map((u) => <div key={u.id} className="row"><input aria-label={`Name of the player in ${u.slot}, Sleeper id ${u.id}`} placeholder={`${u.slot} player, id ${u.id}`} value={typed[u.id] ?? ""} onChange={(e) => setTyped({ ...typed, [u.id]: e.target.value })} /><button type="button" disabled={t.busy || !typed[u.id]?.trim()} onClick={() => fix(u.id)}>Match</button></div>)}</div>}
      {err}
      <p className="hint">Imported from Sleeper, read only. It keeps itself up to date until you disconnect it. Importing doesn't share it with anyone or prove who owns it.</p>
      <div className="row"><button type="button" className="go" disabled={!look.slots.length} onClick={save}>Save this team</button><button type="button" onClick={() => { setLook(null); setTeam(null); setNamed({}); }}>Choose another</button></div></section>
  );
  if (got && league) return <section className="finish"><h2>Which team?</h2>{err}<ul className="ruled">{[...got.teams].sort((a, b) => Number(b.mine) - Number(a.mine)).map((x) => <li key={x.rosterId}><button type="button" className="rowlink" disabled={t.busy} onClick={() => show(x)}><span className="who"><b>{x.name}</b><small>{x.owner}{x.mine ? `, managed by ${user!.name}` : ""}</small></span><span className="act">Preview</span></button></li>)}</ul><button type="button" onClick={() => { setGot(null); setLeague(null); }}>Back to leagues</button></section>;
  if (leagues) return <section className="finish"><h2>{user!.name}'s {s.season} leagues</h2>{err}{!leagues.length ? <p>No NFL leagues for {s.season}. Check the season in Settings, or try another username.</p> : <ul className="ruled">{leagues.map((l) => <li key={l.id}><button type="button" className="rowlink" disabled={t.busy} onClick={() => open(l)}><span className="who"><b>{l.name}</b><small>{l.teams} teams</small></span><span className="act">{t.busy ? "Loading" : "Open"}</span></button></li>)}</ul>}<button type="button" onClick={() => { setLeagues(null); setUser(null); }}>Another username</button></section>;
  return <form className="finish plain" onSubmit={(e) => { e.preventDefault(); find(); }}><Field label="Sleeper username" hint="Only public league information is read. No password is needed or asked for." error={t.error || null}>{(id, d) => <input id={id} aria-describedby={d} value={name} maxLength={40} autoCapitalize="none" spellCheck={false} onChange={(e) => { setName(e.target.value); t.clear(); }} />}</Field><button type="submit" className="go" disabled={t.busy || offline || !name.trim()}>{t.busy ? "Looking" : "Find leagues"}</button></form>;
}

/** On an imported team: how fresh it is, what changed, and how to stop. */
export function LinkedTeam({ r }: { r: Roster }) {
  const { offline, shares } = useSocial();
  const [cut, setCut] = useState(false);
  const t = useTask();
  const l = r.link!;
  const base = new Map(l.base.map((x) => [x.playerId, x.slot]));
  const edits = r.slots.filter((x) => base.get(x.playerId) !== x.slot).length + l.base.filter((x) => !r.slots.some((y) => y.playerId === x.playerId)).length;
  return (
    <section className="notice stack" aria-label="Sleeper import"><p><b>Imported from Sleeper</b>, {l.leagueName}. {l.stopped ? "Not updating." : `Last refreshed ${when(l.syncedAt)}.`}</p>
      {l.problem && <p className="caution">{l.problem}</p>}
      {l.changes.length > 0 && <p className="hint">Latest changes: {l.changes.join(", ")}.</p>}
      {edits > 0 && <p className="hint">{edits} change{edits > 1 ? "s" : ""} you made here {edits > 1 ? "are" : "is"} kept when it refreshes.</p>}
      {t.error && <p className="err" role="alert">{t.error}</p>}
      <div className="row">{!l.stopped && <button type="button" disabled={t.busy || offline} onClick={() => void t.run(async () => { await syncTeam(r.id); say("Checked Sleeper"); })}>{t.busy ? "Checking" : "Sync now"}</button>}{edits > 0 && <button type="button" onClick={() => { resetTeam(r.id); say("Back to the Sleeper lineup"); }}>Undo my changes</button>}<button type="button" onClick={() => setCut(true)}>Disconnect</button></div>
      {cut && <Confirm title="Disconnect from Sleeper?" body={`The team stays here as it is now and stops updating.${shares.some((x) => x.roster === r.id) ? " Buddies you share it with still see it. Stop that under Manage sharing." : ""}`} action="Disconnect" onClose={() => setCut(false)} onYes={() => { disconnectTeam(r.id); say("Disconnected"); }} />}</section>
  );
}
