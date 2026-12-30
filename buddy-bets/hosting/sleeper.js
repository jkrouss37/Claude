// Read-only lookups at Sleeper. Only these shapes of address can be asked for, so this can't be pointed elsewhere.
// Sleeper's API is free for non-commercial use: https://docs.sleeper.com
import { no } from "./lib.js";
const BASE = "https://api.sleeper.app/v1/";
const id = /^\d{1,24}$/;
const PATHS = {
  user: (b) => (/^[A-Za-z0-9_]{1,40}$/.test(b.name ?? "") ? `user/${b.name}` : no(400, "That doesn't look like a Sleeper username.")),
  leagues: (b) => (id.test(b.user) && /^20\d\d$/.test(String(b.season)) ? `user/${b.user}/leagues/nfl/${b.season}` : no(400, "That lookup wasn't readable.")),
  league: (b) => (id.test(b.league) ? `league/${b.league}` : no(400, "That lookup wasn't readable.")),
  users: (b) => (id.test(b.league) ? `league/${b.league}/users` : no(400, "That lookup wasn't readable.")),
  rosters: (b) => (id.test(b.league) ? `league/${b.league}/rosters` : no(400, "That lookup wasn't readable.")),
};
const held = new Map();
const HOLD = 60000;
let rest = 0;
/** People in the same league share one lookup a minute, and a "slow down" answer is respected. */
export async function sleeper(body, env, now = Date.now()) {
  if (!Object.hasOwn(PATHS, body.what)) no(400, "That lookup wasn't readable.");
  const path = PATHS[body.what](body);
  const old = held.get(path);
  if (old && now - old.at < (env.sleeperHold ?? HOLD)) return { data: await old.p, at: old.at };
  if (now < rest) no(429, "Sleeper is busy. Your last lineup is still here. Try again in a few minutes.");
  const p = (async () => {
    let r;
    try { r = await env.fetch(BASE + path, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) }); } catch { no(502, "Couldn't reach Sleeper. Try again in a minute."); }
    if (r.status === 429) { rest = now + 300000; no(429, "Sleeper is busy. Your last lineup is still here. Try again in a few minutes."); }
    if (r.status === 404) return null;
    if (!r.ok) no(502, "Sleeper isn't answering right now. Try again in a minute.");
    const t = await r.text();
    if (t.length > 2e6) no(502, "Sleeper sent more than this can read.");
    try { return JSON.parse(t); } catch { return no(502, "Sleeper sent something unreadable. Try again in a minute."); }
  })();
  held.set(path, { p, at: now });
  if (held.size > 200) held.delete(held.keys().next().value);
  try { return { data: await p, at: now }; } catch (e) { held.delete(path); throw e; }
}
export const resetSleeper = () => { held.clear(); rest = 0; };
