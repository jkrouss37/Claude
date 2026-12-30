// Prices a fixed set of demo matchups at many lines. Run before and after a change and compare:
//   npx tsx scripts/pricing-fixtures.ts > docs/pricing-baseline.json
import { withDemo } from "../src/data/demo.ts";
import { emptyState } from "../src/domain/types.ts";
import { dec } from "../src/engine/decimal.ts";
import { formatOdds } from "../src/engine/odds.ts";
import { buildModel, priceLine } from "../src/engine/price.ts";
import { modelInput } from "../src/state/select.ts";
const s = withDemo(emptyState());
const id = (n: string) => Object.values(s.players).find((p) => p.name === n)!.id;
const sets: [string, string[], string[], string][] = [
  ["quoted 1v1", ["Kez Arrowood"], ["Nico Farraday"], "recYds"], ["2v1 yards", ["Kez Arrowood", "Jalen Thistle"], ["Nico Farraday"], "recYds"], ["PPR", ["Tobin Vale"], ["Cyrus Penhallow"], "fpPPR"],
  ["same game", ["Dax Hollenbeck", "Kez Arrowood"], ["Theo Marchbanks"], "fpHalf"], ["passing TDs", ["Dax Hollenbeck"], ["Theo Marchbanks"], "passTD"], ["longest catch", ["Kez Arrowood", "Jalen Thistle"], ["Bo Estermann"], "longRec"],
];
const out = sets.map(([name, a, b, stat]) => {
  const m = buildModel(modelInput(s, a.map(id), b.map(id), stat));
  if (!m.ok) return { name, error: m.reason };
  return { name, provenance: m.provenance, fair: m.fairLine, meanA: m.meanA, meanB: m.meanB, lines: ["29.5", "34.5", "34", "0", "-7.75", "34.125", "-34.5"].map((h) => { const q = priceLine(m, dec(h)); return [h, q.pA, q.pB, q.pPush, formatOdds(q.qA, "american"), formatOdds(q.qB, "decimal")]; }) };
});
process.stdout.write(`${JSON.stringify(out, null, 1)}\n`);
