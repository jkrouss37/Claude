# Buddy Bets

Don’t beat the book. Beat your buddies.

Add two fantasy football rosters, pit any players against each other on any supported stat, and move the head start to any number. Estimated fair odds update as you type. Challenges are for virtual points. There is no money anywhere in the app.

## Run it

Needs Node 20 or newer.

```bash
npm install
npm run build
npm run preview        # http://127.0.0.1:5173
```

| Command | What it does |
|---|---|
| `npm run dev` | Builds, serves, and rebuilds when you save. Refresh the page yourself. |
| `npm run build` | Writes `dist/` (the installable site) and `dist/buddy-bets.html` (the whole app in one file) |
| `npm run preview` | Serves `dist/`. Options: `-- --port 8080`, `-- --host 0.0.0.0` to reach it from a phone on your Wi-Fi |
| `npm run typecheck`, `npm run lint`, `npm test` | Type checking, project rules, unit and integration tests |
| `npm run test:e2e` | Browser tests. Build first, and run `npx playwright install chromium` once. |
| `npm run check` | Everything above except the browser tests |

To just look at it, open `dist/buddy-bets.html` in a browser. That copy can't read screenshots, load season stats or install as an app. Set `BUDDY_DATA_DIR=tests/fixtures/nfl` to use the saved stats without the internet.

**Vite.** The layout is a normal Vite project (`index.html` pointing at `src/main.tsx`), but the scripts use esbuild because Vite couldn't be downloaded where this was built. `npm i -D vite && npx vite` should work; it hasn't been tested.

## Demo walkthrough

1. Choose **Try the demo with made-up players**. Red Zone and Goal Line load, with invented players, teams, projections and one invented quote.
2. The first card is Kez Arrowood +29.5 against Nico Farraday -29.5 receiving yards, anchored to the quote. Choose **Change the line**.
3. Type 34.5, 34.125, 0 or -7.75. Both prices move each time. Type a whole number to see the push chance.
4. Choose **Add another** on side A for a 2v1.
5. **Create and share**, then accept, enter final stats, and see the standings under Results.

## Getting rosters in

- **Paste** one player per line. `QB Name BUF`, `Name (RB - KC)`, and the slot, name and team on three separate lines all work. A line saying `Bench` moves the rest to the bench.
- **CSV** headers: `playerName, team, position, slot, playerId, owner`. Optional: `opponent`, any stat such as `recYds`, and its spread as `recYds_sd`. See `examples/`.
- **Type** them in.
- **Screenshot**, PNG, JPG or WEBP up to 12 MB. Pick up to 10 at once, or add more while reviewing; repeats are merged. A matchup screenshot fills in both teams. You always review before saving.

Tesseract runs inside the browser (`public/ocr/reader.js`), so pictures never leave the device. The first read downloads about 5 MB. Names are matched against this season's NFL players, which also fixes small misreadings. The single-file copy can't read pictures.

## Projections

Quarterbacks, running backs, receivers, tight ends and kickers get projections by themselves once they've played three games. They come from nflverse season stats (CC BY 4.0), which update overnight during the season.

- Average of the last 10 games, with a six-game half-life, pulled toward the average for the position.
- Spread grows with the estimate. The numbers in `FIT` (`src/domain/nfl.ts`) were fitted on 2025 and checked on 2026 through week 16. Rerun `scripts/fit-projections.py` each season.
- Opponent, weather, betting markets and role changes aren't considered. Injury status is, once a report is out for that week.

Anything you type or import wins over these. *Spread* is one standard deviation. A blank projection means unknown, never zero.

## Stat line calculator

Scores a stat line under every scoring format, compares two with a head start, loads real games, and estimates the chance a player reaches that total. Blanks count as 0 here, and only here.

## Scoring

| | Points |
|---|---|
| Passing yards 0.04, passing TD 4, interception -2 | same in all presets |
| Rushing or receiving yards 0.1, rushing or receiving TD 6, lost fumble -2 | same |
| Reception | 0 standard, 0.5 half PPR, 1 full PPR |
| Field goal 3 (any distance), extra point 1 | same |

Settings has your own weights (up to 4 decimals) and yardage or count bonuses. A challenge keeps a copy of the rules it was made with. Two-point conversions, return TDs, field goal distance and team defense aren't modeled.

## How the odds work

Let X be side A's total, Y side B's, D = X - Y, and H the head start given to side A. A wins when D + H > 0, it's a push at exactly 0, and B wins below 0. Lines are exact decimals, so nothing is rounded before that comparison.

1. **Player outcomes.** Yards use a right-skewed whole-number distribution that can go below zero. Counts use Poisson, negative binomial or binomial, depending on the spread. A player's own stats move together.
2. **Joint simulation.** 20,000 seeded draws of every player at once. Fantasy points are scored inside each draw. Groups are added up inside each draw; odds are never multiplied. Links between players in the same game are assumptions you set in Settings.
3. **Any line.** The sorted results are kept, and a line is a lookup. Changing the line never resimulates, so more head start can never lower side A's chance.
4. **Fair odds** leave out pushes: qA = pA / (1 - pPush). Decimal is 1/q. American is +100(1-q)/q below 50% and -100q/(1-q) above.
5. **Quotes.** A two-sided price for exactly the same players, stat, week and scoring has its margin removed, then the whole distribution is reweighted (exponential tilt) so the chance at the quoted line matches. Other lines come from that reweighted distribution. Whole numbers stay whole, so pushes stay right.
6. **Quote but no projections.** You supply a spread, and a normal distribution is used and labeled "Reference only". With +29.5 at -110/-110 and a spread of 25, +34.5 gives -138/+138.

One quote says nothing about how wide outcomes run, so the app also shows the result with the spread 25% tighter and wider. Quotes that are stale, one-sided, in the future, or don't add up are refused with a reason. When fewer than about 0.1% of outcomes are on a side it shows "Long shot" or "Near lock" and no price.

Labels: **Market-anchored** (matching quote used), **Projection only**, **Reference only** (quote plus a chosen spread).

## Privacy and storage

Everything is in this browser's local storage on this device. No accounts or analytics. The page only talks to its own site, which passes season stats through `/data`. Screenshots are dropped once you save. Clearing browser data erases everything, so export a backup from Settings. Unreadable data is set aside and can be downloaded, not deleted.

Sharing is a text card plus a code or file your friend imports. There is no server, so accepting on one phone doesn't show up on the other.

## Connecting real data later

`src/providers/index.ts` defines `RosterProvider`, `ProjectionProvider`, `OddsProvider` and `ResultsProvider`, plus `guard()`, which adds timeouts, spacing, caching and freshness checks. Season stats load separately, in `src/providers/nfl.ts`. The rest have mock versions only. A real one needs a license or written permission for the data, a small server to hold its key (never the browser), and a mapping from its player ids to ours.

## Where things are

```
src/engine     math, distributions, simulation, quotes, pricing
src/domain     stats, scoring, rosters, challenges, suggestions, storage format
src/providers  data contracts, screenshot reading
src/state      saved state
src/ui         screens
tests, e2e     automated tests
examples       files to import
```

Fonts are Inter and Barlow Condensed, under the SIL Open Font License.

## The live site

https://buddy-bets.jkrouss37-ai-tools.workers.dev

A Cloudflare Worker named `buddy-bets` serves the built files from branch `buddy-bets-site` of the public repo `jkrouss37/Claude`, pinned to one commit. See `hosting/README.md` for the Worker. It reads them through jsDelivr, then GitHub if that fails, and caches them. Keep the branch and keep the repo public.

To update it: build, copy `dist/` onto that branch, push, then change `ref` and `files` in the Worker's `SITE` setting (keep the `DB` binding). The Worker also serves `/data`, so a plain static host would lose season stats.

`public/ocr/selftest.js` checks the reader after a deployment.
