# UI overhaul: matchups and buddies

Follows `docs/ui-overhaul/Buddy-Bets-Claude.md` and `docs/ui-overhaul/Buddies-Claude.md` (handoff branch at a0f5633). Released December 29, 2026 after review, as build `app-X336PEC7.js` (site branch commit 9a3903e). To go back, set `SITE` to commit bcb3048 with that commit's file list.

## Source and changes

- Starting source: the linking-enabled app that produced the live `app-HM4VG4TP.js` build. It is the first commit on this branch, so the second commit's diff is the whole redesign.
- New: `src/ui/art.tsx`, `src/ui/line.tsx`, `src/ui/review.tsx`, `src/domain/rule.ts`, `tests/rule.test.ts`, `public/buddy-link.svg`, Barlow and Inter fonts with their licenses.
- Rewritten: `src/ui/styles.css`, `Board.tsx`, `Builder.tsx`, `Buddies.tsx`, `App.tsx`. Edited: `Challenges.tsx`, `Rosters.tsx`, `Calculator.tsx`, `Settings.tsx`, `bits.tsx`, `src/net/social.ts`, icons, manifest, `index.html`, `scripts/serve.mjs`, `e2e/run.mjs`.
- Unchanged: `src/engine` (odds), `hosting` (server and database), saved-data format.

## Checks

| Check | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | clean |
| Lint | `npm run lint` | 0 problems in 42 files |
| Unit | `npm test` | 105 of 105 |
| Browser, Chromium | `OLD_BUILD=<old site folder> npm run test:e2e` | 35 of 35 |
| Same prices as before | `npx tsx scripts/pricing-fixtures.ts`, compared with `docs/pricing-baseline.json` | identical |

Linking was tested with isolated browser profiles and disposable accounts against the same server code on a local database. Covered: recovery, invite, already linked, own link, replaced link, share cancelled, clipboard denied, requests declined and accepted, double taps, failed replies, a 2v1 at +34.5 sent as side B, a send whose reply was lost (arrives once), settlement, correction, and unlinking with pending, accepted and finished challenges.

Captures: `docs/baseline` (before), `docs/screenshots` (after).

## Linking behavior added

- The buddy being challenged is separate from rosters and sides, and stays through Matchups, Builder and review.
- A draft is saved before every send. If the reply is lost, the app looks for the sent copy before trying again.
- Offline shows last known buddies and turns off changes.
- An opened invite survives a refresh.

## Not tested, and known limits

- Not run on a real iPhone or in Safari or Firefox, or with a real screen reader. Labels, focus order, contrast and tap sizes were checked by script. 200% zoom was checked as a half-size window.
- No two-account test on the live server.
- The single-file copy has no linking, screenshot reading or automatic stats.
- For a few seconds after an update, going offline can still show the previous version.

## Preview

`node scripts/serve.mjs` serves the built app with a local database. The build is in `build/` on the review branch.
