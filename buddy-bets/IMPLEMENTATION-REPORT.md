# Buddy Bets: implementation report

Built December 29, 2026. The brief called the app Sidebet; it was renamed Buddy Bets during the build.

## Results

| Check | Command | Result |
|---|---|---|
| Types | `npm run typecheck` | No errors, strict mode |
| Project rules | `npm run lint` | 35 files, 0 problems |
| Unit and integration | `npm test` | 82 of 82 pass |
| Production build | `npm run build` | Succeeds. Single-file copy is 500 KB |
| Browser flows in Chrome | `npm run test:e2e` | 35 of 35 pass |

The browser run covers 320, 390, 720 (200% zoom), 768, 820, 1024 and 1440 wide, plus phone landscape. On each it checks every screen for sideways overflow, text contrast of at least 4.5:1, labeled controls, and controls at least 40px tall. It ends by requiring zero console errors or warnings. Screenshots are in `docs/screenshots`.

The brief's reference case is an automated test in both the engine and the browser: +29.5 at -110/-110 with a spread of 25 gives 57.926% and -138/+138 at +34.5, the reverse at +24.5, and +100 each at +29.5.

## What's done

- Rosters by paste, CSV, typing, roster file, and screenshot with review
- Matchup board with 1v1, 2v1, 1v2 and 2v2 suggestions, ten filters, search, sorting and bench switch
- Builder with 1 to 5 players a side, 29 stats, any finite line, swap, live prices, chart, and a pricing breakdown
- Quotes with margin removal, calibration, and refusal of stale, one-sided or mismatched prices
- Challenges with draft, open, accepted, settled, push and void states, locked prices, revisions, corrections with history, text card and code sharing
- Standings, filters and history, with demo results kept apart
- Settings for scoring, bonuses, odds format, model assumptions, backup and restore
- Upgrade from an older storage format (a synthetic version 1), recovery from corrupt data, and offline use of the installed site

## Added after launch

- Screenshot reading inside the browser, matched to real players, including both teams from one matchup screenshot
- Automatic projections and matchup suggestions from nflverse season stats
- Stat line calculator
- Filling final stats for finished weeks

Checked on the live site in a hosted browser: season stats loaded, and the reader read a sample roster picture. The sample pictures are made up in the general style of fantasy apps. No real app screenshot has been tried.

## Live site

https://buddy-bets.jkrouss37-ai-tools.workers.dev, published at Jordan's request. In a hosted browser at phone width, the page loaded, ran and was styled correctly. The full click-through tests were run on the same build locally, not against the live address. See the README for how it's hosted.

## Choices worth knowing

- **esbuild instead of Vite, Node's test runner instead of Vitest.** Package downloads were blocked. The project layout still suits Vite, but that route is untested.
- **React's types are a small local file**, `types/react.d.ts`, because `@types/react` couldn't be installed.
- **The lint step is a small script of project rules**, not ESLint.
- **There is no package lockfile.** The first `npm install` creates one. A clean `npm install` couldn't be tested here.
- **Suggestions use half-yard lines near the model's fair line**, except for the demo quote, which shows at its quoted line.

## Limits

- Season stats update overnight, not live. There are no live scores or odds. Injury reports only appear once published for the week.
- Projections were checked on 2026: for the main yardage stats and WR receptions, spreads were within 20% of the right width. Head-to-head prices, fantasy totals and the links between stats were not checked that way.
- Screenshot reading was tested on three generated pictures. Unusual layouts may need fixes by hand, and team defenses aren't picked up.
- Only Chrome was tested. No iPhone, Safari, Firefox or screen reader testing was done.
- Sharing is by text or file. Two phones don't stay in sync.
- One quote is used at a time. Fitting several alternate quotes together isn't built.
- A correlation matrix can't be typed in; there are three sliders. The engine does check and repair invalid matrices.
- Team defense, two-point conversions, return TDs and field goal distance aren't scored.
- Data sits in local storage, which most browsers cap at around 5 MB.

## Next steps

1. Try real screenshots from the apps your league uses.
2. Add opponent strength to projections, and check head-to-head prices on past weeks.
3. Add accounts and shared challenges if people want them to sync.
