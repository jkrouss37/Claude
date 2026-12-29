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
}
const readAccount = (): Account | null => {
  try { const a = JSON.parse(localStorage.getItem(KEY) ?? "null") as Account | null; return a && typeof a.token === "string" && typeof a.id === "string" && typeof a.name === "string" ? a : null; } catch { return null; }
};
let social: Social = { me: readAccount(), invite: "", buddies: [], asks: [], ready: false, problem: "", joining: null };
let since = 0;
const subs = new Set<() => void>();
const set = (p: Partial<Social>): void => { social = { ...social, ...p }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useSocial = (): Social => useSyncExternalStore(subscribe, () => social);

export const canLink = location.protocol.startsWith("http");

async function call<T>(name: string, body: object = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`./api/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(social.me ? { authorization: `Bearer ${social.me.token}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  } catch { throw new Error("Couldn't reach Buddy Bets. Check your connection."); }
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
  try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
  since = 0;
  set({ me: null, invite: "", buddies: [], asks: [], ready: false });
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
      // Overlap a little, so nothing saved in the same instant is missed.
      since = r.now - 5000;
      if (got.length || full) {
        const before = getState().challenges;
        const next = mergeBets(before, got, full);
        if (JSON.stringify(next) !== JSON.stringify(before)) update((s) => ({ ...s, challenges: mergeBets(s.challenges, got, full) }));
      }
      set({ invite: r.me.invite, buddies: r.buddies.sort((a, b) => a.name.localeCompare(b.name)), asks: r.asks, ready: true, problem: "" });
    } finally { running = null; }
  })();
  return running;
}
const quiet = (): void => { sync().catch((e: Error) => set({ problem: e.message })); };
/** Anything that changes the server is followed by a fresh look at it. */
async function change<T>(name: string, body: object = {}): Promise<T> {
  try { return await call<T>(name, body); } finally { if (social.me) { await running?.catch(() => {}); await sync().catch(() => {}); } }
}

export async function signUp(name: string, invite: string | null): Promise<string> {
  const r = await call<Account & { recovery: string }>("signup", { name: name.trim(), ...(invite ? { invite } : {}) });
  signIn(r);
  set({ joining: null });
  quiet();
  return r.recovery;
}
export async function recover(name: string, recovery: string): Promise<void> { signIn(await call<Account>("recover", { name: name.trim(), recovery })); await sync(); }
export const peek = (code: string) => call<{ name: string }>("peek", { code });
export const joinBuddy = async (code: string): Promise<string> => { const r = await change<{ name: string }>("link", { code }); set({ joining: null }); return r.name; };
export const askBuddy = (name: string) => change<{ name: string; state: string }>("ask", { name: name.trim() });
export const answerBuddy = (id: string, yes: boolean) => change("answer", { id, yes });
export const unlinkBuddy = (id: string) => change("unlink", { id });
export const newInvite = () => change("invite");
export const newRecovery = async (): Promise<string> => (await call<{ recovery: string }>("recovery")).recovery;
export async function signOut(): Promise<void> { await call("signout").catch(() => {}); forget(); }
export async function deleteAccount(): Promise<void> { await call("remove"); forget(); }

/** Send a local challenge. The shared copy replaces the local one. */
export async function sendTo(c: Challenge, buddy: Person, side: "A" | "B"): Promise<string> {
  const r = await change<{ id: string }>("send", { to: buddy.id, side, terms: toTerms(c, social.me!.name, buddy.name, side) });
  update((s) => ({ ...s, challenges: s.challenges.filter((x) => x.id !== c.id), builder: { ...s.builder, editing: null } }));
  return `net-${r.id}`;
}
export const act = (c: Challenge, action: "accept" | "decline" | "cancel" | "propose" | "withdraw" | "reject" | "confirm", data?: object) => change("act", { id: c.remote!.id, rev: c.remote!.rev, action, data });

export const inviteLink = (code: string): string => `${location.origin}${location.pathname}#join-${code}`;
/** Opened from an invite link? Remember the code and tidy the address. */
export function takeInvite(): boolean {
  const m = /^#join-([a-z0-9]{6,20})$/i.exec(location.hash);
  if (!m) return false;
  set({ joining: m[1].toLowerCase() });
  history.replaceState(null, "", "#buddies");
  return true;
}
export const dropInvite = (): void => set({ joining: null });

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
    window.addEventListener("focus", look);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", look); window.removeEventListener("focus", look); };
  }, [me?.id]);
}
