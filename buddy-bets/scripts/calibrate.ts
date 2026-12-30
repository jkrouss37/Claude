// Replays past seasons through the live estimate and pricing code and scores the chances it gave.
//   node scripts/calibrate.ts <folder with stats_player_week_YYYY.csv.gz> [season ...]
// Files: https://github.com/nflverse/nflverse-data/releases/tag/stats_player (CC BY 4.0)
// Every estimate uses weeks before the one being priced. Same inputs give the same report.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { COLS, estimateWeek, fixTeam, type Line, type NflData, POS, recentGames, table } from "../src/domain/nfl.ts";
import { PRESETS } from "../src/domain/scoring.ts";
import { type Component, getStat, relevantComponents, type StatDefinition } from "../src/domain/stats.ts";
import { defaultSettings } from "../src/domain/types.ts";
import { dec } from "../src/engine/decimal.ts";
import { buildModel, clearModelCache, MODEL_VERSION, type PricePlayer, priceLine } from "../src/engine/price.ts";

const PPR = PRESETS.ppr;
const computeStat = (s: StatDefinition, x: Record<Component, number>, rule: typeof PPR): number => s.components.reduce((t, c) => t + (x[c] ?? 0) * (s.rule ? rule.weights[c] ?? 0 : 1), 0);

const dir = process.argv[2] ?? "/tmp/nfl";
const seasons = (process.argv.slice(3).length ? process.argv.slice(3) : ["2023", "2024", "2026"]).map(Number);
/** What each season was to the model, so nobody reads too much into it. */
const ROLE: Record<number, string> = { 2023: "never seen", 2024: "never seen", 2025: "used to fit the estimates", 2026: "checked while spreads were being set" };
const PER_WEEK = 12;
const GROUPS = [
  { id: "recv", name: "Receiving yards, 1v1", stat: "recYds", pos: ["WR", "TE", "RB"], n: [1, 1], floor: 25 },
  { id: "rush", name: "Rushing yards, 1v1", stat: "rushYds", pos: ["RB"], n: [1, 1], floor: 25 },
  { id: "pass", name: "Passing yards, 1v1", stat: "passYds", pos: ["QB"], n: [1, 1], floor: 120 },
  { id: "fantasy", name: "Fantasy points (PPR), 1v1", stat: "fpPPR", pos: ["QB", "RB", "WR", "TE"], n: [1, 1], floor: 5 },
  { id: "td", name: "Touchdowns, 1v1", stat: "offTD", pos: ["RB", "WR", "TE"], n: [1, 1], floor: 0.2 },
  { id: "multi", name: "Receiving yards, 2v1 and 2v2", stat: "recYds", pos: ["WR", "TE"], n: [2, 0], floor: 25 },
  { id: "same", name: "Same game, passer and receiver pairs (PPR)", stat: "fpPPR", pos: ["QB", "WR"], n: [2, 2], floor: 5 },
] as const;
/** How far from the fair line, in spreads of the difference. Real lines get moved, so test away from even too. */
const OFFSETS = [0, 0.5, -0.5, 1, -1, 0.25, -0.25];
const hash = (s: string): number => createHash("sha256").update(s).digest().readUInt32BE(0) / 2 ** 32;
const readGz = (f: string) => { const b = readFileSync(f); return { text: gunzipSync(b).toString("utf8"), sha: createHash("sha256").update(b).digest("hex").slice(0, 16) }; };

interface Case { group: string; season: number; week: number; pA: number; pB: number; pPush: number; base: [number, number, number]; out: "A" | "B" | "P"; z: number }
const cases: Case[] = [];
const files: { season: number; role: string; sha256: string; lastWeek: number }[] = [];
const skipped: Record<string, number> = { "Had an estimate but no stat line (void in the app)": 0, "Too few earlier games for an estimate": 0, "Engine declined to price": 0 };

for (const season of seasons) {
  const f = path.join(dir, `stats_player_week_${season}.csv.gz`);
  if (!existsSync(f)) { console.error(`Missing ${f}`); process.exit(1); }
  const { text, sha } = readGz(f);
  const d: NflData = { season, fetchedAt: "", throughWeek: 0, players: [], games: {}, schedule: {}, slate: [], injuries: {} };
  const team: Record<string, Record<number, string>> = {};
  const seen = new Set<string>();
  table(text, ["player_id", "week", "season_type", "team", "opponent_team"])((g) => {
    const position = POS[g("position")];
    if (!position || g("season_type") !== "REG") return;
    const id = g("player_id"); const week = Number(g("week")); const line: Line = {};
    const show = relevantComponents(position);
    for (const [c, cols] of COLS) if (show.includes(c)) line[c] = cols.reduce((t, k) => t + (Number(g(k)) || 0), 0);
    (d.games[id] ??= []).push({ week, opp: fixTeam(g("opponent_team")), line });
    (team[id] ??= {})[week] = fixTeam(g("team"));
    (d.schedule[week] ??= {})[fixTeam(g("team"))] = fixTeam(g("opponent_team"));
    d.throughWeek = Math.max(d.throughWeek, week);
    if (!seen.has(id)) { seen.add(id); d.players.push({ id, name: g("player_display_name"), position, team: "", roster: "ACT" }); }
  });
  for (const v of Object.values(d.games)) v.sort((a, b) => a.week - b.week);
  files.push({ season, role: ROLE[season] ?? "unknown", sha256: sha, lastWeek: d.throughWeek });
  for (let week = 5; week <= d.throughWeek; week++) {
    // Everyone's team is the one they last played for before this week.
    const pool = d.players.flatMap((p) => {
      const before = recentGames(d, p.id, week);
      const t = before.length ? team[p.id][before[before.length - 1].week] : "";
      const opp = d.schedule[week]?.[t];
      if (!opp) return [];
      const e = estimateWeek(d, { ...p, team: t }, p.id, week, "2020-01-01T00:00:00.000Z");
      if (!e.ok) { skipped["Too few earlier games for an estimate"]++; return []; }
      const x: PricePlayer = { id: p.id, name: p.name, team: t, opp, position: p.position, status: "active", origin: "stats", updatedAt: null, comps: Object.fromEntries(Object.entries(e.projection.comps).map(([k, v]) => [k, { mean: v!.mean, ...(v!.sd === null ? {} : { sd: v!.sd }) }])) };
      return [{ x, before, played: d.games[p.id].find((g) => g.week === week && team[p.id][week] === t)?.line ?? null }];
    });
    for (const g of GROUPS) {
      const stat = getStat(g.stat);
      const mean = (p: (typeof pool)[number]) => computeStat(stat, Object.fromEntries(Object.entries(p.x.comps).map(([k, v]) => [k, v!.mean])) as Record<Component, number>, PPR);
      const ok = pool.filter((p) => (g.pos as readonly string[]).includes(p.x.position) && mean(p) >= g.floor);
      const here = ok.filter((p) => p.played);
      if (g.id === "fantasy") skipped["Had an estimate but no stat line (void in the app)"] += ok.length - here.length;
      const mix = [...here].sort((a, b) => hash(`${g.id}${season}${week}${a.x.id}`) - hash(`${g.id}${season}${week}${b.x.id}`));
      const pairs: [typeof here, typeof here][] = [];
      if (g.id === "same") {
        const used = new Set<string>();
        for (const q of mix.filter((p) => p.x.position === "QB")) {
          if (used.has(q.x.team)) continue;
          const o = mix.find((p) => p.x.position === "QB" && p.x.team === q.x.opp);
          const wr = (t: string) => mix.find((p) => p.x.position === "WR" && p.x.team === t);
          const [w1, w2] = [wr(q.x.team), wr(q.x.opp)];
          if (!o || !w1 || !w2) continue;
          used.add(q.x.team).add(q.x.opp); pairs.push([[q, w1], [o, w2]]);
        }
      } else { let i = 0; for (;;) { const nB = g.n[1] || (pairs.length % 2 ? 2 : 1); if (i + g.n[0] + nB > mix.length) break; pairs.push([mix.slice(i, i + g.n[0]), mix.slice(i + g.n[0], i + g.n[0] + nB)]); i += g.n[0] + nB; } }
      pairs.slice(0, PER_WEEK).forEach(([A, B], i) => {
        const m = buildModel({ sideA: A.map((p) => p.x), sideB: B.map((p) => p.x), stat, scoring: stat.rule ? PPR : null, season, week, quotes: [], correlations: defaultSettings().correlations, draws: 10000, assumedSd: null, maxQuoteAgeHours: 48, maxProjectionAgeDays: 7, now: Date.UTC(2020, 0, 2) });
        if (!m.ok) { skipped["Engine declined to price"]++; return; }
        const off = OFFSETS[Math.floor(hash(`o${g.id}${season}${week}${i}`) * OFFSETS.length)] * m.sd;
        // One line in four is a whole number, where a tie is possible.
        const raw = m.fairLine + off;
        const H = hash(`w${g.id}${season}${week}${i}`) < 0.25 ? Math.round(raw) : Math.floor(raw) + 0.5;
        const q = priceLine(m, dec(String(H)));
        const total = (s: typeof A) => s.reduce((t, p) => t + computeStat(stat, p.played as Record<Component, number>, PPR), 0);
        const margin = Math.round((total(A) + H - total(B)) * 100) / 100;
        // Baseline: put every recent game of one side against every recent game of the other. No model.
        const games = (s: typeof A) => s.map((p) => p.before.slice(-8).map((x) => computeStat(stat, x.line as Record<Component, number>, PPR))).reduce((acc, xs) => acc.flatMap((a) => xs.map((x) => a + x)), [0]);
        let [w, l, t] = [0, 0, 0];
        const bs = games(B);
        for (const a of games(A)) for (const b of bs) { const v = Math.round((a + H - b) * 100) / 100; if (v > 0) w++; else if (v < 0) l++; else t++; }
        const n = w + l + t + 1; // a little smoothing, so it never says never
        cases.push({ group: g.id, season, week, pA: q.pA, pB: q.pB, pPush: q.pPush, base: Number.isInteger(H) || g.id === "fantasy" || g.id === "same" ? [(w + 0.4) / n, (l + 0.4) / n, (t + 0.2) / n] : [(w + 0.5) / n, (l + 0.5) / n, t / n], out: margin > 0 ? "A" : margin < 0 ? "B" : "P", z: (margin - H - m.mean) / m.sd });
      });
    }
    clearModelCache();
  }
}

const LOG = Math.log;
const EPS = 1e-4;
const brier = (p: number[], o: string) => (p[0] - +(o === "A")) ** 2 + (p[1] - +(o === "B")) ** 2 + (p[2] - +(o === "P")) ** 2;
const loss = (p: number[], o: string) => -LOG(Math.max(EPS, p[o === "A" ? 0 : o === "B" ? 1 : 2]));
const avg = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
const r = (x: number, n = 4) => Number(x.toFixed(n));
/** 90% range for the difference, resampling whole weeks because games in a week aren't independent. */
function range(cs: Case[], f: (c: Case) => number): [number, number] {
  const weeks = [...new Set(cs.map((c) => `${c.season}-${c.week}`))].map((k) => { const v = cs.filter((c) => `${c.season}-${c.week}` === k).map(f); return [v.reduce((a, b) => a + b, 0), v.length]; });
  const out: number[] = [];
  for (let i = 0; i < 1000; i++) { let [s, n] = [0, 0]; for (let j = 0; j < weeks.length; j++) { const w = weeks[Math.floor(hash(`b${i}-${j}`) * weeks.length)]; s += w[0]; n += w[1]; } out.push(s / n); }
  out.sort((a, b) => a - b);
  return [r(out[50]), r(out[949])];
}
const score = (cs: Case[]) => {
  const model = (c: Case) => [c.pA, c.pB, c.pPush];
  const played = cs.filter((c) => c.out !== "P");
  const cond = (c: Case) => c.pA / (c.pA + c.pB);
  return {
    n: cs.length, pushes: cs.length - played.length, expectedPushes: r(cs.reduce((t, c) => t + c.pPush, 0), 1),
    brier: r(avg(cs.map((c) => brier(model(c), c.out)))), brierRecent: r(avg(cs.map((c) => brier(c.base, c.out)))), brierCoin: r(avg(cs.map((c) => brier([0.5, 0.5, 0], c.out)))),
    betterThanRecent: range(cs, (c) => brier(c.base, c.out) - brier(model(c), c.out)),
    logLoss: r(avg(cs.map((c) => loss(model(c), c.out)))), logLossRecent: r(avg(cs.map((c) => loss(c.base, c.out)))),
    winBrier: r(avg(played.map((c) => (cond(c) - +(c.out === "A")) ** 2))), lean: r(avg(cs.map((c) => c.z)), 3), spread: r(Math.sqrt(avg(cs.map((c) => c.z ** 2)) - avg(cs.map((c) => c.z)) ** 2), 3),
  };
};
const BANDS = [0.5, 0.55, 0.6, 0.7, 0.8, 0.9, 1.0001];
/** Counted from the favorite's side, so each challenge appears once. */
const bands = (cs: Case[]) => BANDS.slice(0, -1).map((lo, i) => {
  const hi = BANDS[i + 1];
  const x = cs.filter((c) => c.out !== "P").map((c) => { const p = c.pA / (c.pA + c.pB); return p >= 0.5 ? [p, +(c.out === "A")] : [1 - p, +(c.out === "B")]; }).filter(([p]) => p >= lo && p < hi);
  const won = avg(x.map((v) => v[1]));
  return { from: lo, to: Math.min(1, hi), n: x.length, said: r(avg(x.map((v) => v[0])), 3), won: r(won, 3), give: x.length ? r(1.645 * Math.sqrt((won * (1 - won)) / x.length), 3) : 0 };
});
const unseen = cases.filter((c) => ROLE[c.season] === "never seen");
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const code = createHash("sha256");
for (const f of [...walk("src/engine"), "src/domain/nfl.ts", "src/domain/scoring.ts", "src/domain/stats.ts", "scripts/calibrate.ts"].sort()) code.update(readFileSync(f));
const report = {
  model: MODEL_VERSION, code: code.digest("hex").slice(0, 16), label: "Exploratory. Rebuilt from final stats, not from forecasts saved before each game.",
  files, weeks: "5 to 18", draws: 10000, skipped, headline: score(unseen), bands: bands(unseen),
  groups: GROUPS.map((g) => ({ id: g.id, name: g.name, ...score(unseen.filter((c) => c.group === g.id)) })),
  seasons: seasons.map((s) => ({ season: s, role: ROLE[s], ...score(cases.filter((c) => c.season === s)) })),
};
writeFileSync("docs/calibration/report.json", `${JSON.stringify(report, null, 1)}\n`);
const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
const h = report.headline;
const verdict = (g: { betterThanRecent: [number, number] }) => (g.betterThanRecent[0] > 0 ? "Better" : g.betterThanRecent[1] < 0 ? "Worse" : "Too close to call");
writeFileSync("docs/calibration/REPORT.md", `# How good are the odds?

**Exploratory.** This replays finished games through the app's current estimates and odds. It was rebuilt from final stats, not from forecasts saved before kickoff, so it can't show how injury news or late changes would have moved things. It doesn't compare the app with a sportsbook.

- Model: ${report.model}, code ${report.code}
- Unseen seasons: ${files.filter((f) => f.role === "never seen").map((f) => f.season).join(" and ")}, weeks 5 to 18, ${h.n} made-up challenges
- The estimates were fitted on 2025. 2026 was looked at while the spreads were being set, so it is listed separately and isn't in the main figures.
- Rerun: \`node scripts/calibrate.ts <folder>\`. The same files give the same report.

## When the app says a side wins this often, does it?

| App said | Challenges | Average said | Really won | Give or take |
|---|---:|---:|---:|---:|
${report.bands.map((b) => `| ${pc(b.from)} to ${pc(b.to)} | ${b.n} | ${pc(b.said)} | ${pc(b.won)} | ${pc(b.give)} |`).join("\n")}

Ties are left out here. "Give or take" is a 90% range from sample size alone.

## By type, unseen seasons

Brier score: lower is better. It scores win, loss and tie chances together. A coin flip scores 0.5 when ties can't happen.

| Type | Challenges | App | Recent games only | Coin flip | App against recent games | Lean | Spread |
|---|---:|---:|---:|---:|---|---:|---:|
${[{ name: "**All**", ...h }, ...report.groups].map((g) => `| ${g.name} | ${g.n} | ${g.brier.toFixed(4)} | ${g.brierRecent.toFixed(4)} | ${g.brierCoin.toFixed(4)} | ${verdict(g)} (${g.betterThanRecent[0]} to ${g.betterThanRecent[1]}) | ${g.lean} | ${g.spread} |`).join("\n")}

"Recent games only" sets each side's last 8 games against the other's, with no model. The range is 90%, resampling whole weeks. Lean should be near 0 and spread near 1; a spread above 1 means results swing more than the app expects.

## By season

| Season | What it was to the model | Challenges | App Brier | Recent games | Log loss | Spread |
|---|---|---:|---:|---:|---:|---:|
${report.seasons.map((s) => `| ${s.season} | ${s.role} | ${s.n} | ${s.brier.toFixed(4)} | ${s.brierRecent.toFixed(4)} | ${s.logLoss.toFixed(4)} | ${s.spread} |`).join("\n")}

Ties: ${h.pushes} happened, ${h.expectedPushes} expected.

## Left out

${Object.entries(skipped).map(([k, v]) => `- ${k}: ${v}`).join("\n")}

## Limits

- Challenges only include players who had a stat line that week. In the app, a player who doesn't play means the challenge is voided or decided by both people.
- Lines were moved up to one spread away from fair on purpose. Lopsided lines are easier to call, so the coin-flip column flatters the app. Compare it with recent games instead.
- Overtime counts, as it does in the app.
- Pairs were picked by a fixed shuffle and lines were spread around the fair line. Real challenges may be picked differently.
- Demo, book quote and longest-play pricing aren't covered: no permitted source had saved quotes, and the weekly file has no longest plays.
- Nothing in the odds engine was changed because of this report.
`);
console.log(JSON.stringify({ headline: h, bands: report.bands, groups: report.groups.map((g) => [g.name, g.n, g.brier, g.brierRecent, g.betterThanRecent, g.spread, g.lean]), seasons: report.seasons, skipped }, null, 0));
