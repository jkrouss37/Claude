import { useEffect, useSyncExternalStore } from "react";
import { type Bet, dropMissing, fromBet, mergeBets, toTerms } from "../domain/remote.ts";
import { autoFor, exactPlayer } from "../domain/nfl.ts";
import type { Position } from "../domain/stats.ts";
import { type AppState, type Challenge, isBench, type Roster } from "../domain/types.ts";
import { loadNfl } from "../providers/nfl.ts";
import { getState, onChange, say, update } from "../state/store.ts";

/** Usernames, buddies and shared challenges. Talks only to this site's own /api. */
const KEY = "buddy-bets.account";
interface Account { id: string; name: string; token: string }
export interface Person { id: string; name: string }
export type Scope = "starters" | "bench";
export interface TeamPlayer { id: string; nfl: string | null; name: string; position: Position; team: string; slot: string }
interface TeamBody { name: string; season: number; week: number; scoring: "standard" | "half" | "ppr"; players: TeamPlayer[] }
/** A buddy's team, as much of it as they chose to share. */
export interface SharedTeam extends TeamBody { key: string; owner: string; ownerName: string; scope: Scope; stamp: string; updated: number }
export interface MyShare { buddy: string; roster: string; scope: Scope; rev: number; teamRev: number | null; updated: number | null }
export interface InboxItem { id: string; bet: string; kind: "sent" | "accepted" | "completed" | "corrected"; title: string; at: number; seen: boolean }
export interface Prefs { on: Record<InboxItem["kind"], boolean>; quiet: { from: string; to: string; tz: string } | null; hidden: boolean }
export interface LeagueRef { id: string; name: string; season: number; mine: boolean; todo: number }
export interface Pairing { id: string; league: string; to: Person; statId: string; points: number; week: number; season: number; lock: number }
export interface Social {
  me: Account | null; invite: string; buddies: Person[]; asks: (Person & { mine: boolean })[];
  /** ready: talked to the server at least once this session */
  ready: boolean; problem: string; joining: string | null;
  /** The last try couldn't reach the server, so what's shown may be old. */
  offline: boolean;
  /** Buddy id you're setting up a challenge for. Separate from rosters and sides. */
  recipient: string | null;
  /** A saved draft to come back to after linking. */
  returnTo: string | null;
  /** Parts the server has switched on. */
  features: string[]; pushKey: string | null;
  shares: MyShare[]; shared: SharedTeam[]; wants: { id: string; mine: boolean }[];
  /** Teams edited on another device too, waiting for you to choose. */
  clash: string[]; publishing: "idle" | "waiting" | "sending";
  /** Buddies whose shared lineup changed since you last looked. */
  changed: string[];
  inbox: InboxItem[]; unread: number; prefs: Prefs | null;
  leagues: LeagueRef[]; /** This week's league matchup, while you build it. */ pairing: Pairing | null; joiningLeague: string | null; syncedAt: number;
}
const readAccount = (): Account | null => {
  try { const a = JSON.parse(localStorage.getItem(KEY) ?? "null") as Account | null; return a && typeof a.token === "string" && typeof a.id === "string" && typeof a.name === "string" ? a : null; } catch { return null; }
};
/* Names only, so your buddies still show when you're offline. Never codes or tokens. */
const SEEN = "buddy-bets.buddies";
const JOIN = "buddy-bets.join";
const seen = (): Person[] => { try { const a = JSON.parse(localStorage.getItem(SEEN) ?? "[]") as Person[]; return Array.isArray(a) ? a.filter((p) => typeof p?.id === "string" && typeof p.name === "string").map((p) => ({ id: p.id, name: p.name.slice(0, 20) })) : []; } catch { return []; } };
const tab = { get: (k: string): string | null => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null): void => { try { if (v) sessionStorage.setItem(k, v); else sessionStorage.removeItem(k); } catch { /* lasts until the page closes */ } } };
const LEAGUE = "buddy-bets.league";
const NEW = { features: [] as string[], pushKey: null, shares: [] as MyShare[], shared: [] as SharedTeam[], wants: [], clash: [] as string[], publishing: "idle" as const, changed: [] as string[], inbox: [] as InboxItem[], unread: 0, prefs: null, leagues: [] as LeagueRef[], pairing: null, joiningLeague: null, syncedAt: 0 };
let social: Social = { me: readAccount(), invite: "", buddies: readAccount() ? seen() : [], asks: [], ready: false, problem: "", joining: tab.get(JOIN), offline: false, recipient: null, returnTo: null, ...NEW, joiningLeague: tab.get(LEAGUE) };
export const currentSocial = (): Social => social;
let since = 0;
/** A list that took more than one page and isn't finished. A failed page picks up from here next time. */
let paging: { me: string; full: boolean; from: number; mark: number; after: Cursor; seen: Set<string> } | null = null;
/** Challenges the server confirmed it has, by when they were first made. */
const sent = new Map<string, string>();
/** Sends that may or may not have arrived. */
const unsure = new Set<string>();
const subs = new Set<() => void>();
const set = (p: Partial<Social>): void => { social = { ...social, ...p }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useSocial = (): Social => useSyncExternalStore(subscribe, () => social);

export const canLink = typeof location !== "undefined" && location.protocol.startsWith("http");

async function call<T>(name: string, body: object = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`./api/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(social.me ? { authorization: `Bearer ${social.me.token}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  } catch { set({ offline: true }); throw new Error("Couldn't reach Buddy Bets. Check your connection."); }
  if (social.offline) set({ offline: false });
  const j = (await r.json().catch(() => ({ error: "Buddy Bets isn't answering. Try again in a minute." }))) as T & { error?: string };
  if (r.status === 401 && social.me) { forget(); set({ problem: j.error ?? "You're signed out." }); }
  if (!r.ok) throw new Error(j.error ?? "Something went wrong.");
  return j;
}

function signIn(a: Account): void {
  const me = { id: a.id, name: a.name, token: a.token };
  try { localStorage.setItem(KEY, JSON.stringify(me)); } catch { /* works until the page closes */ }
  since = 0; paging = null;
  set({ me, problem: "", ready: false });
  update((s) => (s.settings.name === "You" ? { ...s, settings: { ...s.settings, name: a.name } } : s));
}
/** Drop the account and its shared challenges from this device. The server keeps them. */
export function forget(): void {
  void import("./push.ts").then((p) => p.dropPush());
  try { localStorage.removeItem(KEY); localStorage.removeItem(SEEN); localStorage.removeItem(PUB); } catch { /* nothing stored */ }
  since = 0; paging = null;
  sent.clear();
  set({ me: null, invite: "", buddies: [], asks: [], ready: false, recipient: null, ...NEW });
  if (getState().challenges.some((c) => c.remote)) update((s) => ({ ...s, challenges: s.challenges.filter((c) => !c.remote) }));
}

interface Cursor { at: number; id: string }
interface Page { now: number; bets: Bet[]; next?: Cursor | null }
interface SyncReply extends Page { me: { id: string; name: string; invite: string }; now: number; buddies: Person[]; asks: Social["asks"]; bets: Bet[]; features?: string[]; pushKey?: string; shares?: MyShare[]; shared?: (SharedTeam & { same?: boolean })[]; wants?: Social["wants"]; inbox?: InboxItem[]; unread?: number; prefs?: Prefs; leagues?: LeagueRef[] }
/** The server's list is the whole truth: a team missing from it is gone from here too. */
function arrivals(r: SyncReply): Partial<Social> {
  const before = new Map(social.shared.map((t) => [t.key, t]));
  let same = social.shared.length === (r.shared?.length ?? 0);
  const news: string[] = [];
  const shared = (r.shared ?? []).map((t) => {
    const old = before.get(t.key);
    if (t.same && old) return old;
    same = false;
    if (old && old.stamp !== t.stamp) news.push(t.key);
    return { ...t, players: (t.players ?? []).filter((p) => p.id && p.name) };
  });
  return { features: r.features ?? [], pushKey: r.pushKey ?? null, shares: r.shares ?? [], shared: same ? social.shared : shared, wants: r.wants ?? [], inbox: r.inbox ?? [], unread: r.unread ?? 0, prefs: r.prefs ?? null, leagues: r.leagues ?? [], syncedAt: Date.now(), changed: [...new Set([...social.changed.filter((k) => shared.some((t) => t.key === k)), ...news])] };
}
let running: Promise<void> | null = null;
export function sync(): Promise<void> {
  if (!social.me) return Promise.resolve();
  running ??= (async () => {
    try {
      const mine = social.me!.id;
      const take = (bets: Bet[]) => {
        for (const b of bets) { const made = (b.terms as { createdAt?: unknown } | null)?.createdAt; if (b.sender === mine && typeof made === "string") sent.set(made, `net-${b.id}`); }
        const got = bets.map((b) => fromBet(b, mine)).filter((c): c is Challenge => !!c);
        if (!got.length) return;
        const before = getState().challenges;
        // Pages only ever add or update. Nothing is removed until the whole list is in.
        if (JSON.stringify(mergeBets(before, got, false)) !== JSON.stringify(before)) update((s) => ({ ...s, challenges: mergeBets(s.challenges, got, false) }));
      };
      const finish = (p: { full: boolean; mark: number; seen: Set<string> }) => {
        if (p.full) update((s) => { const cs = dropMissing(s.challenges, p.seen); return cs === s.challenges ? s : { ...s, challenges: cs }; });
        since = p.mark;
      };
      const rest = async (): Promise<void> => {
        while (paging) {
          const p: Page = await call<Page>("sync", { since: paging.from, after: paging.after });
          if (social.me?.id !== mine || !paging) return;
          take(p.bets);
          for (const b of p.bets) paging.seen.add(b.id);
          if (p.next) paging.after = p.next; else { finish(paging); paging = null; }
        }
      };
      if (paging && paging.me !== mine) paging = null;
      const full = since === 0;
      const r = await call<SyncReply>("sync", { since, paged: true, have: Object.fromEntries(social.shared.map((t) => [t.key, t.stamp])) });
      if (social.me?.id !== mine) return;
      take(r.bets);
      // The place to start next time only moves once every page is in, and overlaps a little so nothing saved in the same instant is missed.
      // Unfinished from last time? Carry on from there: whatever changed since is still ahead of it in the list.
      if (!paging) {
        const p = { me: mine, full, from: since, mark: r.now - 5000, seen: new Set(r.bets.map((b) => b.id)) };
        if (r.next) paging = { ...p, after: r.next }; else finish(p);
      }
      const buddies = r.buddies.sort((a, b) => a.name.localeCompare(b.name));
      try { localStorage.setItem(SEEN, JSON.stringify(buddies)); } catch { /* shown fresh next time instead */ }
      set({ invite: r.me.invite, buddies, asks: r.asks, ready: true, problem: "", recipient: buddies.some((b) => b.id === social.recipient) ? social.recipient : null, ...arrivals(r) });
      void publishTeams();
      await rest();
    } finally { running = null; }
  })();
  return running;
}
const quiet = (): void => { sync().catch((e: Error) => { if (!social.offline) set({ problem: e.message }); }); };
/** Anything that changes the server is followed by a fresh look at it. */
async function change<T>(name: string, body: object = {}): Promise<T> {
  try { return await call<T>(name, body); } finally { if (social.me) { await running?.catch(() => {}); await sync().catch(() => {}); } }
}

const setJoining = (code: string | null): void => { tab.set(JOIN, code); set({ joining: code }); };
export const pickRecipient = (id: string | null): void => set({ recipient: id, pairing: null });
export const pickPairing = (p: Pairing | null): void => set({ pairing: p, recipient: null });
export const comeBackTo = (id: string | null): void => set({ returnTo: id });

export async function signUp(name: string, invite: string | null): Promise<string> {
  const r = await call<Account & { recovery: string }>("signup", { name: name.trim(), ...(invite ? { invite } : {}) });
  signIn(r);
  setJoining(null);
  quiet();
  return r.recovery;
}
export async function recover(name: string, recovery: string): Promise<void> { signIn(await call<Account>("recover", { name: name.trim(), recovery })); await sync(); }
export const peek = (code: string) => call<{ name: string }>("peek", { code });
export const joinBuddy = async (code: string): Promise<string> => { const r = await change<{ name: string }>("link", { code }); setJoining(null); return r.name; };
export const askBuddy = (name: string) => change<{ name: string; state: string }>("ask", { name: name.trim() });
export const answerBuddy = (id: string, yes: boolean) => change("answer", { id, yes });
export const unlinkBuddy = (id: string) => change("unlink", { id });
export const newInvite = () => change("invite");
export const newRecovery = async (): Promise<string> => (await call<{ recovery: string }>("recovery")).recovery;
export async function signOut(): Promise<void> { await call("signout").catch(() => {}); forget(); }
export async function deleteAccount(): Promise<void> { await call("remove"); forget(); }

/**
 * Send a local challenge once. The shared copy replaces the local one only after
 * the server confirms it. If an earlier try lost its answer, look before resending.
 */
export async function sendTo(c: Challenge, buddy: Person, side: "A" | "B"): Promise<string> {
  await sync();
  if (!social.buddies.some((b) => b.id === buddy.id)) throw new Error(`You're not linked with ${buddy.name} anymore. Your draft is still here.`);
  return deliver(c, buddy.id, buddy.name, side);
}
/** League matchups go to whoever you drew that week, buddy or not. */
export const sendPairing = (c: Challenge, to: Person, side: "A" | "B", pairing: string): Promise<string> => sync().then(() => deliver(c, to.id, to.name, side, pairing));

async function deliver(c: Challenge, to: string, name: string, side: "A" | "B", pairing?: string): Promise<string> {
  let id = unsure.has(c.createdAt) ? sent.get(c.createdAt) : undefined;
  if (!id) {
    unsure.add(c.createdAt);
    // Tie it to real players and games if that's certain. If not, it's settled by hand.
    const auto = social.features.includes("scoring") && !c.demo ? await loadNfl(c.season).then((f) => autoFor(f, c)).catch(() => null) : null;
    try {
      const r = await change<{ id: string; auto?: boolean; why?: string }>("send", { to, side, mid: c.createdAt, terms: toTerms(c, social.me!.name, name, side), ...(auto ? { auto } : {}), ...(pairing ? { pairing } : {}) });
      id = `net-${r.id}`;
    } catch (e) {
      id = sent.get(c.createdAt);
      if (!id) throw new Error(`${(e as Error).message} It wasn't sent, and your draft is saved.`);
    }
  }
  unsure.delete(c.createdAt);
  update((s) => ({ ...s, challenges: s.challenges.filter((x) => x.id !== c.id), builder: { ...s.builder, editing: s.builder.editing === c.id ? null : s.builder.editing } }));
  return id;
}
export const act = (c: Challenge, action: "accept" | "decline" | "cancel" | "propose" | "withdraw" | "reject" | "confirm", data?: object) => change("act", { id: c.remote!.id, rev: c.remote!.rev, action, data });

export const sendCounter = (c: Challenge, line: string, points: number, snapshot: object | null, mid: string) => change("counter", { id: c.remote!.id, rev: c.remote!.rev, line, points, snapshot, mid });
export const reconnect = (): void => quiet();
export const inviteLink = (code: string): string => `${location.origin}${location.pathname}#join-${code}`;
/** Opened from an invite link? Remember the code and tidy the address. */
export function takeInvite(): boolean {
  const m = /^#join-([a-z0-9]{6,20})$/i.exec(location.hash);
  if (!m) return false;
  setJoining(m[1].toLowerCase());
  history.replaceState(null, "", "#buddies");
  return true;
}
export const dropInvite = (): void => setJoining(null);

/** Look for news on opening, on returning, and once a minute while visible. */
export function useSync(): void {
  const { me } = useSocial();
  useEffect(() => {
    if (!me || !canLink) return undefined;
    quiet();
    let last = Date.now();
    const look = () => { if (!document.hidden && Date.now() - last > 5000) { last = Date.now(); quiet(); } };
    const t = setInterval(() => { if (!document.hidden) { last = Date.now(); quiet(); } }, 60_000);
    document.addEventListener("visibilitychange", look);
    const online = () => { last = Date.now(); quiet(); };
    let soon: ReturnType<typeof setTimeout> | undefined;
    let held = getState().rosters;
    const edits = onChange(() => { if (getState().rosters === held) return; held = getState().rosters; if (!social.shares.length) return; set({ publishing: "waiting" }); clearTimeout(soon); soon = setTimeout(() => void publishTeams(), 1500); });
    window.addEventListener("focus", look);
    window.addEventListener("online", online);
    return () => { edits(); clearTimeout(soon); clearInterval(t); document.removeEventListener("visibilitychange", look); window.removeEventListener("focus", look); window.removeEventListener("online", online); };
  }, [me?.id]);
}

/* ---------- sharing teams ---------- */

/** What this device last published, so an edit made on another one isn't silently replaced. */
const PUB = "buddy-bets.published";
type Pub = Record<string, { rev: number; body: string }>;
const readPub = (): Pub => { try { return JSON.parse(localStorage.getItem(PUB) ?? "{}") as Pub; } catch { return {}; } };
const notePub = (id: string, v: Pub[string] | null): void => { const p = readPub(); if (v) p[id] = v; else delete p[id]; try { localStorage.setItem(PUB, JSON.stringify(p)); } catch { /* checked again next time */ } };

/** Exactly the fields a buddy may see. Nothing else about a roster is ever sent. */
export function teamBody(s: AppState, r: Roster, scope: Scope): TeamBody {
  const slots = r.slots.filter((x) => s.players[x.playerId] && (scope === "bench" || !isBench(x.slot)));
  return { name: r.name.trim() || "Team", season: r.season, week: r.week, scoring: r.scoring === "custom" ? "ppr" : r.scoring, players: slots.map((x) => { const p = s.players[x.playerId]; return { id: p.id, nfl: null, name: p.name, position: p.position, team: p.team, slot: x.slot }; }) };
}
const withIds = async (b: TeamBody): Promise<TeamBody> => { const f = await loadNfl(b.season).catch(() => null); return f ? { ...b, players: b.players.map((p) => ({ ...p, nfl: exactPlayer(f, p)?.id ?? null })) } : b; };
interface Stored { rev?: number; changed?: boolean; conflict?: boolean }

export async function shareTeam(r: Roster, buddy: string, scope: Scope): Promise<void> {
  const widest = scope === "bench" || social.shares.some((x) => x.roster === r.id && x.buddy !== buddy && x.scope === "bench") ? "bench" : "starters";
  const body = teamBody(getState(), r, widest);
  const out = await change<Stored>("share_set", { to: buddy, roster: r.id, scope, team: await withIds(body) });
  if (out.rev && !out.conflict) notePub(r.id, { rev: out.rev, body: JSON.stringify(body) });
}
export const stopSharing = async (roster: string, buddy?: string): Promise<void> => { await change("share_stop", { roster, ...(buddy ? { to: buddy } : {}) }); if (!social.shares.some((x) => x.roster === roster)) notePub(roster, null); };
export const askForTeam = (id: string) => change("team_ask", { id });
export const ignoreAsk = (id: string) => change("team_ignore", { id });
export const sawChange = (key: string): void => set({ changed: social.changed.filter((k) => k !== key) });

let busy = false;
/** Send edits to teams you share. Quiet when nothing a buddy can see has changed. */
export async function publishTeams(): Promise<void> {
  if (busy || !social.me || !social.features.includes("sharing")) return;
  busy = true;
  try {
    const s = getState();
    for (const id of new Set(social.shares.map((x) => x.roster))) {
      const mine = social.shares.filter((x) => x.roster === id);
      const r = s.rosters.find((x) => x.id === id);
      const pub = readPub()[id];
      if (!r) {
        // Removed here: stop sharing it. Never seen here: it belongs to your other device.
        if (pub) await stopSharing(id).catch(() => {});
        continue;
      }
      const body = teamBody(s, r, mine.some((x) => x.scope === "bench") ? "bench" : "starters");
      const text = JSON.stringify(body);
      const theirs = mine[0].teamRev ?? 0;
      if (pub && pub.rev === theirs && pub.body === text) continue;
      if (!body.players.length) continue;
      if (!pub || pub.rev !== theirs) {
        const server = await call<{ rev: number; team: TeamBody }>("team_mine", { roster: id }).catch(() => null);
        if (!server) continue;
        const plain = JSON.stringify({ ...server.team, players: server.team.players.map((p) => ({ ...p, nfl: null })) });
        if (plain === text) { notePub(id, { rev: server.rev, body: text }); continue; }
        if (!pub || pub.body !== plain) { if (!social.clash.includes(id)) set({ clash: [...social.clash, id] }); continue; }
        notePub(id, { rev: server.rev, body: plain });
      }
      set({ publishing: "sending" });
      const out = await call<Stored>("team_publish", { roster: id, base: readPub()[id].rev, team: await withIds(body) }).catch(() => null);
      if (out?.rev && !out.conflict) { notePub(id, { rev: out.rev, body: text }); set({ shares: social.shares.map((x) => (x.roster === id ? { ...x, teamRev: out.rev!, updated: Date.now() } : x)) }); }
    }
  } finally { busy = false; set({ publishing: social.offline ? "waiting" : "idle" }); }
}
/** Two devices, two lineups: you pick, nothing is guessed. */
export async function settleClash(id: string, keep: "here" | "there"): Promise<void> {
  const r = getState().rosters.find((x) => x.id === id);
  const server = await call<{ rev: number; team: TeamBody }>("team_mine", { roster: id });
  if (keep === "there" && r) {
    const seen = new Set(server.team.players.map((p) => p.id));
    // The shared copy may leave the bench out, so your bench here is kept.
    const rest = r.slots.filter((x) => !seen.has(x.playerId) && isBench(x.slot));
    update((s) => ({ ...s, players: { ...Object.fromEntries(server.team.players.map((p) => [p.id, { id: p.id, name: p.name, position: p.position, team: p.team, demo: false }])), ...s.players }, rosters: s.rosters.map((x) => (x.id === id ? { ...x, name: server.team.name, slots: [...server.team.players.map((p) => ({ playerId: p.id, slot: p.slot })), ...rest] } : x)) }));
  }
  const plain = JSON.stringify({ ...server.team, players: server.team.players.map((p) => ({ ...p, nfl: null })) });
  notePub(id, { rev: server.rev, body: plain });
  set({ clash: social.clash.filter((x) => x !== id) });
  await sync();
  say(keep === "here" ? "Kept this device's lineup" : "Took the other lineup");
}

/* ---------- inbox, alerts and leagues ---------- */

export const seeInbox = async (id?: string, push = false): Promise<void> => {
  set({ inbox: social.inbox.map((i) => (!id || i.id === id ? { ...i, seen: true } : i)), unread: id ? Math.max(0, social.unread - (social.inbox.some((i) => i.id === id && !i.seen) ? 1 : 0)) : 0 });
  await call("inbox_seen", id ? { id, push } : {}).catch(() => {});
};
export const savePrefs = (p: Prefs) => change("prefs_set", p);
/** Counts that a step was reached, once per device, with nothing about you or your players. */
export function passed(step: "team-added" | "suggestion-seen" | "result-seen"): void {
  if (!social.me || !social.features.includes("funnel")) return;
  const k = `buddy-bets.step.${step}`;
  try { if (localStorage.getItem(k)) return; localStorage.setItem(k, "1"); } catch { return; }
  void call("passed", { step }).catch(() => {});
}
export const ask = call;
export const askThenSync = change;
export const dropLeague = (): void => { tab.set(LEAGUE, null); set({ joiningLeague: null }); };
export const leagueLink = (code: string): string => `${location.origin}${location.pathname}#league-${code}`;
export function takeLeague(): boolean {
  const m = /^#league-([a-z0-9]{6,20})$/i.exec(location.hash);
  if (!m) return false;
  tab.set(LEAGUE, m[1].toLowerCase());
  set({ joiningLeague: m[1].toLowerCase() });
  history.replaceState(null, "", "#leagues");
  return true;
}
