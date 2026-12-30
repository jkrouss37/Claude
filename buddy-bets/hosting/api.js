// Buddy linking and shared challenges. Runs on Cloudflare (D1) and in the local server (SQLite).
// The server decides who may do what and when. Apps check every challenge's contents themselves.
import { counter, TURN, turnOf } from "./counter.js";
import { event, inboxCalls, inboxNews } from "./events.js";
import { autoRows, byHand, ingest, ledgerRow, offerOf, planAuto, sign, termsOf, work } from "./grade.js";
import { gate, gateOffer, gateRows, gateView, KEPT } from "./kickoff.js";
import { forgetMember, leagueCalls, leagueList, openLeagueCalls, pairingFor } from "./leagues.js";
import { count, DAY, Fail, no, packed, pair, parse, plain, random, sha, tally, text } from "./lib.js";
import { health, pull } from "./pull.js";
import { deliver, publicKey, pushCalls } from "./push.js";
import { cutShares, shareCalls, shareNews } from "./shares.js";
import { sleeper } from "./sleeper.js";

export const LIMITS = { users: 2000, signupsPerDay: 300, signupsPerIp: 8, triesPerIp: 30, buddies: 50, asksPerDay: 30, sendsPerDay: 60, open: 200 };

async function visitor(db, req) {
  let salt = (await db.prepare("SELECT v FROM meta WHERE k = 'salt'").first())?.v;
  if (!salt) {
    await db.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('salt', ?1)").bind(random(32)).run();
    salt = (await db.prepare("SELECT v FROM meta WHERE k = 'salt'").first()).v;
  }
  // Addresses are only kept as a salted hash that changes daily, to slow down abuse.
  return (await sha(`${salt}|${Math.floor(Date.now() / DAY)}|${req.headers.get("cf-connecting-ip") ?? "local"}`)).slice(0, 24);
}
async function session(db, user) {
  const token = random(40);
  await db.prepare("INSERT INTO sessions (hash, user, created) VALUES (?1, ?2, ?3)").bind(await sha(token), user, Date.now()).run();
  await db.prepare("DELETE FROM sessions WHERE user = ?1 AND hash NOT IN (SELECT hash FROM sessions WHERE user = ?1 ORDER BY created DESC LIMIT 10)").bind(user).run();
  return token;
}
async function connect(db, me, other, state) {
  if (me === other) no(400, "That's you.");
  const [a, b] = pair(me, other);
  const old = await db.prepare("SELECT state, asker FROM links WHERE a = ?1 AND b = ?2").bind(a, b).first();
  if (old?.state === "linked") return "linked";
  // Asking someone who already asked you is a yes.
  const next = state === "linked" || (old && old.asker === other) ? "linked" : "asked";
  if (!old) for (const id of [me, other]) if ((await db.prepare("SELECT COUNT(*) AS n FROM links WHERE a = ?1 OR b = ?1").bind(id).first()).n >= LIMITS.buddies) no(409, `Each person can have up to ${LIMITS.buddies} buddies.`);
  await db.prepare("INSERT INTO links (a, b, state, asker, created) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (a, b) DO UPDATE SET state = ?3").bind(a, b, next, me, Date.now()).run();
  return next;
}
const byInvite = async (db, code) => (await db.prepare("SELECT id, name FROM users WHERE invite = ?1").bind(plain(code)).first()) ?? no(404, "That invite link has been replaced or mistyped. Ask for a new one.");

/** Every new part has its own switch. With none on, this answers exactly as it did before them. */
export const FEATURES = ["sharing", "scoring", "push", "sleeper", "leagues", "counter", "funnel"];
const OFF = { flags: new Set(), fetch: (...a) => fetch(...a) };
const NEEDS = { share_set: "sharing", share_stop: "sharing", team_publish: "sharing", team_mine: "sharing", team_ask: "sharing", team_ignore: "sharing", push_on: "push", push_off: "push", counter: "counter", passed: "funnel" };
const needs = (name) => NEEDS[name] ?? (name.startsWith("league_") ? "leagues" : name === "sleeper" ? "sleeper" : null);
/** One screenful of history. The whole of it arrives over as many of these as it takes. */
export const PAGE = 200;
/** Apps from before paging ask once and expect everything, so they get far more than anyone has. */
const LEGACY = 2000;
const ROWS = `SELECT b.*, s.name AS senderName, r.name AS receiverName, x.state AS autoState, x.track, x.lock, x.final_at AS finalAt, ${KEPT} AS kept, (SELECT g.name FROM pairings p JOIN leagues g ON g.id = p.league WHERE p.bet = b.id) AS league, ${TURN} AS turn, (SELECT c.was FROM versions c WHERE c.bet = b.id ORDER BY c.n DESC LIMIT 1) AS was, (SELECT COUNT(*) FROM versions c WHERE c.bet = b.id) AS versions`;
/**
 * Oldest change first, ties broken by id. A challenge that changes while someone is paging moves
 * ahead of them and is met again later, so none can be skipped.
 */
async function history(db, me, from, after, limit, now, old = false) {
  const r = (await db.prepare(`${ROWS} FROM (SELECT id FROM bets WHERE (sender = ?1 OR receiver = ?1) AND updated >= ?2 AND (updated, id) > (?3, ?4) ORDER BY updated, id LIMIT ?5) k JOIN bets b ON b.id = k.id JOIN users s ON s.id = b.sender JOIN users r ON r.id = b.receiver LEFT JOIN autos x ON x.bet = b.id ORDER BY b.updated, b.id`).bind(me.id, from, after?.at ?? -1, after?.id ?? "", limit + 1).all()).results;
  const rows = r.slice(0, limit);
  const end = rows.at(-1);
  const gate = await gateRows(db, rows, now);
  return { bets: rows.map((b) => shown(b, gate.get(b.id), now, old)), next: r.length > limit ? { at: end.updated, id: end.id } : null };
}
const cursor = (v) => (v === undefined || v === null ? null : Number.isFinite(v.at) && typeof v.id === "string" && v.id.length <= 60 ? { at: v.at, id: v.id } : no(400, "That place in the list wasn't readable."));
const shown = (b, g, now, old) => ({ id: b.id, sender: b.sender, receiver: b.receiver, senderName: b.senderName, receiverName: b.receiverName, side: b.side, state: b.state, rev: b.rev, created: b.created, updated: b.updated, terms: JSON.parse(b.terms), proposal: b.proposal && JSON.parse(b.proposal), result: b.result && JSON.parse(b.result), log: JSON.parse(b.log), ...gateView(g, b.track ? tracked(b) : null, now, old), ...(b.league ? { league: b.league } : {}), ...(b.versions ? { turn: b.turn, counter: { ...parse(b.was), n: b.versions } } : {}) });
const tracked = (b) => { const t = parse(b.track); return t && { ...t, state: b.autoState, lock: b.lock, finalAt: b.finalAt }; };

async function everything(db, me, body, env) {
  const since = body.since;
  const from = Number.isFinite(since) ? since : 0;
  const now = Date.now();
  const after = cursor(body.after);
  // Later pages are challenges only. Everything else came with the first.
  if (after) return { now, ...(await history(db, me, from, after, PAGE, now)) };
  const page = await history(db, me, from, null, body.paged === true ? PAGE : LEGACY, now, body.paged !== true);
  const people = await db.prepare("SELECT u.id, u.name, l.state, l.asker FROM links l JOIN users u ON u.id = CASE WHEN l.a = ?1 THEN l.b ELSE l.a END WHERE l.a = ?1 OR l.b = ?1").bind(me.id).all();
  return {
    me: { id: me.id, name: me.name, invite: me.invite }, now,
    buddies: people.results.filter((p) => p.state === "linked").map((p) => ({ id: p.id, name: p.name })),
    asks: people.results.filter((p) => p.state === "asked").map((p) => ({ id: p.id, name: p.name, mine: p.asker === me.id })),
    bets: page.bets, ...(page.next ? { next: page.next } : {}),
    ...(env.flags.size ? { features: [...env.flags], ...(env.vapid ? { pushKey: publicKey(env.vapid) } : {}), ...(await inboxNews(db, me.id)) } : {}),
    ...(env.flags.has("sharing") ? await shareNews(db, me.id, body.have) : {}),
    ...(env.flags.has("leagues") ? { leagues: await leagueList(db, me.id) } : {}),
  };
}

/** What each person may do in each state. Returns the changed columns. */
export function step(bet, me, action, data, auto = false) {
  const receiver = (bet.turn ?? bet.receiver) === me;
  const p = bet.proposal;
  if (bet.state === "sent") {
    if (action === "accept" && receiver) return { state: "accepted" };
    if (action === "decline" && receiver) return { state: "declined" };
    if (action === "cancel" && !receiver) return { state: "cancelled" };
  }
  if (bet.state === "accepted" || bet.state === "settled") {
    if (action === "propose" && (data?.kind === "result" || (data?.kind === "void" && (bet.state === "accepted" || auto)))) return { proposal: { ...data, by: me, at: Date.now() } };
    if (p && action === "withdraw" && p.by === me) return { proposal: null };
    if (p && action === "reject" && p.by !== me) return { proposal: null };
    if (p && action === "confirm" && p.by !== me) return { state: p.kind === "void" ? "void" : "settled", result: p, proposal: null };
  }
  return no(409, "That can't be done to this challenge right now.");
}

const open = {
  async signup(db, body, req) {
    const name = text(body.name, 20, "A username").trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) no(400, "Use 3 to 20 letters, numbers or underscores.");
    if (/^(admin|administrator|support|buddybets|buddy_bets|moderator|you|friend|demo_friend)$/i.test(name)) no(409, "That username is taken.");
    const from = body.invite ? await byInvite(db, body.invite) : null;
    if (await db.prepare("SELECT 1 AS x FROM users WHERE key = ?1").bind(name.toLowerCase()).first()) no(409, "That username is taken.");
    await count(db, `signup|${await visitor(db, req)}`, LIMITS.signupsPerIp, "Too many usernames were made from here today. Try tomorrow.");
    await count(db, "signups", LIMITS.signupsPerDay, "Sign-ups are full for today. Try tomorrow.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM users").first()).n >= LIMITS.users) no(503, "Buddy Bets is full right now.");
    await db.prepare("DELETE FROM limits WHERE day < ?1").bind(Math.floor(Date.now() / DAY) - 1).run();
    const id = random(16);
    const recovery = random(20);
    const made = await db.prepare("INSERT OR IGNORE INTO users (id, name, key, recovery, invite, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(id, name, name.toLowerCase(), await sha(recovery), random(12), Date.now()).run();
    if (!made.meta.changes) no(409, "That username is taken.");
    if (from) await connect(db, id, from.id, "linked");
    return { id, name, token: await session(db, id), recovery: recovery.match(/.{5}/g).join("-") };
  },
  async recover(db, body, req) {
    await count(db, `try|${await visitor(db, req)}`, LIMITS.triesPerIp, "Too many tries today. Try again tomorrow.");
    const u = await db.prepare("SELECT id, name, recovery FROM users WHERE key = ?1").bind(text(body.name, 20, "A username").trim().toLowerCase()).first();
    const given = await sha(plain(body.recovery));
    if (!u || u.recovery !== given) no(403, "That username and recovery code don't match.");
    return { id: u.id, name: u.name, token: await session(db, u.id) };
  },
  async peek(db, body) { return { name: (await byInvite(db, body.code)).name }; },
  health: (db, _body, _req, env) => health(db, env),
  ...openLeagueCalls,
};

/** Steps people get through, counted without who. A device sends each one once. */
const STEPS = ["team-added", "suggestion-seen", "result-seen"];
const signedIn = {
  sync: (db, me, body, env) => everything(db, me, body, env),
  async passed(db, me, body) {
    if (!STEPS.includes(body.step)) no(400, "That step isn't counted.");
    await count(db, `passed|${me.id}`, 10, "That's enough for today.");
    await tally(db, `step-${body.step}`).run();
    return {};
  },
  counter: (db, me, body) => counter(db, me, body),
  ...shareCalls, ...inboxCalls, ...pushCalls, ...leagueCalls,
  async sleeper(db, me, body, env) { await count(db, `sleeper|${me.id}`, 400, "That's enough Sleeper lookups for today."); return sleeper(body, env); },
  async link(db, me, body) { const o = await byInvite(db, body.code); await connect(db, me.id, o.id, "linked"); return { name: o.name }; },
  async ask(db, me, body) {
    await count(db, `ask|${me.id}`, LIMITS.asksPerDay, "That's enough requests for today.");
    const o = (await db.prepare("SELECT id, name FROM users WHERE key = ?1").bind(text(body.name, 20, "A username").trim().toLowerCase()).first()) ?? no(404, "Nobody has that username.");
    return { name: o.name, state: await connect(db, me.id, o.id, "asked") };
  },
  async answer(db, me, body) {
    const [a, b] = pair(me.id, text(body.id, 40, "The buddy"));
    const sql = body.yes === true ? "UPDATE links SET state = 'linked' WHERE a = ?1 AND b = ?2 AND state = 'asked' AND asker <> ?3" : "DELETE FROM links WHERE a = ?1 AND b = ?2 AND state = 'asked' AND ?3 <> ''";
    const r = await db.prepare(sql).bind(a, b, me.id).run();
    return r.meta.changes ? {} : no(409, "That request is gone.");
  },
  async unlink(db, me, body) {
    const other = text(body.id, 40, "The buddy");
    const [a, b] = pair(me.id, other);
    await db.batch([
      db.prepare("DELETE FROM links WHERE a = ?1 AND b = ?2").bind(a, b),
      db.prepare("UPDATE bets SET state = 'cancelled', rev = rev + 1, updated = ?3 WHERE state = 'sent' AND ((sender = ?1 AND receiver = ?2) OR (sender = ?2 AND receiver = ?1)) AND id NOT IN (SELECT bet FROM pairings WHERE bet IS NOT NULL)").bind(a, b, Date.now()),
      ...cutShares(db, a, b),
    ]);
    return {};
  },
  async send(db, me, body, env) {
    const to = text(body.to, 40, "The buddy");
    const mid = body.mid === undefined ? null : text(body.mid, 60, "The send id");
    const earlier = mid && (await db.prepare("SELECT bet FROM mids WHERE user = ?1 AND mid = ?2").bind(me.id, mid).first());
    if (earlier) return { id: earlier.bet, repeat: true };
    const t = Date.now();
    const match = body.pairing && env.flags.has("leagues") ? await pairingFor(db, me, body, t) : null;
    const [a, b] = pair(me.id, to);
    if (!match && (await db.prepare("SELECT state FROM links WHERE a = ?1 AND b = ?2").bind(a, b).first())?.state !== "linked") no(403, "You need to be buddies first.");
    if (body.side !== "A" && body.side !== "B") no(400, "Choose your side.");
    const terms = packed(body.terms, 24000, "The challenge");
    const c = termsOf({ id: "new", terms, created: t, updated: t }) ?? no(400, "That challenge isn't complete, so it can't be sent.");
    if (c.demo && match) no(400, "Sample players can't be used in a league.");
    const mapped = body.auto?.v === 1 && typeof body.auto.players === "object" ? body.auto.players : null;
    const g = await gate(db, c, mapped, t);
    if (g.why) no(409, g.why);
    await count(db, `send|${me.id}`, LIMITS.sendsPerDay, "That's enough challenges for today.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM bets WHERE sender = ?1 AND state IN ('sent', 'accepted')").bind(me.id).first()).n >= LIMITS.open) no(409, "Settle some challenges before you send more.");
    const plan = await planAuto(db, env, c, body.auto, t);
    const id = random(16);
    const log = JSON.stringify([{ at: t, by: me.name, type: "sent" }]);
    const made = `EXISTS (SELECT 1 FROM bets WHERE id = ?1)`;
    const free = match ? " WHERE EXISTS (SELECT 1 FROM pairings WHERE id = ?8 AND state = 'open' AND (bet IS NULL OR bet IN (SELECT id FROM bets WHERE state IN ('declined', 'cancelled'))))" : "";
    try {
      const r = await db.batch([
        db.prepare(`INSERT INTO bets (id, sender, receiver, side, state, terms, proposal, result, log, rev, created, updated) SELECT ?1, ?2, ?3, ?4, 'sent', ?5, NULL, NULL, ?6, 1, ?7, ?7${free}`).bind(id, me.id, to, body.side, terms, log, t, ...(match ? [match.id] : [])),
        ...(match ? [db.prepare(`UPDATE pairings SET bet = ?1 WHERE id = ?2 AND ${made}`).bind(id, match.id)] : []),
        ...(mid ? [db.prepare(`INSERT INTO mids (user, mid, bet, at) SELECT ?2, ?3, ?1, ?4 WHERE ${made}`).bind(id, me.id, mid, t)] : []),
        ...(plan.auto ? autoRows(db, id, plan, t, made) : []),
        // Kept for offers settled by hand too, and checked again on every counter and accept.
        ...(g.ids.length ? [db.prepare(`INSERT OR IGNORE INTO auto_games (game, bet) SELECT value, ?1 FROM json_each(?2) WHERE ${made}`).bind(id, JSON.stringify(g.ids))] : []),
        ...(env.flags.size ? [event(db, id, 1, log, to, "sent", `${me.name} sent you a challenge.`)] : []),
      ]);
      if (!r[0].meta.changes) no(409, "There's already a challenge for this league matchup.");
    } catch (e) {
      // The same send arriving twice at once: the second one finds the first.
      const twin = mid && !(e instanceof Fail) && (await db.prepare("SELECT bet FROM mids WHERE user = ?1 AND mid = ?2").bind(me.id, mid).first());
      if (twin) return { id: twin.bet, repeat: true };
      throw e;
    }
    if (env.flags.has("funnel") && (await db.prepare("SELECT COUNT(*) AS n FROM bets WHERE sender = ?1").bind(me.id).first()).n === 1) {
      const m = (t - me.created) / 60000;
      await tally(db, `first-challenge-${m < 2 ? "2m" : m < 10 ? "10m" : m < 60 ? "1h" : m < 1440 ? "1d" : "later"}`).run();
    }
    return { id, auto: !!plan.auto, why: plan.why ?? "" };
  },
  async act(db, me, body, env) {
    const bet = await db.prepare("SELECT * FROM bets WHERE id = ?1").bind(text(body.id, 40, "The challenge")).first();
    if (!bet || (bet.sender !== me.id && bet.receiver !== me.id)) no(404, "That challenge isn't here.");
    if (bet.rev !== body.rev) no(409, "Your buddy just changed this. Take another look.");
    let data = body.data === undefined ? undefined : JSON.parse(packed(body.data, 6000, "The result"));
    const t = Date.now();
    const auto = await db.prepare("SELECT lock FROM autos WHERE bet = ?1").bind(bet.id).first();
    if (body.action === "accept") {
      const c = termsOf(bet) ?? no(409, "This offer can't be read, so it can't be accepted. Ask for a new one.");
      const g = await gateOffer(db, c, bet.id, t);
      if (g.why) no(409, g.why);
      const round = await db.prepare("SELECT r.lock FROM pairings p JOIN rounds r ON r.league = p.league AND r.season = p.season AND r.week = p.week WHERE p.bet = ?1").bind(bet.id).first();
      if (round && t >= round.lock) no(409, "This week's league matchups have locked.");
    }
    // Checked when it's entered and again when it's agreed, always against the terms both people accepted.
    if (body.action === "propose") data = offerOf(termsOf(bet), data) ?? no(400, "Those final stats aren't complete. Enter every number for every player.");
    if (body.action === "confirm") { const p = parse(bet.proposal); if (p && !offerOf(termsOf(bet), p)) no(409, "Those final stats aren't complete, so they can't be confirmed. Turn them down and enter them again."); }
    const turn = bet.state === "sent" ? await turnOf(db, bet.id) : bet.receiver;
    const was = { ...bet, turn, proposal: bet.proposal && JSON.parse(bet.proposal), result: bet.result && JSON.parse(bet.result) };
    const now = { ...was, ...step(was, me.id, body.action, data, !!auto) };
    const note = body.action === "propose" ? `propose-${data.kind}` : body.action === "confirm" ? `confirm-${was.proposal.kind}` : body.action;
    const log = JSON.stringify([...JSON.parse(bet.log), { at: t, by: me.name, type: note }].slice(-60));
    const rev = bet.rev + 1;
    const other = bet.sender === me.id ? bet.receiver : bet.sender;
    const confirmed = body.action === "confirm" && was.proposal;
    const again = confirmed && was.state === "settled";
    const said = again ? ["corrected", "You both agreed to change a result."] : ["completed", confirmed?.kind === "void" ? "A challenge was voided. You both agreed." : "Your result is ready. You both confirmed it."];
    const r = await db.batch([
      db.prepare("UPDATE bets SET state = ?1, proposal = ?2, result = ?3, log = ?4, rev = rev + 1, updated = ?5 WHERE id = ?6 AND rev = ?7").bind(now.state, now.proposal && JSON.stringify(now.proposal), now.result && JSON.stringify(now.result), log, t, bet.id, bet.rev),
      ...(confirmed ? [ledgerRow(db, byHand(bet, t, was.proposal), rev, log)] : []),
      ...(confirmed && auto ? [db.prepare("UPDATE autos SET due = 1, seq = seq + 1 WHERE bet = ?1 AND EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?2 AND log = ?3)").bind(bet.id, rev, log)] : []),
      ...(env.flags.size && body.action === "accept" ? [event(db, bet.id, rev, log, other, "accepted", `${me.name} accepted your challenge.`)] : []),
      ...(env.flags.size && confirmed ? [me.id, other].map((u) => event(db, bet.id, rev, log, u, said[0], said[1])) : []),
    ]);
    if (!r[0].meta.changes) no(409, "Your buddy just changed this. Take another look.");
    if (env.flags.has("funnel") && body.action === "accept") await tally(db, "accepted").run();
    return {};
  },
  /** Every recorded result for one challenge, oldest first. */
  async ledger(db, me, body) {
    const id = text(body.id, 40, "The challenge");
    if (!(await db.prepare("SELECT 1 AS x FROM bets WHERE id = ?1 AND (sender = ?2 OR receiver = ?2)").bind(id, me.id).first())) no(404, "That challenge isn't here.");
    return { entries: (await db.prepare("SELECT n, kind, outcome, a, b, source, reason, scoring, at FROM ledger WHERE bet = ?1 ORDER BY n").bind(id).all()).results };
  },
  async invite(db, me) { const invite = random(12); await db.prepare("UPDATE users SET invite = ?1 WHERE id = ?2").bind(invite, me.id).run(); return { invite }; },
  async recovery(db, me) { const code = random(20); await db.prepare("UPDATE users SET recovery = ?1 WHERE id = ?2").bind(await sha(code), me.id).run(); return { recovery: code.match(/.{5}/g).join("-") }; },
  async signout(db, me) { await db.batch([db.prepare("DELETE FROM subs WHERE session = ?1").bind(me.session), db.prepare("DELETE FROM sessions WHERE hash = ?1").bind(me.session)]); return {}; },
  async remove(db, me) {
    const mine = "(SELECT id FROM bets WHERE sender = ?1 OR receiver = ?1)";
    await db.batch([
      ...(await forgetMember(db, me.id)),
      ...["autos", "auto_games", "ledger", "versions"].map((x) => db.prepare(`DELETE FROM ${x} WHERE bet IN ${mine}`).bind(me.id)),
      db.prepare("DELETE FROM deliveries WHERE inbox IN (SELECT id FROM inbox WHERE user = ?1)").bind(me.id), db.prepare(`DELETE FROM inbox WHERE user = ?1 OR bet IN ${mine}`).bind(me.id),
      db.prepare("DELETE FROM shares WHERE owner = ?1 OR buddy = ?1").bind(me.id), db.prepare("DELETE FROM teams WHERE owner = ?1 OR NOT EXISTS (SELECT 1 FROM shares s WHERE s.owner = teams.owner AND s.roster = teams.id)").bind(me.id), db.prepare("DELETE FROM wants WHERE asker = ?1 OR owner = ?1").bind(me.id),
      ...["mids", "subs", "prefs"].map((x) => db.prepare(`DELETE FROM ${x} WHERE user = ?1`).bind(me.id)),
      db.prepare("DELETE FROM bets WHERE sender = ?1 OR receiver = ?1").bind(me.id), db.prepare("DELETE FROM links WHERE a = ?1 OR b = ?1").bind(me.id),
      db.prepare("DELETE FROM sessions WHERE user = ?1").bind(me.id), db.prepare("DELETE FROM users WHERE id = ?1").bind(me.id),
    ]);
    return {};
  },
};

/** Background work: grade what's waiting, then send alerts. Called after changes and on a timer. */
export async function tick(db, env, now = Date.now(), timer = true) {
  // New stats take a turn to themselves, to stay inside the free plan's 50 queries.
  const from = Date.now();
  const read = timer ? await pull(db, env, now).catch(() => 0) : 0;
  // Reading can take a while. Changes carry the time they happen, or a phone that just synced would miss them.
  const later = now + (Date.now() - from);
  const g = await work(db, env, later, read ? 2 : 4);
  if (!read) await deliver(db, env, later);
  return g;
}
/**
 * Chances saved when terms were agreed, next to what happened, for checking the odds later.
 * No people, players or challenge ids: just the numbers.
 */
async function forecasts(db, body) {
  const after = Number.isFinite(body.after) ? body.after : 0;
  const rows = (await db.prepare("SELECT b.rowid AS n, b.terms, x.state AS auto, (SELECT outcome FROM ledger g WHERE g.bet = b.id ORDER BY g.n DESC LIMIT 1) AS outcome FROM bets b LEFT JOIN autos x ON x.bet = b.id WHERE b.rowid > ?1 AND b.state = 'settled' AND (x.state IS NULL OR x.state = 'final') ORDER BY b.rowid LIMIT 200").bind(after).all()).results;
  return { next: rows.length === 200 ? rows[199].n : null, rows: rows.flatMap((r) => { const t = parse(r.terms); const s = t?.snapshot; return s && r.outcome ? [{ season: t.season, week: t.week, stat: t.statId, sizes: [t.sideA.length, t.sideB.length], line: t.line, pA: s.pA, pB: s.pB, pPush: s.pPush, model: s.model, provenance: s.provenance, at: s.takenAt, outcome: r.outcome }] : []; }) };
}
/** The stats job and the operator's counts. Signed with a shared secret, never open to the public. */
async function operator(db, env, name, raw, req) {
  const given = req.headers.get("x-bb-signature") ?? "";
  if (!env.ingestSecret || given.length !== 64 || (await sha(given)) !== (await sha(await sign(env.ingestSecret, `${name}\n${raw}`)))) no(404, "Not found.");
  const body = parse(raw) ?? no(400, "That request wasn't readable.");
  if (!Number.isFinite(body.sent) || Math.abs(Date.now() - body.sent) > 600000) no(403, "That request is too old.");
  if (name === "counts") return { days: (await db.prepare("SELECT k, day, n FROM counters ORDER BY day DESC, k LIMIT 500").all()).results, waiting: (await db.prepare("SELECT state, COUNT(*) AS n FROM autos GROUP BY state").all()).results, fed: parse((await db.prepare("SELECT v FROM meta WHERE k = 'fed'").first())?.v) };
  if (name === "forecasts") return forecasts(db, body);
  if (!env.flags.has("scoring")) no(409, "Automatic results are switched off.");
  const r = name === "ingest" ? await ingest(db, body, Date.now()) : {};
  return { ...r, ...(await tick(db, env)) };
}

export async function api(req, db, name, env = OFF) {
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
  try {
    if (req.method !== "POST" || !(req.headers.get("content-type") ?? "").startsWith("application/json")) no(405, "Not allowed.");
    const raw = await req.text();
    if (["ingest", "grade", "counts", "forecasts"].includes(name)) { if (raw.length > 900000) no(413, "That's too large."); return reply(200, await operator(db, env, name, raw, req)); }
    if (raw.length > 32000) no(413, "That's too large.");
    let body;
    try { body = JSON.parse(raw); } catch { no(400, "That request wasn't readable."); }
    if (typeof body !== "object" || body === null) no(400, "That request wasn't readable.");
    const need = needs(name);
    if (need && !env.flags.has(need)) no(404, "Not found.");
    if (Object.hasOwn(open, name)) return reply(200, await open[name](db, body, req, env));
    if (!Object.hasOwn(signedIn, name)) no(404, "Not found.");
    const token = /^Bearer ([a-z0-9]{40})$/.exec(req.headers.get("authorization") ?? "")?.[1];
    const hash = token ? await sha(token) : "";
    const me = token && (await db.prepare("SELECT u.id, u.name, u.invite, u.created FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ?1").bind(hash).first());
    if (!me) no(401, "You're signed out. Use your recovery code to get back in.");
    return reply(200, await signedIn[name](db, { ...me, session: hash }, body, env));
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { error: e.message });
    const spent = /daily row (read|write) limit/i.test(String(e?.message));
    return reply(503, { error: spent ? "Buddy Bets has hit its free limit for today. Linking works again after midnight UTC." : "Something went wrong. Try again in a minute." });
  }
}
