import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createChallenge, tally } from "../src/domain/challenge.ts";
import { increment, margins, shortNames, winRule } from "../src/domain/rule.ts";
import { defaultCustom, PRESETS } from "../src/domain/scoring.ts";
import { getStat, STATS } from "../src/domain/stats.ts";
import { add, dec, decStr, sub } from "../src/engine/decimal.ts";

const yds = getStat("recYds");
const say = (h: string, stat = yds, scoring = null as Parameters<typeof winRule>[1]) => winRule(stat, scoring, dec(h), "Reed", "Banks");
describe("plain-English win rule", () => {
  test("the brief's examples", () => {
    assert.equal(say("34.5"), "Reed can finish 34 yards behind Banks and still win. Banks needs a lead of 35 or more.");
    assert.equal(say("34"), "Reed can finish 33 yards behind Banks and still win. Trailing by exactly 34 is a push. Banks needs a lead of 35 or more.");
    assert.equal(say("-34.5"), "Banks can finish 34 yards behind Reed and still win. Reed needs a lead of 35 or more.");
    assert.equal(say("0"), "Whoever has more yards wins. A tie is a push."); assert.equal(say("0.5"), "Reed wins a tie. Banks needs a lead of 1 or more."); assert.equal(say("1"), "Reed wins a tie. Trailing by exactly 1 is a push. Banks needs a lead of 2 or more."); assert.match(say("34.125"), /34 yards behind.*lead of 35/);
  });
  test("increments come from each stat's own scoring", () => { assert.equal(decStr(increment(getStat("fpPPR"), PRESETS.ppr)), "0.02"); assert.equal(decStr(increment(getStat("sacks"), null)), "0.5"); assert.equal(decStr(increment(getStat("fpCustom"), { ...defaultCustom(), weights: { rec: 0.5, recTD: 6 } })), "0.5"); assert.match(say("3.5", getStat("fpPPR"), PRESETS.ppr), /3\.48 points behind.*exactly 3\.5 is a push.*lead of 3\.52/); for (const s of STATS) assert.ok(increment(s, s.aggregate === "fantasy" ? PRESETS.half : null).n > 0n); });
  test("the words always match how a challenge settles", () => {
    const who = (id: string) => ({ id, name: id, position: "WR" as const, team: "", projected: null });
    for (const [statId, scoring] of [["recYds", null], ["fpPPR", PRESETS.ppr]] as const) for (const h of ["34.5", "34", "-34", "-7.75", "0.5", "1", "-1", "12.25", "3.5"]) {
      const c = createChallenge({ season: 2026, week: 1, statId, scoring, sideA: [who("a")], sideB: [who("b")], nameA: "A", nameB: "B", line: h, points: 0, snapshot: null, demo: false }); const m = margins(increment(getStat(statId), scoring), dec(h)); const up = h.startsWith("-") ? "B" : "A";
      const result = (behind: ReturnType<typeof dec>) => { const lead = decStr(add(dec(100), behind)); const line = (v: string) => (scoring ? { comps: {}, total: v } : { comps: { recYds: v }, total: null }); const t = tally(c, up === "A" ? { a: line("100"), b: line(lead) } : { a: line(lead), b: line("100") }); assert.ok(t.ok); return t.outcome; };
      assert.equal(result(m.under), up, `${statId} ${h} under`); assert.equal(result(m.over), up === "A" ? "B" : "A", `${statId} ${h} over`); if (m.push) assert.equal(result(m.push), "push"); assert.ok(sub(m.over, m.under).n > 0n);
    }
  });
  test("short names", () => { assert.equal(shortNames([{ name: "Jalen Thistle" }]), "Jalen Thistle"); assert.equal(shortNames([{ name: "Rory Pemberline-Smith" }]), "R. Pemberline-Smith"); assert.equal(shortNames([{ name: "Kez Arrowood" }, { name: "Jalen Thistle" }]), "Arrowood + Thistle"); });
});
