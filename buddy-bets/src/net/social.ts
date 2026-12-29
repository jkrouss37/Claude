import { useEffect, useSyncExternalStore } from "react";
import { type Bet, fromBet, mergeBets, toTerms } from "../domain/remote.ts";
import type { Challenge } from "../domain/types.ts";
import { getState, update } from "../state/store.ts";

/** Usernames, buddies and shared challenges. Talks only to this site's own /api. */
const KEY = "buddy-bets.account";
interface Account { id: string; name: string; token: string }
export interface Person { id: string; name: string }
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
}
const readAccount = (): Account | null => {
  try { const a = JSON.parse(localStorage.getItem(KEY) ?? "null") as Account | null; return a && typeof a.token === "string" && typeof a.id === "string" && typeof a.name === "string" ? a : null; } catch { return null; }
};
/* Names only, so your buddies still show when you're offline. Never codes or tokens. */
const SEEN = "buddy-bets.buddies";
const JOIN = "buddy-bets.join";
const seen = (): Person[] => { try { const a = JSON.parse(localStorage.getItem(SEEN) ?? "[]") as Person[]; return Array.isArray(a) ? a.filter((p) => typeof p?.id === "string" && typeof p.name === "string").map((p) => ({ id: p.id, name: p.name.slice(0, 20) })) : []; } catch { return []; } };
const tab = { get: (k: string): string | null => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null): void => { try { if (v) sessionStorage.setItem(k, v); else sessionStorage.removeItem(k); } catch { /* lasts until the page closes */ } } };
let social: Social = { me: readAccount(), invite: "", buddies: readAccount() ? seen() : [], asks: [], ready: false, problem: "", joining: tab.get(JOIN), offline: false, recipient: null, returnTo: null };
let since = 0;
/** Challenges the server confirmed it has, by when they were first made. */
const sent = new Map<string, string>();
/** Sends that may or may not have arrived. */
const unsure = new Set<string>();
const subs = new Set<() => void>();
const set = (p: Partial<Social>): void => { social = { ...social, ...p }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useSocial = (): Social => useSyncExternalStore(subscribe, () => social);

export const canLink = location.protocol.startsWith("http");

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
  since = 0;
  set({ me, problem: "", ready: false });
  update((s) => (s.settings.name === "You" ? { ...s, settings: { ...s.settings, name: a.name } } : s));
}
/** Drop the account and its shared challenges from this device. The server keeps them. */
export function forget(): void {
  try { localStorage.removeItem(KEY); localStorage.removeItem(SEEN); } catch { /* nothing stored */ }
  since = 0;
  sent.clear();
  set({ me: null, invite: "", buddies: [], asks: [], ready: false, recipient: null });
  if (getState().challenges.some((c) => c.remote)) update((s) => ({ ...s, challenges: s.challenges.filter((c) => !c.remote) }));
}

interface SyncReply { me: { id: string; name: string; invite: string }; now: number; buddies: Person[]; asks: Social["asks"]; bets: Bet[] }
let running: Promise<void> | null = null;
export function sync(): Promise<void> {
  if (!social.me) return Promise.resolve();
  running ??= (async () => {
    try {
      const full = since === 0;
      const mine = social.me!.id;
      const r = await call<SyncReply>("sync", { since });
      if (social.me?.id !== mine) return;
      const got = r.bets.map((b) => fromBet(b, mine)).filter((c): c is Challenge => !!c);
      for (const b of r.bets) { const made = (b.terms as { createdAt?: unknown } | null)?.createdAt; if (b.sender === mine && typeof made === "string") sent.set(made, `net-${b.id}`); }
      // Overlap a little, so nothing saved in the same instant is missed.
      since = r.now - 5000;
      if (got.length || full) {
        const before = getState().challenges;
        const next = mergeBets(before, got, full);
        if (JSON.stringify(next) !== JSON.stringify(before)) update((s) => ({ ...s, challenges: mergeBets(s.challenges, got, full) }));
      }
      const buddies = r.buddies.sort((a, b) => a.name.localeCompare(b.name));
      try { localStorage.setItem(SEEN, JSON.stringify(buddies)); } catch { /* shown fresh next time instead */ }
      set({ invite: r.me.invite, buddies, asks: r.asks, ready: true, problem: "", recipient: buddies.some((b) => b.id === social.recipient) ? social.recipient : null });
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
export const pickRecipient = (id: string | null): void => set({ recipient: id });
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
  let id = unsure.has(c.createdAt) ? sent.get(c.createdAt) : undefined;
  if (!id) {
    unsure.add(c.createdAt);
    try { id = `net-${(await change<{ id: string }>("send", { to: buddy.id, side, terms: toTerms(c, social.me!.name, buddy.name, side) })).id}`; } catch (e) {
      id = sent.get(c.createdAt);
      if (!id) throw new Error(`${(e as Error).message} It wasn't sent, and your draft is saved.`);
    }
  }
  unsure.delete(c.createdAt);
  update((s) => ({ ...s, challenges: s.challenges.filter((x) => x.id !== c.id), builder: { ...s.builder, editing: s.builder.editing === c.id ? null : s.builder.editing } }));
  return id;
}
export const act = (c: Challenge, action: "accept" | "decline" | "cancel" | "propose" | "withdraw" | "reject" | "confirm", data?: object) => change("act", { id: c.remote!.id, rev: c.remote!.rev, action, data });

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
    window.addEventListener("focus", look);
    window.addEventListener("online", online);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", look); window.removeEventListener("focus", look); window.removeEventListener("online", online); };
  }, [me?.id]);
}
