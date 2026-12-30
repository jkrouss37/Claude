// Automatic results. Game files come in through `ingest`; every challenge that depends on one is then graded here.
import { challenge as parseChallenge } from "../src/domain/types.ts";
import { tally as score } from "../src/domain/challenge.ts";
import { autoReason, finalTime, lockTime, SCORING_VERSION, track } from "../src/domain/grade.ts";
import { decStr } from "../src/engine/decimal.ts";
import { event } from "./events.js";
import { no, packed, parse, sha, tally } from "./lib.js";

const when = (n) => new Date(n).toISOString();
/** The frozen terms as a challenge the scorer understands, or null if they don't hold together. */
export function termsOf(bet, nameA = "A", nameB = "B") {
  try { return parseChallenge({ ...parse(bet.terms), id: bet.id, nameA, nameB, status: "accepted", result: null, voidReason: null, revisionOf: null, audit: [], remote: null, createdAt: when(bet.created), updatedAt: when(bet.updated) }); } catch { return null; }
}
const gamesOf = async (db, ids) => {
  if (!ids.length) return {};
  const r = await db.prepare(`SELECT id, body, as_of FROM games WHERE id IN (${ids.map((_, i) => `?${i + 1}`).join(", ")})`).bind(...ids).all();
  return Object.fromEntries(r.results.map((g) => [g.id, { ...parse(g.body), asOf: when(g.as_of) }]));
};

/** Decide at send time whether this can settle itself. Anything uncertain stays manual, with the reason. */
export async function planAuto(db, env, terms, raw, now) {
  if (!env.flags.has("scoring")) return { why: "" };
  const c = termsOf({ id: "new", terms: JSON.stringify(terms), created: now, updated: now });
  if (!c || !raw || raw.v !== 1 || typeof raw.players !== "object") return { why: "This challenge doesn't say which NFL players it uses." };
  const why = autoReason(c);
  if (why) return { why };
  const players = {};
  for (const p of [...c.sideA, ...c.sideB]) {
    const a = raw.players?.[p.id];
    if (!/^\d\d-\d{7}$/.test(a?.nfl ?? "") || !/^20\d\d_\d\d_[A-Z]{2,3}_[A-Z]{2,3}$/.test(a?.game ?? "")) return { why: `${p.name} couldn't be matched to one NFL player.` };
    players[p.id] = { nfl: a.nfl, game: a.game };
  }
  if (new Set(Object.values(players).map((p) => p.nfl)).size !== Object.keys(players).length) return { why: "Two players matched the same NFL player." };
  const auto = { v: 1, players };
  const ids = [...new Set(Object.values(players).map((p) => p.game))];
  const games = await gamesOf(db, ids);
  if (ids.some((i) => !games[i] || games[i].season !== c.season || games[i].week !== c.week)) return { why: "The schedule for these games isn't loaded yet." };
  const lock = lockTime(auto, games);
  if (!(lock > now) || ids.some((i) => games[i].status !== "scheduled")) return { why: "One of these games has already started." };
  return { auto, lock, ids, track: track(c, auto, games, now) };
}
export const autoRows = (db, bet, plan, now, guard) => [
  db.prepare(`INSERT INTO autos (bet, players, lock, state, track, due, final_at, scoring, updated) SELECT ?1, ?2, ?3, 'scheduled', ?4, 0, NULL, ?5, ?6 WHERE ${guard}`).bind(bet, JSON.stringify(plan.auto), plan.lock, JSON.stringify(plan.track), SCORING_VERSION, now),
  ...plan.ids.map((g) => db.prepare(`INSERT OR IGNORE INTO auto_games (game, bet) SELECT ?2, ?1 WHERE ${guard}`).bind(bet, g)),
];

/* ---------- game files coming in ---------- */

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export async function sign(secret, body) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(body)));
}
const STATUS = ["scheduled", "live", "final", "postponed", "suspended", "cancelled"];
function gameFile(g) {
  const bad = () => no(400, "A game file wasn't readable.");
  if (!/^20\d\d_\d\d_[A-Z]{2,3}_[A-Z]{2,3}$/.test(g?.id ?? "") || !STATUS.includes(g.status) || !Number.isInteger(g.season) || !Number.isInteger(g.week) || (g.type !== "REG" && g.type !== "POST") || Number.isNaN(Date.parse(g.kickoff)) || Number.isNaN(Date.parse(g.asOf)) || typeof g.players !== "object" || typeof g.complete !== "boolean") bad();
  for (const [id, p] of Object.entries(g.players)) if (!/^\d\d-\d{7}$/.test(id) || typeof p?.n !== "string" || typeof p.s !== "object" || Object.values(p.s).some((v) => !Number.isFinite(v))) bad();
  return g;
}
/** Older files are refused, repeats only note that we looked, and real changes queue the challenges they touch. */
export async function ingest(db, body, now) {
  const list = Array.isArray(body.games) ? body.games.slice(0, 16) : [];
  const source = String(body.source ?? "").slice(0, 80) || no(400, "Say where the stats came from.");
  let changed = 0; let stale = 0;
  for (const g of list.map(gameFile)) {
    const { asOf, ...rest } = g;
    const at = Math.min(Date.parse(asOf), now);
    const text = packed(rest, 60000, "The game");
    const hash = (await sha(text)).slice(0, 24);
    const old = await db.prepare("SELECT as_of, hash, status, body FROM games WHERE id = ?1").bind(g.id).first();
    if (old && at <= old.as_of) { stale++; continue; }
    if (old?.hash === hash) { await db.batch([db.prepare("UPDATE games SET as_of = ?2 WHERE id = ?1 AND as_of < ?2").bind(g.id, at), db.prepare("UPDATE autos SET due = 1 WHERE state = 'provisional' AND bet IN (SELECT bet FROM auto_games WHERE game = ?1)").bind(g.id)]); continue; }
    // A schedule file must never wipe stats that are already in.
    if (old && old.status === "final" && !["final", "postponed", "cancelled", "suspended"].includes(g.status)) { stale++; continue; }
    if (old && parse(old.body)?.complete && !g.complete && g.status === "final") { stale++; continue; }
    await db.batch([
      db.prepare("INSERT INTO games (id, season, week, kickoff, status, as_of, hash, rev, source, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9) ON CONFLICT (id) DO UPDATE SET kickoff = ?4, status = ?5, as_of = ?6, hash = ?7, rev = rev + 1, source = ?8, body = ?9 WHERE as_of < ?6").bind(g.id, g.season, g.week, Date.parse(g.kickoff), g.status, at, hash, source, text),
      db.prepare("UPDATE autos SET due = 1 WHERE bet IN (SELECT bet FROM auto_games WHERE game = ?1)").bind(g.id),
    ]);
    changed++;
  }
  await db.prepare("INSERT INTO meta (k, v) VALUES ('fed', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1").bind(JSON.stringify({ at: now, source })).run();
  return { changed, stale };
}

/* ---------- grading ---------- */

const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
export const ledgerRow = (db, e, rev, log) => db.prepare("INSERT INTO ledger (bet, n, kind, outcome, a, b, was, lines, source, reason, games, scoring, at) SELECT ?1, (SELECT COALESCE(MAX(n), 0) + 1 FROM ledger WHERE bet = ?1), ?2, ?3, ?4, ?5, (SELECT outcome || ' ' || a || ' ' || b FROM ledger WHERE bet = ?1 ORDER BY n DESC LIMIT 1), ?6, ?7, ?8, ?9, ?10, ?11 WHERE EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?12 AND log = ?13)")
  .bind(e.bet, e.kind, e.outcome, e.a ?? null, e.b ?? null, e.lines ? JSON.stringify(e.lines) : null, e.source, e.reason ?? "", e.games ? JSON.stringify(e.games) : null, SCORING_VERSION, e.at, rev, log);

async function gradeOne(db, env, id, now) {
  const row = await db.prepare("SELECT b.*, x.players, x.state AS autoState, x.final_at, x.track AS oldTrack, x.lock, s.name AS senderName, r.name AS receiverName FROM autos x JOIN bets b ON b.id = x.bet JOIN users s ON s.id = b.sender JOIN users r ON r.id = b.receiver WHERE x.bet = ?1").bind(id).first();
  const clear = () => db.prepare("UPDATE autos SET due = 0 WHERE bet = ?1").bind(id);
  if (!row || !["sent", "accepted", "settled"].includes(row.state)) { await clear().run(); return; }
  const [nameA, nameB] = row.side === "A" ? [row.senderName, row.receiverName] : [row.receiverName, row.senderName];
  const c = termsOf(row, nameA, nameB);
  const auto = parse(row.players);
  if (!c) { await clear().run(); return; }
  const games = await gamesOf(db, [...new Set(Object.values(auto.players).map((p) => p.game))]);
  const t = track(c, auto, games, now);
  const result = parse(row.result);
  const put = (state, extra = {}, finalAt = row.final_at) => db.prepare("UPDATE autos SET state = ?2, track = ?3, due = 0, final_at = ?4, updated = ?5 WHERE bet = ?1").bind(id, state, JSON.stringify({ ...t, ...extra }), finalAt, now);
  const nudge = db.prepare("UPDATE bets SET updated = ?2 WHERE id = ?1").bind(id, now);
  const shown = (state, extra, finalAt) => { const next = { ...t, ...extra }; const was = parse(row.oldTrack); const quiet = row.autoState === state && same({ ...was, updated: 0 }, { ...next, updated: 0 }); return db.batch(quiet ? [put(state, extra, finalAt)] : [put(state, extra, finalAt), nudge]); };
  if (row.state === "sent") { await shown(t.state === "ready" ? "awaiting" : t.state); return; }

  const settledByHand = row.state === "settled" && result?.by !== "auto";
  const source = `NFL stats (nflverse), week ${c.week}`;
  const lateGames = Object.values(games);
  if (settledByHand) {
    const mine = score(c, result.lines ?? {});
    const differs = t.state === "ready" && mine.ok && (decStr(mine.A) !== t.a || decStr(mine.B) !== t.b);
    if (differs) await shown("review", { reason: `You both agreed on ${decStr(mine.A)} to ${decStr(mine.B)}. NFL stats now say ${t.a} to ${t.b}. Your result stays unless you both change it.`, suggest: t.lines, kept: true });
    else await shown("final", { kept: true });
    return;
  }
  if (t.state !== "ready") {
    if (row.state === "settled") {
      // The feed took something back. Keep the last result in view and ask people to look.
      if (row.autoState !== "review") await tally(db, "grade-review").run();
      await shown("review", { reason: t.reason || "The stats behind this result changed and aren't complete right now." });
    } else {
      if (t.state === "review" && row.autoState !== "review") await tally(db, "grade-review").run();
      await shown(t.state);
    }
    return;
  }
  const g = score(c, t.lines);
  if (!g.ok) { await shown("review", { reason: "The final stats weren't complete." }); return; }
  const finalAt = row.final_at ?? finalTime(lateGames.map((x) => x.kickoff), env.correctionDays ?? 7);
  // Final only once every game has been looked at again after the correction window closed.
  const checked = Math.min(...lateGames.map((x) => Date.parse(x.asOf)));
  const settledNow = row.state === "settled";
  const old = settledNow ? score(c, result.lines) : null;
  const moved = !old || !old.ok || decStr(old.A) !== t.a || decStr(old.B) !== t.b;
  if (settledNow && !moved) { await shown(now >= finalAt && checked >= finalAt ? "final" : "provisional", {}, finalAt); return; }
  if (settledNow && row.autoState === "final") {
    await tally(db, "grade-late").run();
    await shown("review", { reason: `This was final at ${decStr(old.A)} to ${decStr(old.B)}. Later stats say ${t.a} to ${t.b}. It changes only if you both agree.`, suggest: t.lines });
    return;
  }
  const kind = settledNow ? "auto-correct" : "auto-result";
  const winner = g.outcome === "push" ? "Push" : `${g.outcome === "A" ? nameA : nameB} wins`;
  const note = settledNow ? `Stats changed. Was ${decStr(old.A)} to ${decStr(old.B)}, now ${t.a} to ${t.b}. ${winner}.` : `Settled from NFL stats, ${t.a} to ${t.b}. ${winner}.`;
  const log = JSON.stringify([...parse(row.log, []), { at: now, by: "NFL stats", type: kind, note }].slice(-60));
  const rev = row.rev + 1;
  const offer = parse(row.proposal);
  const next = { kind: "result", by: "auto", at: now, lines: t.lines, source, reason: settledNow ? "Stat correction" : "" };
  const told = settledNow ? ["corrected", (x) => `Updated stats changed your result. ${x}`] : ["completed", (x) => `Your result is ready. ${x}`];
  const outcomeFor = (user) => { const side = (user === row.sender) === (row.side === "A") ? "A" : "B"; return g.outcome === "push" ? "It's a push." : g.outcome === side ? "You won." : "You lost."; };
  await db.batch([
    // A pending offer to void survives. One about stats is now moot.
    db.prepare("UPDATE bets SET state = 'settled', result = ?1, proposal = ?2, log = ?3, rev = ?4, updated = ?5 WHERE id = ?6 AND rev = ?7").bind(JSON.stringify(next), offer?.kind === "void" ? row.proposal : null, log, rev, now, id, row.rev),
    ledgerRow(db, { bet: id, kind, outcome: g.outcome, a: t.a, b: t.b, lines: t.lines, source, reason: next.reason, games: Object.fromEntries(lateGames.map((x) => [x.id, x.asOf])), at: now }, rev, log),
    db.prepare("UPDATE autos SET state = 'provisional', track = ?2, due = 0, final_at = ?3, updated = ?4 WHERE bet = ?1 AND EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?5 AND log = ?6)").bind(id, JSON.stringify(t), finalAt, now, rev, log),
    ...[row.sender, row.receiver].map((u) => event(db, id, rev, log, u, told[0], told[1](outcomeFor(u)))),
    tally(db, settledNow ? "grade-corrected" : "grade-auto"),
  ]);
}

/** Grade a few waiting challenges. Safe to run twice: every write checks the revision it started from. */
export async function work(db, env, now = Date.now(), limit = 4) {
  if (!env.flags.has("scoring")) return { left: 0 };
  // Kickoffs passing change what people see, even with no new file.
  await db.prepare("UPDATE autos SET due = 1 WHERE bet IN (SELECT bet FROM autos WHERE state = 'scheduled' AND lock <= ?1 LIMIT 20)").bind(now).run();
  const due = (await db.prepare("SELECT bet FROM autos WHERE due = 1 ORDER BY updated LIMIT ?1").bind(limit).all()).results;
  for (const d of due) await gradeOne(db, env, d.bet, now);
  return { left: (await db.prepare("SELECT COUNT(*) AS n FROM autos WHERE due = 1").first()).n };
}

/** A result both people confirmed, written to the same ledger. */
export function byHand(bet, now, result) {
  const c = termsOf(bet);
  if (result.kind === "void") return { bet: bet.id, kind: "agreed-void", outcome: "void", source: "Both agreed", reason: String(result.reason ?? "").slice(0, 200), at: now };
  const t = c && score(c, result.lines ?? {});
  return { bet: bet.id, kind: "agreed-result", outcome: t?.ok ? t.outcome : "unknown", a: t?.ok ? decStr(t.A) : null, b: t?.ok ? decStr(t.B) : null, lines: result.lines ?? {}, source: String(result.source ?? "").slice(0, 120), reason: String(result.reason ?? "").slice(0, 200), at: now };
}
