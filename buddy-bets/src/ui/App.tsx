import { Component, type ReactNode, useEffect, useState } from "react";
import { exportBackup } from "../domain/persist.ts";
import { dismissProblem, getState, useStore } from "../state/store.ts";
import { Board } from "./Board.tsx";
import { useAutoFill } from "../state/autofill.ts";
import { needsMe } from "../domain/remote.ts";
import { takeInvite, useSocial, useSync } from "../net/social.ts";
import { Buddies } from "./Buddies.tsx";
import { Builder } from "./Builder.tsx";
import { Calculator } from "./Calculator.tsx";
import { Challenges, closeChallenge, SlipPanel } from "./Challenges.tsx";
import { copy, go, Icon, Mark, type View, VIEWS } from "./bits.tsx";
import { Results } from "./Results.tsx";
import { Rosters } from "./Rosters.tsx";
import { SettingsView } from "./Settings.tsx";

const NAMES: Record<View, string> = { matchups: "Matchups", builder: "Builder", rosters: "Rosters", challenges: "Challenges", buddies: "Buddies", calculator: "Calculator", results: "Results", settings: "Settings", more: "More" };
const read = (): View => { if (takeInvite()) return "buddies"; const h = location.hash.slice(1) as View; return VIEWS.includes(h) ? h : "matchups"; };

export class Boundary extends Component<object, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) { return { error: e.message }; }
  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return <main className="crash"><h1>Something broke on this screen</h1><p>Your saved data is still here. {this.state.error}</p>
      <div className="row"><button type="button" className="go" onClick={() => location.reload()}>Reload</button><button type="button" onClick={() => void copy(exportBackup(getState()), "Backup")}>Copy a backup</button></div></main>;
  }
}

export function App() {
  const { problem, toast, state } = useStore();
  useAutoFill();
  useSync();
  const social = useSocial();
  const [view, setView] = useState<View>(read);
  useEffect(() => {
    const f = () => { setView(read()); window.scrollTo(0, 0); document.getElementById("main")?.focus({ preventScroll: true }); };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  useEffect(() => { document.title = view === "matchups" ? "Buddy Bets" : `${NAMES[view]} | Buddy Bets`; }, [view]);
  const waiting = state.challenges.filter(needsMe).length;
  const live = social.me ? waiting : state.challenges.filter((c) => c.status === "open" || c.status === "accepted").length;
  const asked = social.asks.filter((a) => !a.mine).length;
  const link = (v: View, cls = "") => (
    <a key={v} href={`#${v}`} className={cls} onClick={v === "challenges" ? closeChallenge : undefined} aria-current={view === v || (v === "more" && (view === "results" || view === "settings" || view === "calculator" || view === "buddies")) ? "page" : undefined}>
      <Icon name={v} /><span>{NAMES[v]}</span>{v === "challenges" && live > 0 && <b className="count" aria-label={social.me ? `${live} waiting on you` : `${live} in play`}>{live}</b>}{((v === "buddies") || (v === "more" && cls === "phone")) && asked > 0 && <b className="count" aria-label={`${asked} buddy request${asked > 1 ? "s" : ""}`}>{asked}</b>}
    </a>
  );
  return (
    <div className={`app ${view}`}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      <nav aria-label="Main">
        <div className="brand"><Mark /><span>Buddy Bets</span></div>
        {link("matchups")}{link("builder")}{link("rosters")}{link("challenges")}{link("buddies", "desk")}{link("calculator", "desk")}{link("results", "desk")}{link("settings", "desk")}{link("more", "phone")}
      </nav>
      <main id="main" tabIndex={-1}>
        {problem && <div className="notice warn" role="alert"><p>{problem}</p><button type="button" onClick={dismissProblem}>Dismiss</button></div>}
        {view === "matchups" && <Board />}
        {view === "builder" && <Builder />}
        {view === "rosters" && <Rosters />}
        {view === "challenges" && <Challenges />}
        {view === "buddies" && <Buddies />}
        {view === "calculator" && <Calculator />}
        {view === "results" && <Results />}
        {view === "settings" && <SettingsView />}
        {view === "more" && <><h1>More</h1><div className="stack"><button type="button" className="big" onClick={() => go("buddies")}><Icon name="buddies" /><span><b>Buddies</b>{social.me ? `Signed in as ${social.me.name}. Invites, requests and head-to-head scores` : "Pick a username and link up to compete"}</span></button><button type="button" className="big" onClick={() => go("calculator")}><Icon name="calculator" /><span><b>Stat line calculator</b>Score a stat line, compare two, and see the odds of hitting it</span></button><button type="button" className="big" onClick={() => go("results")}><Icon name="results" /><span><b>Results</b>Records, points and finished challenges</span></button><button type="button" className="big" onClick={() => go("settings")}><Icon name="settings" /><span><b>Settings</b>Scoring, odds, model and your data</span></button></div></>}
      </main>
      {(view === "matchups" || view === "builder") && state.challenges.length > 0 && <SlipPanel />}
      <div className="toast" role="status" aria-live="polite">{toast && <span key={toast.id}>{toast.text}</span>}</div>
    </div>
  );
}
