# RELEASE-01 and 02: completion report

For independent verification. **Nothing here is deployed.** Continues from `38164e5` on `buddy-bets-audit-fixes`.

| | |
|---|---|
| Your two tests, failing before the fix | the first commit after `38164e5` adds them unchanged: 0 pass, 2 fail |
| The fix | the commit after that |
| Built Worker | `buddy-bets/release-candidate/worker.js`, SHA-256 `234fc6400191377e5693ea27c5e7f177f36f333178c02129b464ab265197a57e` |
| Built site | `buddy-bets/build` (`app-BNRMFHYM.js`), **the same files as `38164e5`** |

## Results

| Check | Result |
|---|---|
| Your two release tests, unchanged | 2 of 2 pass |
| Your nine earlier tests, unchanged | 9 of 9 pass |
| All unit and API tests, including migrations | 260 of 260 pass |
| Browser checks | 47 of 47 pass |
| Type check, lint, build | Clean |
| Most database queries in a stats run | Under 50. The older stress test still peaks at 40 |

## RELEASE-01

- **Cause:** as you found. Work left over counted files to download, not vanished games to mark.
- **Fix** (`hosting/pull.js`): both count, so the next run carries on with the same list until nothing is left. Soonest kickoff goes first.
- One of the four places per run is kept for a file that's ready to load, so a large backlog can't hold up healthy games.
- `health` counts what's left in `toLoad`, and stays not ok while any game is off the schedule.
- **Partial schedules:** the stats job refuses to publish if nflverse's schedule has fewer than 260 of 272 regular season games. 2022, with its cancelled game, had 271. This applies to real downloads, not saved test files.
- Tested in `tests/release-edge.test.ts`: 15 of 16 games vanish while two new files load and one keeps failing, games returning halfway through, no repeated work afterwards, and the query limit.

A big backlog still takes time: up to 4 games every 5 minutes. Until its turn, a vanished game follows its last known kickoff.

## RELEASE-02

You were right. My "old app" test used a later expression, not the live app's, so the earlier claim was wrong. I've corrected that report.

- **Fixed on the server:** `track.lock` now always matches `closes`, and apps that don't ask for pages get "cancelled" in place of "unlisted", which they can't read. The reason beside it stays exact. Accept, counter and send aren't touched.
- **Checked with the live app's own source** (`54de579`): nine situations at two times. For automatic offers it agrees with the server in all 18.
- **Not fixable from the server:** offers settled by hand carry nothing that app reads, so it still shows Accept on a closed one. The server answers 409 with the reason.
- **Rollout:** `hosting/README.md` now switches the Worker and the site in one step, and requires every open copy to be refreshed before the pilot.

## Still open, as you noted

Someone must be named to watch for cancellations and clear marks. Real phones, real rosters, real results and D1 under simultaneous load are untested.
