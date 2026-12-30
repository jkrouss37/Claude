// Counteroffers. Only the line and the points can move, whoever's turn it is proposes, and nothing is accepted by silence.
import { priceSnapshot } from "../src/domain/types.ts";
import { dec, decStr, signed } from "../src/engine/decimal.ts";
import { event } from "./events.js";
import { termsOf } from "./grade.js";
import { gateOffer } from "./kickoff.js";
import { count, linked, no, parse, tally, text } from "./lib.js";

export const MAX_VERSIONS = 10;
const LIMIT = 5000;
/** The person an open offer is waiting on: whoever didn't make the latest version. */
export const TURN = "COALESCE((SELECT CASE WHEN c.by = b.sender THEN b.receiver ELSE b.sender END FROM versions c WHERE c.bet = b.id ORDER BY c.n DESC LIMIT 1), b.receiver)";
export const turnOf = async (db, bet) => (await db.prepare(`SELECT ${TURN} AS t FROM bets b WHERE b.id = ?1`).bind(bet).first()).t;

export async function counter(db, me, body) {
  const now = Date.now();
  const id = text(body.id, 40, "The challenge");
  const mid = text(body.mid, 60, "The send id");
  const bet = await db.prepare(`SELECT b.*, ${TURN} AS turn, (SELECT id FROM pairings WHERE bet = b.id) AS pairing, (SELECT COUNT(*) FROM versions WHERE bet = b.id) AS versions FROM bets b WHERE b.id = ?1`).bind(id).first();
  if (!bet || (bet.sender !== me.id && bet.receiver !== me.id)) no(404, "That challenge isn't here.");
  if (await db.prepare("SELECT 1 AS x FROM versions WHERE bet = ?1 AND by = ?2 AND mid = ?3").bind(id, me.id, mid).first()) return { repeat: true };
  if (bet.state !== "sent") no(409, "This offer isn't open anymore.");
  if (bet.rev !== body.rev || bet.turn !== me.id) no(409, "Your buddy just changed this. Take another look.");
  const other = bet.sender === me.id ? bet.receiver : bet.sender;
  if (!bet.pairing && !(await linked(db, me.id, other))) no(403, "You need to be buddies first.");
  if (bet.versions >= MAX_VERSIONS) no(409, "That's as many counters as one offer can take. Accept, decline or start a new one.");
  const terms = parse(bet.terms);
  const c = termsOf(bet) ?? no(409, "This offer can't be read, so it can't be countered. Start a new one.");
  const g = await gateOffer(db, c, id, now);
  if (g.why) no(409, g.why);
  let line;
  try { line = dec(text(body.line, 40, "The line")); } catch { no(400, "That line isn't a number."); }
  if (Math.abs(Number(decStr(line))) > LIMIT) no(400, "That line is outside the range this can price.");
  if (!Number.isInteger(body.points) || body.points < 0 || body.points > 1e6) no(400, "Points must be a whole number from 0 to 1,000,000.");
  if (bet.pairing && body.points !== terms.points) no(409, "League points are the same for everyone.");
  if (decStr(line) === decStr(dec(terms.line)) && body.points === terms.points) no(400, "Change the line or the points first.");
  // Odds are only kept if they're whole, and made for exactly this line.
  let snap = null;
  try { const s = priceSnapshot(body.snapshot); if (decStr(dec(s.line)) === decStr(line) && Math.abs(s.pA + s.pB + s.pPush - 1) < 1e-6) snap = s; } catch { snap = null; }
  await count(db, `counter|${me.id}`, 60, "That's enough counteroffers for today.");
  const old = terms.snapshot;
  const was = JSON.stringify({ line: terms.line, points: terms.points, ...(old ? { pA: old.pA, pB: old.pB, pPush: old.pPush } : {}) });
  const next = JSON.stringify({ ...terms, line: decStr(line), points: body.points, snapshot: snap });
  if (next.length > 24000) no(413, "The challenge is too large.");
  const pts = body.points === terms.points ? "" : ` for ${body.points} points`;
  const log = JSON.stringify([...parse(bet.log, []), { at: now, by: me.name, type: "counter", note: `${me.name} offered A ${signed(line)}${pts}. It was A ${signed(dec(terms.line))}${pts ? ` for ${terms.points}` : ""}.` }].slice(-60));
  const rev = bet.rev + 1;
  const done = "EXISTS (SELECT 1 FROM bets WHERE id = ?1 AND rev = ?2 AND log = ?3)";
  const r = await db.batch([
    db.prepare("UPDATE bets SET terms = ?1, log = ?2, rev = rev + 1, updated = ?3 WHERE id = ?4 AND rev = ?5 AND state = 'sent'").bind(next, log, now, id, bet.rev),
    db.prepare(`INSERT INTO versions (bet, n, by, line, points, was, mid, at) SELECT ?1, ?4, ?5, ?6, ?7, ?8, ?9, ?10 WHERE ${done}`).bind(id, rev, log, bet.versions + 1, me.id, decStr(line), body.points, was, mid, now),
    // The version this replaces is no longer worth an alert.
    db.prepare(`UPDATE inbox SET seen = 1, push = CASE WHEN push = 'new' THEN 'skipped' ELSE push END WHERE bet = ?1 AND kind = 'sent' AND rev < ?2 AND ${done}`).bind(id, rev, log),
    event(db, id, rev, log, other, "sent", `${me.name} countered with A ${signed(line)}.`),
    db.prepare(`UPDATE autos SET due = 1, seq = seq + 1 WHERE bet = ?1 AND ${done}`).bind(id, rev, log), tally(db, "counter"),
  ]);
  return r[0].meta.changes ? {} : no(409, "Your buddy just changed this. Take another look.");
}
