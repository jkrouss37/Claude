// Buddy linking and shared challenges. Runs on Cloudflare (D1) and in the local server (SQLite).
// The server decides who may do what and when. Apps check every challenge's contents themselves.
class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }
const no = (status, message) => { throw new Fail(status, message); };
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
function random(n) {
  let s = "";
  while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n))) if (b < 248 && s.length < n) s += LETTERS[b % 31];
  return s;
}
const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const text = (v, max, what) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : no(400, `${what} is missing or too long.`));
const plain = (v) => text(v, 60, "The code").toLowerCase().replace(/[^a-z0-9]/g, "");
const packed = (v, max, what) => { if (typeof v !== "object" || v === null || Array.isArray(v)) no(400, `${what} is missing.`); const s = JSON.stringify(v); return s.length <= max ? s : no(413, `${what} is too large.`); };
const pair = (x, y) => (x < y ? [x, y] : [y, x]);
const DAY = 864e5;
export const LIMITS = { users: 2000, signupsPerDay: 300, signupsPerIp: 8, triesPerIp: 30, buddies: 50, asksPerDay: 30, sendsPerDay: 60, open: 200 };

async function count(db, key, max, message) {
  const day = Math.floor(Date.now() / DAY);
  const r = await db.prepare("INSERT INTO limits (k, n, day) VALUES (?1, 1, ?2) ON CONFLICT (k) DO UPDATE SET n = CASE WHEN day = ?2 THEN n + 1 ELSE 1 END, day = ?2 RETURNING n").bind(key, day).first();
  if (r.n > max) no(429, message);
}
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

async function everything(db, me, since) {
  const from = Number.isFinite(since) ? since : 0;
  const people = await db.prepare("SELECT u.id, u.name, l.state, l.asker FROM links l JOIN users u ON u.id = CASE WHEN l.a = ?1 THEN l.b ELSE l.a END WHERE l.a = ?1 OR l.b = ?1").bind(me.id).all();
  const bets = await db.prepare("SELECT b.*, s.name AS senderName, r.name AS receiverName FROM bets b JOIN users s ON s.id = b.sender JOIN users r ON r.id = b.receiver WHERE (b.sender = ?1 OR b.receiver = ?1) AND b.updated >= ?2 ORDER BY b.updated DESC LIMIT 500").bind(me.id, from).all();
  return {
    me: { id: me.id, name: me.name, invite: me.invite }, now: Date.now(),
    buddies: people.results.filter((p) => p.state === "linked").map((p) => ({ id: p.id, name: p.name })),
    asks: people.results.filter((p) => p.state === "asked").map((p) => ({ id: p.id, name: p.name, mine: p.asker === me.id })),
    bets: bets.results.map((b) => ({ id: b.id, sender: b.sender, receiver: b.receiver, senderName: b.senderName, receiverName: b.receiverName, side: b.side, state: b.state, rev: b.rev, created: b.created, updated: b.updated, terms: JSON.parse(b.terms), proposal: b.proposal && JSON.parse(b.proposal), result: b.result && JSON.parse(b.result), log: JSON.parse(b.log) })),
  };
}

/** What each person may do in each state. Returns the changed columns. */
export function step(bet, me, action, data) {
  const receiver = bet.receiver === me;
  const p = bet.proposal;
  if (bet.state === "sent") {
    if (action === "accept" && receiver) return { state: "accepted" };
    if (action === "decline" && receiver) return { state: "declined" };
    if (action === "cancel" && !receiver) return { state: "cancelled" };
  }
  if (bet.state === "accepted" || bet.state === "settled") {
    if (action === "propose" && (data?.kind === "result" || (data?.kind === "void" && bet.state === "accepted"))) return { proposal: { ...data, by: me, at: Date.now() } };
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
};

const signedIn = {
  sync: (db, me, body) => everything(db, me, body.since),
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
      db.prepare("UPDATE bets SET state = 'cancelled', rev = rev + 1, updated = ?3 WHERE state = 'sent' AND ((sender = ?1 AND receiver = ?2) OR (sender = ?2 AND receiver = ?1))").bind(a, b, Date.now()),
    ]);
    return {};
  },
  async send(db, me, body) {
    const to = text(body.to, 40, "The buddy");
    const [a, b] = pair(me.id, to);
    if ((await db.prepare("SELECT state FROM links WHERE a = ?1 AND b = ?2").bind(a, b).first())?.state !== "linked") no(403, "You need to be buddies first.");
    if (body.side !== "A" && body.side !== "B") no(400, "Choose your side.");
    const terms = packed(body.terms, 24000, "The challenge");
    await count(db, `send|${me.id}`, LIMITS.sendsPerDay, "That's enough challenges for today.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM bets WHERE sender = ?1 AND state IN ('sent', 'accepted')").bind(me.id).first()).n >= LIMITS.open) no(409, "Settle some challenges before you send more.");
    const id = random(16);
    const t = Date.now();
    await db.prepare("INSERT INTO bets (id, sender, receiver, side, state, terms, proposal, result, log, rev, created, updated) VALUES (?1, ?2, ?3, ?4, 'sent', ?5, NULL, NULL, ?6, 1, ?7, ?7)").bind(id, me.id, to, body.side, terms, JSON.stringify([{ at: t, by: me.name, type: "sent" }]), t).run();
    return { id };
  },
  async act(db, me, body) {
    const bet = await db.prepare("SELECT * FROM bets WHERE id = ?1").bind(text(body.id, 40, "The challenge")).first();
    if (!bet || (bet.sender !== me.id && bet.receiver !== me.id)) no(404, "That challenge isn't here.");
    if (bet.rev !== body.rev) no(409, "Your buddy just changed this. Take another look.");
    const data = body.data === undefined ? undefined : JSON.parse(packed(body.data, 6000, "The result"));
    const was = { ...bet, proposal: bet.proposal && JSON.parse(bet.proposal), result: bet.result && JSON.parse(bet.result) };
    const now = { ...was, ...step(was, me.id, body.action, data) };
    const note = body.action === "propose" ? `propose-${data.kind}` : body.action === "confirm" ? `confirm-${was.proposal.kind}` : body.action;
    const log = JSON.stringify([...JSON.parse(bet.log), { at: Date.now(), by: me.name, type: note }].slice(-60));
    const r = await db.prepare("UPDATE bets SET state = ?1, proposal = ?2, result = ?3, log = ?4, rev = rev + 1, updated = ?5 WHERE id = ?6 AND rev = ?7").bind(now.state, now.proposal && JSON.stringify(now.proposal), now.result && JSON.stringify(now.result), log, Date.now(), bet.id, bet.rev).run();
    return r.meta.changes ? {} : no(409, "Your buddy just changed this. Take another look.");
  },
  async invite(db, me) { const invite = random(12); await db.prepare("UPDATE users SET invite = ?1 WHERE id = ?2").bind(invite, me.id).run(); return { invite }; },
  async recovery(db, me) { const code = random(20); await db.prepare("UPDATE users SET recovery = ?1 WHERE id = ?2").bind(await sha(code), me.id).run(); return { recovery: code.match(/.{5}/g).join("-") }; },
  async signout(db, me) { await db.prepare("DELETE FROM sessions WHERE hash = ?1").bind(me.session).run(); return {}; },
  async remove(db, me) {
    await db.batch([
      db.prepare("DELETE FROM bets WHERE sender = ?1 OR receiver = ?1").bind(me.id), db.prepare("DELETE FROM links WHERE a = ?1 OR b = ?1").bind(me.id),
      db.prepare("DELETE FROM sessions WHERE user = ?1").bind(me.id), db.prepare("DELETE FROM users WHERE id = ?1").bind(me.id),
    ]);
    return {};
  },
};

export async function api(req, db, name) {
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
  try {
    if (req.method !== "POST" || !(req.headers.get("content-type") ?? "").startsWith("application/json")) no(405, "Not allowed.");
    const raw = await req.text();
    if (raw.length > 32000) no(413, "That's too large.");
    let body;
    try { body = JSON.parse(raw); } catch { no(400, "That request wasn't readable."); }
    if (typeof body !== "object" || body === null) no(400, "That request wasn't readable.");
    if (Object.hasOwn(open, name)) return reply(200, await open[name](db, body, req));
    if (!Object.hasOwn(signedIn, name)) no(404, "Not found.");
    const token = /^Bearer ([a-z0-9]{40})$/.exec(req.headers.get("authorization") ?? "")?.[1];
    const hash = token ? await sha(token) : "";
    const me = token && (await db.prepare("SELECT u.id, u.name, u.invite FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ?1").bind(hash).first());
    if (!me) no(401, "You're signed out. Use your recovery code to get back in.");
    return reply(200, await signedIn[name](db, { ...me, session: hash }, body));
  } catch (e) {
    if (e instanceof Fail) return reply(e.status, { error: e.message });
    const spent = /daily row (read|write) limit/i.test(String(e?.message));
    return reply(503, { error: spent ? "Buddy Bets has hit its free limit for today. Linking works again after midnight UTC." : "Something went wrong. Try again in a minute." });
  }
}
