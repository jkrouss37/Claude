import { Component, type ReactNode, useEffect, useRef, useState } from "react";
import { exportBackup } from "../domain/persist.ts";
import { needsMe } from "../domain/remote.ts";
import { currentSocial, takeInvite, takeLeague, useSocial, useSync } from "../net/social.ts";
import { useAutoFill } from "../state/autofill.ts";
import { useTeamSync } from "../state/sleeper.ts";
import { dismissProblem, getState, useStore } from "../state/store.ts";
import { Wordmark } from "./art.tsx";
import { Board } from "./Board.tsx";
import { Buddies } from "./Buddies.tsx";
import { Builder } from "./Builder.tsx";
import { copy, go, type View, VIEWS } from "./bits.tsx";
import { Calculator } from "./Calculator.tsx";
import { Challenges, closeChallenge } from "./Challenges.tsx";
import { Home } from "./Home.tsx";
import { QuickPage } from "./Quick.tsx";
import { Inbox, openBet, takeAlert } from "./Inbox.tsx";
import { Leagues } from "./Leagues.tsx";
import { Results } from "./Results.tsx";
import { Rosters } from "./Rosters.tsx";
import { SettingsView } from "./Settings.tsx";

const NAMES: Record<View, string> = { home: "Home", quick: "Quick challenge", matchups: "Matchups", builder: "Builder", rosters: "Rosters", challenges: "Challenges", buddies: "Buddies", leagues: "Leagues", inbox: "Inbox", calculator: "Calculator", results: "Results", settings: "Settings", more: "More" };
/** On narrow screens these live under More. */
const DEEP: View[] = ["buddies", "leagues", "calculator", "results", "settings", "inbox"];
/** Room for these in the bar on wide screens. */
const WIDE: View[] = ["buddies", "leagues", "results", "settings"];
const read = (): View => { if (takeInvite()) return "buddies"; if (takeLeague()) return "leagues"; if (takeAlert()) return "challenges"; const h = location.hash.slice(1) as View; return VIEWS.includes(h) ? h : currentSocial().me ? "home" : "matchups"; };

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
  useTeamSync();
  const social = useSocial();
  const [view, setView] = useState<View>(read);
  const at = useRef(view);
  useEffect(() => {
    const f = () => {
      const v = read();
      if (v === at.current) return;
      at.current = v;
      setView(v);
      window.scrollTo(0, 0);
      document.getElementById("main")?.focus({ preventScroll: true });
    };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  useEffect(() => {
    const f = (e: MessageEvent) => { const d = e.data as { bet?: string } | null; if (typeof d?.bet === "string" && /^[a-z0-9]{16}$/.test(d.bet)) void openBet(d.bet, true); };
    navigator.serviceWorker?.addEventListener("message", f);
    return () => navigator.serviceWorker?.removeEventListener("message", f);
  }, []);
  useEffect(() => { document.title = view === "matchups" ? "Buddy Bets" : `${NAMES[view]} | Buddy Bets`; }, [view]);
  const waiting = state.challenges.filter(needsMe).length;
  const live = social.me ? waiting : state.challenges.filter((c) => c.status === "open" || c.status === "accepted").length;
  const asked = social.asks.filter((a) => !a.mine).length;
  const demo = state.rosters.some((r) => r.demo && (r.id === state.rosterA || r.id === state.rosterB));
  const tap = (v: View) => () => { if (v === "challenges") closeChallenge(); if (v === view) window.dispatchEvent(new Event("bb-home")); };
  const link = (v: View, cls = "") => (
    <a key={v} href={`#${v}`} className={cls} onClick={tap(v)} aria-current={view === v ? "page" : v === "more" && DEEP.includes(view) ? "true" : undefined}>
      {NAMES[v]}{v === "challenges" && live > 0 && <b className="count" aria-label={social.me ? `${live} waiting on you` : `${live} in play`}>{live}</b>}{(v === "buddies" || v === "more") && asked > 0 && <b className="count" aria-label={`${asked} buddy request${asked > 1 ? "s" : ""}`}>{asked}</b>}
    </a>
  );
  return (
    <div className={`app on-${view}`}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      <header className="top"><div>
        <a className="home" href={social.me ? "#home" : "#matchups"} onClick={tap(social.me ? "home" : "matchups")} aria-label={social.me ? "Buddy Bets, go home" : "Buddy Bets, go to matchups"}><Wordmark /></a>
        <nav aria-label="Main">{link("home")}{link("matchups")}{link("builder")}{link("rosters")}{link("challenges")}{WIDE.map((v) => link(v, "deep"))}{link("more", "shallow")}</nav>
        <span className="corner">{social.me && social.features.length > 0 && <a className="bell" href="#inbox" aria-current={view === "inbox" ? "page" : undefined} aria-label={social.unread ? `Inbox, ${social.unread} new` : "Inbox"}><svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth={2} d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4" /></svg>{social.unread > 0 && <b className="count">{social.unread}</b>}</a>}<small className="edition">{demo && <>Demo <i>/</i> </>}Wk {state.week}</small></span>
      </div></header>
      <main id="main" tabIndex={-1}>
        {problem && <div className="notice warn" role="alert"><p>{problem}</p><button type="button" onClick={dismissProblem}>Dismiss</button></div>}
        {view === "home" && <Home />}
        {view === "quick" && <QuickPage />}
        {view === "matchups" && <Board />}
        {view === "builder" && <Builder />}
        {view === "rosters" && <Rosters />}
        {view === "challenges" && <Challenges />}
        {view === "buddies" && <Buddies />}
        {view === "leagues" && <Leagues />}
        {view === "inbox" && <Inbox />}
        {view === "calculator" && <Calculator />}
        {view === "results" && <Results />}
        {view === "settings" && <SettingsView />}
        {view === "more" && <><h1>More</h1><ul className="ruled">
          <More v="buddies" title="Buddies" text={social.me ? `Signed in as ${social.me.name}. Invites, requests and head-to-head scores` : "Pick a username and link up to compete"} />
          {social.features.includes("leagues") && <More v="leagues" title="Leagues" text={social.leagues.length ? social.leagues.map((l) => l.name).join(", ") : "A ranked matchup every week with a private group"} />}
          {social.me && social.features.length > 0 && <More v="inbox" title="Inbox" text={social.unread ? `${social.unread} new` : "Offers, answers, results and alerts"} />}
          <More v="calculator" title="Stat line calculator" text="Score a stat line, compare two, and see the odds of hitting it" />
          <More v="results" title="Results" text="Records, points and finished challenges" />
          <More v="settings" title="Settings" text="Scoring, odds, model and your data" /></ul></>}
      </main>
      <div className="toast" role="status" aria-live="polite">{toast && <span key={toast.id}>{toast.text}</span>}</div>
    </div>
  );
}
const More = ({ v, title, text }: { v: View; title: string; text: string }) => <li><button type="button" className="rowlink" onClick={() => go(v)}><span className="who"><b>{title}</b><small>{text}</small></span><span aria-hidden="true">→</span></button></li>;
