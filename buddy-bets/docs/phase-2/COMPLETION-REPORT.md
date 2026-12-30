# Roadmap and Phase 2 report

December 30, 2026. **Released that morning with Jordan's approval.** Site commit `bc0887a`, Worker version `abbd8a27`, both migrations applied. On: `sharing, sleeper, leagues, counter, funnel`. Off: `push`.

**Automatic results went on later that morning,** also with Jordan's approval: Worker version `8744d6f7`, a five-minute timer, and the `Buddy Bets stats` GitHub Actions timer on `main`. The exact server file that was uploaded is `release/worker.js`. To turn them off, take `scoring` out of `FLAGS`.

To go back: set `SITE` to `eb04b60` and empty `FLAGS`, or roll the Worker back to version `7a2e087a`. Database restore point before the change: `00000006-00000000-00005151-0dfc3413e771a2dbc754d51e98274e07`.

## Tickets

| Ticket | Status |
|---|---|
| BB-01, 02 Share a team once | Built and tested |
| BB-03, 04 Automatic results, corrections, progress | Built and tested on replayed games. Live in-game stats blocked: paid licence |
| BB-05 Inbox and phone alerts | Built and tested against a stand-in push service. Real phones not tested |
| BB-06 Sleeper | Built and tested with a made-up league. Not tried with a real one from inside the app |
| BB-07 Yahoo and ESPN | Researched. Yahoo needs Jordan's application. ESPN is a no-go |
| BB-08, 09 Private leagues, standings, rivalries | Built and tested |
| BB-10 First steps | Built and tested |
| BB-11 Game Day home | Built and tested |
| BB-12 Quick challenge and saved setups | Built and tested |
| BB-13 Counteroffers | Built and tested, including both people acting at once |
| BB-14 Price receipts and accuracy check | Built. Report is exploratory |
| BB-15 Weekly recap, rivalry page, result picture | Built and tested |
| BB-16 Launch readiness, season change, counts | Prepared and tested. The pilot and iPhone checks need people |

## Real, simulated or blocked

**Real:** every screen, the server code, the database changes, the odds engine (unchanged) and nflverse stats through week 16 of 2026.

**Simulated in tests only:** week 17 results, live game status, the Sleeper league, the push service and all people. None of it is in the app.

**Blocked:**

- Live player stats: a paid licence
- Yahoo leagues: Yahoo's approval and a signed agreement
- Alerts on real iPhones, and Home Screen checks: a phone in hand
- Pilot: five to ten people

## Accuracy

2,338 made-up challenges replayed over 2023 and 2024, two seasons the estimates never saw. When the app said 80 to 90%, that side won 84.5% of the time, against an average of 85.2% said. It beat a recent-games-only guess in all seven types. The narrow 55 to 60% band had only 72 challenges and missed: 59.4% said, 48.6% won. This is exploratory: it's rebuilt from final stats and isn't a comparison with a sportsbook. See `docs/calibration/REPORT.md`.

## Found and fixed while testing

- Deleting an account with a long league history could have passed Cloudflare's 50-query limit and failed. It's now one statement.
- Starting a new season before the app knew who could see your teams would have left sharing on.
- Provisional wins were counted in a buddy's record. They now wait until final.
- New people were started on week 17 of 2026 whatever the date.

## Versions

| | |
|---|---|
| Source | Branch `buddy-bets-roadmap`, folder `buddy-bets/` |
| Built site | `buddy-bets/build/` on the same branch |
| Database | `001_roadmap`, then `002_game_day`. Both only add tables |
| Switches | `sharing, scoring, push, sleeper, leagues, counter, funnel`, all off until named |
| Odds model | `buddybets-sim 1.0`, unchanged |
| Checks | 163 unit tests, 45 browser checks at eight screen sizes, type check, lint, and prices identical to the saved baseline |
