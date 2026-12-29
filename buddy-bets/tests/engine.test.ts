import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { add, cmp, dec, decStr, mul, neg, parseDec, signed, threshold } from "../src/engine/decimal.ts";
import { calibrate, empirical, fairLine, mirror, moments, normal, outcomeAt } from "../src/engine/distribution.ts";
import { checkQuote, type MarketQuote } from "../src/engine/market.ts";
import { count, draw, yards } from "../src/engine/marginals.ts";
import { factorCorrelation, linearVariance, normCdf, normInv, normalRng } from "../src/engine/math.ts";
import { americanToProb, formatOdds, formatProb, noVig, probToAmerican, probToDecimal } from "../src/engine/odds.ts";
import { buildModel, cacheStats, priceLine, sensitivity } from "../src/engine/price.ts";
import { good, input, NOW, pl } from "./helpers.ts";

const near = (a: number, b: number, tol: number, msg?: string) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} expected ${b}, got ${a}`);
const LINES = ["-1000000000000000000000", "-400", "-60.5", "-29.5", "-7.75", "-1", "-0.5", "0", "0.5", "1", "24.5", "29.5", "34", "34.125", "34.5", "60", "400", "1e25"];

describe("decimals", () => {
  test("accepts any finite decimal exactly", () => {
    for (const [i, o] of [["+29.5", "29.5"], ["-7.75", "-7.75"], ["34.125", "34.125"], ["0", "0"], [".5", "0.5"], ["−3", "-3"], ["1e3", "1000"], ["5.", "5"], ["-0", "0"], ["0.1000000000000000000001", "0.1000000000000000000001"]])
      { const r = parseDec(i); assert.ok(r.ok, i); assert.equal(decStr(r.value), o); }
  });
  test("rejects blank, NaN, infinity and junk", () => { for (const v of ["", " ", "NaN", "Infinity", "-", ".", "1.2.3", "abc", "1e999", "9".repeat(60)]) assert.equal(parseDec(v).ok, false, v); });
  test("arithmetic does not drift", () => {
    assert.equal(decStr(add(dec("0.1"), dec("0.2"))), "0.3");
    assert.equal(decStr(mul(dec("0.04"), dec("287"))), "11.48");
    assert.equal(cmp(dec("1.0"), dec("1")), 0);
    assert.equal(signed(dec("5")), "+5");
  });
  test("threshold floors correctly on both signs", () => {
    assert.deepEqual(threshold(dec("7.75"), 1), { floor: -8, exact: false });
    assert.deepEqual(threshold(dec("-7.75"), 1), { floor: 7, exact: false });
    assert.deepEqual(threshold(dec("3"), 1), { floor: -3, exact: true });
    assert.deepEqual(threshold(dec("0.5"), 2), { floor: -1, exact: true });
  });
});

describe("odds", () => {
  test("American and decimal conversion", () => {
    near(americanToProb(-110), 110 / 210, 1e-12); near(americanToProb(150), 0.4, 1e-12);
    near(probToAmerican(0.6)!, -150, 1e-9); near(probToAmerican(0.4)!, 150, 1e-9); assert.equal(probToAmerican(0.5), 100);
    assert.equal(probToDecimal(0.25), 4); assert.equal(probToDecimal(0), null); assert.equal(probToAmerican(1), null);
    for (const bad of [0, 50, -99, NaN, Infinity]) assert.throws(() => americanToProb(bad));
  });
  test("no-vig", () => { const v = noVig(-110, -110); near(v.qA, 0.5, 1e-12); near(v.overround, 0.047619, 1e-6); const w = noVig(-150, 130); near(w.qA + w.qB, 1, 1e-12); });
  test("tails never print infinity or NaN", () => {
    for (const q of [0, 1, 1e-9, 1 - 1e-9, NaN, null]) for (const f of ["american", "decimal"] as const) assert.doesNotMatch(formatOdds(q, f) + formatProb(q), /NaN|Infinity|∞/);
    assert.equal(formatProb(0), "<0.1%"); assert.equal(formatProb(1), ">99.9%"); assert.equal(formatOdds(0.5, "american"), "+100");
  });
});

describe("math", () => {
  test("normal cdf and inverse", () => { near(normCdf(1.959963985), 0.975, 1e-9); near(normCdf(-6), 9.865876e-10, 1e-15); for (const p of [1e-6, 0.01, 0.3, 0.5, 0.77, 0.999]) near(normCdf(normInv(p)), p, 1e-12); });
  test("invalid correlation is shrunk or refused", () => {
    const r = factorCorrelation([[1, 0.9, -0.9], [0.9, 1, 0.9], [-0.9, 0.9, 1]]);
    assert.ok(r.kept < 1 && r.kept > 0);
    assert.throws(() => factorCorrelation([[1, 0.2], [0.3, 1]])); assert.throws(() => factorCorrelation([[1, 2], [2, 1]]));
    assert.throws(() => linearVariance([1, -1], [[1, 2], [2, 1]]));
  });
  test("group variance responds to correlation direction", () => {
    const cov = (r: number) => [[1, r], [r, 1]];
    assert.ok(linearVariance([1, 1], cov(0.5)) > linearVariance([1, 1], cov(0)));
    assert.ok(linearVariance([1, -1], cov(0.5)) < linearVariance([1, -1], cov(0)));
  });
});

describe("marginals", () => {
  const sample = (m: ReturnType<typeof yards>) => { assert.ok(m.ok); const z = normalRng(7); const v = Array.from({ length: 40000 }, () => draw(m.value, z())); const mean = v.reduce((a, b) => a + b) / v.length; return { v, mean, sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) }; };
  test("yards are whole, keep mean and spread, and can go negative", () => { const s = sample(yards(12, 14)); near(s.mean, 12, 0.3); near(s.sd, 14, 0.4); assert.ok(s.v.every(Number.isInteger)); assert.ok(s.v.some((x) => x < 0)); });
  test("counts are non-negative whole numbers in all three families", () => {
    for (const [m, sd, fam] of [[1.8, undefined, "Poisson"], [5, 3.5, "negative binomial"], [23, 3.5, "binomial"]] as const) { const r = count(m, sd); assert.ok(r.ok); assert.equal(r.value.family, fam); const s = sample(r); near(s.mean, m, 0.08); if (sd) near(s.sd, sd, 0.12); assert.ok(s.v.every((x) => x >= 0 && Number.isInteger(x))); }
  });
  test("missing or bad variance is refused", () => { for (const sd of [NaN, 0, -3, Infinity]) assert.equal(yards(50, sd).ok, false); assert.equal(count(2, 0).ok, false); assert.equal(count(-1).ok, false); });
});

describe("reference calculation", () => {
  // Hypothetical +29.5/-29.5 at -110 each, spread 25.
  const cal = calibrate(normal(0, 25, true), dec("29.5"), noVig(-110, -110).qA);
  assert.ok(cal.ok);
  const d = cal.dist;
  test("mean, and prices at 24.5, 29.5 and 34.5", () => {
    near(moments(d).mean, -29.5, 1e-6);
    const up = outcomeAt(d, dec("34.5")); near(up.pA, 0.57926, 5e-6); near(up.pB, 0.42074, 5e-6);
    assert.equal(formatOdds(up.qA, "american"), "-138"); assert.equal(formatOdds(up.qB, "american"), "+138");
    const dn = outcomeAt(d, dec("24.5")); near(dn.pA, 0.42074, 5e-6); assert.equal(formatOdds(dn.qA, "american"), "+138"); assert.equal(formatOdds(dn.qB, "american"), "-138");
    const ev = outcomeAt(d, dec("29.5")); assert.equal(formatOdds(ev.qA, "american"), "+100"); assert.equal(formatOdds(ev.qB, "american"), "+100");
  });
  test("whole lines carry push mass, half and quarter lines don't", () => { assert.ok(outcomeAt(d, dec("30")).pPush > 0.01); assert.equal(outcomeAt(d, dec("29.5")).pPush, 0); assert.equal(outcomeAt(d, dec("29.25")).pPush, 0); });
  test("works through the app path when only a quote and a chosen spread exist", () => {
    const q: MarketQuote = { id: "q", season: 2026, week: 17, statId: "recYds", sideA: ["a"], sideB: ["b"], lineA: "29.5", priceA: -110, priceB: -110, source: "t", kind: "hypothetical", scoringKey: "", timestamp: new Date(NOW).toISOString() };
    const m = good(buildModel(input([pl("a", {})], [pl("b", {})], "recYds", { quotes: [q], assumedSd: 25 })));
    assert.equal(m.provenance, "reference"); near(priceLine(m, dec("34.5")).pA, 0.57926, 5e-6);
    const none = buildModel(input([pl("a", {})], [pl("b", {})], "recYds", { quotes: [q] })); assert.equal(none.ok, false);
  });
});

describe("distribution properties", () => {
  const z = normalRng(3);
  const dists = { empirical: empirical(Array.from({ length: 5000 }, () => Math.round(-20 + 30 * z()))), scaled: empirical(Array.from({ length: 5000 }, () => Math.round(1000 * 14 * z())), 10000), normalInt: normal(-20, 30, true), normalCont: normal(2, 9, false) };
  for (const [name, d] of Object.entries(dists)) test(`${name}: mass, monotonicity and mirror`, () => {
    let last = -1;
    for (const h of LINES) {
      const H = dec(h); const o = outcomeAt(d, H);
      near(o.pA + o.pB + o.pPush, 1, 1e-9, h);
      for (const p of [o.pA, o.pB, o.pPush]) assert.ok(p >= 0 && p <= 1);
      assert.ok(o.pA >= last - 1e-12, `pA fell at ${h}`); last = o.pA;
      const m = outcomeAt(mirror(d), neg(H)); near(m.pA, o.pB, 1e-9); near(m.pB, o.pA, 1e-9);
    }
  });
  test("known sums settle exactly", () => { const d = empirical([5, 5, 5]); assert.equal(outcomeAt(d, dec("-4.5")).pA, 1); assert.equal(outcomeAt(d, dec("-5.5")).pB, 1); const p = outcomeAt(d, dec("-5")); assert.equal(p.pPush, 1); assert.equal(p.qA, null); assert.equal(formatOdds(p.qA, "american"), "No price"); });
  test("tilt hits the target with pushes and keeps whole-number support", () => {
    for (const h of ["10", "10.5", "-3"]) { const c = calibrate(dists.empirical, dec(h), 0.61); assert.ok(c.ok); near(outcomeAt(c.dist, dec(h)).qA!, 0.61, 1e-6); assert.equal(outcomeAt(c.dist, dec("7.5")).pPush, 0); assert.ok(outcomeAt(c.dist, dec("7")).pPush > 0); }
    assert.equal(calibrate(dists.empirical, dec("99999"), 0.5).ok, false);
  });
  test("fair line balances the sides", () => { near(outcomeAt(dists.empirical, dec(fairLine(dists.empirical, 1))).qA!, 0.5, 0.02); });
});

describe("quotes", () => {
  const q: MarketQuote = { id: "q", season: 2026, week: 17, statId: "recYds", sideA: ["a"], sideB: ["b"], lineA: "12.5", priceA: -120, priceB: 100, source: "t", kind: "manual", scoringKey: "", timestamp: new Date(NOW - 3600e3).toISOString() };
  const c = { season: 2026, week: 17, statId: "recYds", sideA: ["a"], sideB: ["b"], scoringKey: "", now: NOW, maxAgeHours: 48 };
  test("usable, flipped and mismatched", () => {
    const u = checkQuote(q, c); assert.equal(u.status, "usable");
    const f = checkQuote(q, { ...c, sideA: ["b"], sideB: ["a"] }); assert.ok(f.status === "usable" && u.status === "usable"); assert.equal(decStr(f.H0), "-12.5"); near(f.qA, 1 - u.qA, 1e-12);
    for (const m of [{ statId: "rec" }, { week: 16 }, { sideA: ["a", "c"] }, { scoringKey: "x" }]) assert.equal(checkQuote(q, { ...c, ...m }).status, "mismatch");
  });
  test("stale, one-sided, future and impossible quotes are rejected", () => {
    for (const m of [{ timestamp: new Date(NOW - 72 * 3600e3).toISOString() }, { priceB: null }, { timestamp: new Date(NOW + 864e5).toISOString() }, { priceA: 200, priceB: 200 }, { priceA: 0 }, { priceA: -900, priceB: -900 }]) assert.equal(checkQuote({ ...q, ...m }, c).status, "rejected", JSON.stringify(m));
  });
});

describe("models", () => {
  const a = pl("a", { recYds: [58, 30] }); const b = pl("b", { recYds: [88, 37] }); const c = pl("c", { recYds: [40, 22] });
  const quote: MarketQuote = { id: "q", season: 2026, week: 17, statId: "recYds", sideA: ["a"], sideB: ["b"], lineA: "20.5", priceA: -110, priceB: -110, source: "t", kind: "manual", scoringKey: "", timestamp: new Date(NOW).toISOString() };
  test("seeded, reproducible, and lines don't resimulate", () => {
    const m = good(buildModel(input([a], [b], "recYds"))); const misses = cacheStats.misses;
    const p1 = priceLine(m, dec("34.5"));
    const again = good(buildModel(input([a], [b], "recYds"))); assert.equal(cacheStats.misses, misses); assert.deepEqual(priceLine(again, dec("34.5")), p1); near(m.mean, -30, 1);
  });
  test("the walk from +29.5 to -7.75 reprices every step", () => {
    const m = good(buildModel(input([a], [b], "recYds"))); const p = ["29.5", "34.5", "34.125", "0", "-7.75"].map((h) => priceLine(m, dec(h)).pA);
    assert.ok(p[1] > p[0] && p[1] === p[2] && p[2] > p[3] && p[3] > p[4]);
  });
  test("swapping sides and negating the line swaps everything exactly", () => {
    const m = good(buildModel(input([a, c], [b], "recYds", { quotes: [] }))); const s = good(buildModel(input([b], [a, c], "recYds")));
    for (const h of LINES) { const x = priceLine(m, dec(h)); const y = priceLine(s, neg(dec(h))); near(x.pA, y.pB, 1e-9); near(x.pPush, y.pPush, 1e-9); }
    const q1 = good(buildModel(input([a], [b], "recYds", { quotes: [quote] }))); const q2 = good(buildModel(input([b], [a], "recYds", { quotes: [quote] })));
    near(priceLine(q1, dec("33")).qA!, priceLine(q2, dec("-33")).qB!, 1e-6);
  });
  test("a matching quote anchors every line; a 1v1 quote never anchors a group", () => {
    const m = good(buildModel(input([a], [b], "recYds", { quotes: [quote] }))); assert.equal(m.provenance, "market"); near(priceLine(m, dec("20.5")).qA!, 0.5, 1e-6);
    const raw = good(buildModel(input([a], [b], "recYds"))); assert.ok(priceLine(m, dec("40.5")).pA > priceLine(raw, dec("40.5")).pA);
    assert.equal(good(buildModel(input([a, c], [b], "recYds", { quotes: [quote] }))).provenance, "projection");
  });
  test("2v1 comes from the joint total, not multiplied wins", () => {
    const g = priceLine(good(buildModel(input([a, c], [b], "recYds"))), dec("0")).pA; const solo = (p: typeof a) => priceLine(good(buildModel(input([p], [b], "recYds"))), dec("0")).pA;
    assert.ok(Math.abs(g - solo(a) * solo(c)) > 0.2); assert.ok(g > solo(a) && g > solo(c));
  });
  test("fixed inputs give the known sum", () => { const f = (id: string, n: number) => pl(id, { rec: [n, 0.05] }); const m = good(buildModel(input([f("x", 4), f("y", 3)], [f("z", 5)], "rec"))); const o = priceLine(m, dec("-2")); near(o.pPush, 1, 1e-9); near(priceLine(m, dec("-1.5")).pA, 1, 1e-9); });
  test("shared-game links widen a side and narrow a head-to-head", () => {
    const qb = pl("qb", { passYds: [250, 60] , passTD: [1.5], rushYds: [10, 8] }, "QB", { team: "NVA", opp: "IRN" }); const wr = pl("wr", { recYds: [70, 30], recTD: [0.5], rec: [5] }, "WR", { team: "NVA", opp: "IRN" }); const o = pl("o", { recYds: [70, 30], recTD: [0.5], rec: [5] }, "WR", { team: "CST", opp: "MSA" });
    const C = { qbReceiver: 0.6, teammate: 0, opponent: 0 }; const sd = (A: typeof a[], B: typeof a[], on: boolean) => good(buildModel(input(A, B, "fpPPR", on ? { correlations: C } : {}))).sd;
    assert.ok(sd([qb, wr], [o], true) > sd([qb, wr], [o], false) + 0.3); assert.ok(sd([qb], [wr], true) < sd([qb], [wr], false) - 0.2);
    const m = good(buildModel(input([qb], [wr], "fpPPR", { correlations: C }))); assert.match(m.assumptions.join(), /your settings.*not measured/); assert.equal(m.confidence, "low");
    assert.match(good(buildModel(input([qb], [wr], "fpPPR"))).assumptions.join(), /treated as independent/);
  });
  test("unavailable states", () => {
    const code = (A: typeof a[], B: typeof a[], s: string) => { const r = buildModel(input(A, B, s)); return r.ok ? "ok" : r.code; };
    assert.equal(code([], [a], "recYds"), "empty"); assert.equal(code([a], [a], "recYds"), "duplicate"); assert.equal(code([a], [b], "passYds"), "stat");
    assert.equal(code([a], [pl("n", {})], "recYds"), "projection"); assert.equal(code([a], [pl("n", { recYds: [50] })], "recYds"), "projection");
    assert.equal(code([a], [{ ...b, status: "bye" }], "recYds"), "status"); assert.equal(code([a], [b], "fpPPR"), "projection");
    assert.equal(code([a, c, pl("d", { recYds: [1, 1] }), pl("e", { recYds: [1, 1] }), pl("f", { recYds: [1, 1] }), pl("g", { recYds: [1, 1] })], [b], "recYds"), "size");
  });
  test("longest play uses the best single player, not a sum", () => { const f = (id: string) => pl(id, { longRec: [30, 10] }); const m = good(buildModel(input([f("a"), f("b")], [f("c")], "longRec"))); assert.ok(m.meanA! > 31 && m.meanA! < 42); });
  test("TD scorers counts players once each", () => { const f = (id: string) => pl(id, { recTD: [6] }); const m = good(buildModel(input([f("a"), f("b")], [f("c")], "anyTD"))); near(m.meanA!, 2, 0.02); });
  test("sensitivity brackets a favorite", () => { const m = good(buildModel(input([a], [b], "recYds"))); const s = sensitivity(m, dec("60")); assert.ok(s.tight > s.wide); });
  test("3v1 and 2v2 fantasy price within a usable time", () => {
    const f = (id: string) => pl(id, { recYds: [60, 28], recTD: [0.4], rec: [5], fumLost: [0.05] }); const t = performance.now();
    good(buildModel(input([f("a"), f("b"), f("c")], [f("d")], "fpPPR"))); good(buildModel(input([f("a"), f("b")], [f("c"), f("d")], "fpPPR"))); assert.ok(performance.now() - t < 3000);
  });
});
