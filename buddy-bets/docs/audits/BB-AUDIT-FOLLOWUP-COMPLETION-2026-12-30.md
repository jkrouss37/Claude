# FOLLOWUP-01 to 04: completion report

For independent verification. **Nothing here is deployed.** The live site is still site commit `bc0887a` and Worker `8744d6f7`, with scoring on.

## References

| | |
|---|---|
| Branch | `buddy-bets-audit-fixes`, continuing from `989c167` |
| Your four tests, failing before the fix | `d3a8fc5` adds them unchanged: 0 pass, 4 fail |
| The fix | the commit after it, "FOLLOWUP-01 to 04" |
| Built site | `buddy-bets/build` (`app-BNRMFHYM.js`, `app-CHT2MCQE.css`) |
| Built Worker | `buddy-bets/release-candidate/worker.js`, SHA-256 `44f0d20eceabfcc6fc9c81665a750eab368b05053cd749577bd909ceb3f92242` |

## Results

| Check | Result |
|---|---|
| Your four follow-up tests, unchanged | 4 of 4 pass |
| Your five original tests, unchanged | 5 of 5 pass |
| All unit and API tests | 254 of 254 pass on Node 22.24 |
| Browser checks | 47 of 47 pass, including the upgrade from the live app and a new postponed-then-suspended check on phone and desktop |
| Type check, lint, build | Clean |
| Odds engine | No changes |
| Most database queries in a stats run | 40 of the 50 allowed |
| Upgrade rehearsal with 79 real game files | Live Worker reads the new files, both migrations run, live Worker keeps working, new Worker takes over |

No existing test was changed. One browser check now reads the refusal reason from where it's shown once, and its made-up seasons include a roster file.

```
node --test --test-reporter=spec tests/followup-audit.test.ts tests/independent-repro.test.ts
node --test --test-reporter=spec tests/followup.test.ts
```

React is no longer needed for the open or closed rules: they moved from `src/ui/Progress.tsx` to `src/domain/remote.ts`, and the tests use the same functions as the screens.

## One policy

`gates` in `hosting/kickoff.js` answers for send, counter, accept and sync, with flags on or off.

| Game | Open offer | Already accepted |
|---|---|---|
| Postponed | Stays open. If its kickoff changes, the new time closes it. New offers on it are settled by hand | Review, then settles itself from full final stats |
| Suspended | Refused, even beside a later game | Same |
| Cancelled | Refused | Review. Void it or agree a result. Never zero |
| Gone from the schedule | Refused until it's back | Review, same as above |
| Player not matched | Closes with the week's first game. Refused after it | Settled by hand |
| Week not loaded | Refused if it's this week or earlier, or a later week has begun. Coming weeks stay open by hand | Settled by hand |

A game that has been live, suspended or final counts as started for good. A later "postponed" or a resume time doesn't reopen it.

## What changed

### FOLLOWUP-01: the app can't say who a player is
- Game files now carry both teams' rosters from nflverse. The server places a player by name and position on that list.
- The app's game, and the team written on the challenge, only add games to check. Neither proves anything.
- With two players of the same name, the team picks one. If it doesn't, both games count.
- A challenge settles itself only if the league id, name, position and game agree with the roster.
- A week without rosters uses the player's latest stats, and failing those the written team. `health` counts such games as `noRosters`. **This is the weakest case.** The release order loads rosters first so it shouldn't occur.

### FOLLOWUP-02: games checked at send are checked again
- Counter and accept recheck every game kept at send, for manual and automatic offers, at its current time.
- When a game changes, open offers it affects are sent out again on the next sync.

### FOLLOWUP-03: screens and server agree
- Sync carries `gate: { open, why, note }`. The app shows the server's own reason, and a closed offer can still be declined.
- The app that's live today doesn't know `gate`, so `closes` and `track` are set to help it. **Corrected in `BB-AUDIT-RELEASE-COMPLETION-2026-12-30.md`: this wasn't enough for the live app.** A postponed offer there says it's settled by hand until the app updates.
- Tested: 32 combinations of eight situations, manual or automatic, with or without a later game. In each, send, counter, accept, the new app and a later version of the old app agree. That wasn't the live app, so it didn't prove what I said it did.
- Closed offers no longer count as "your move".

### FOLLOWUP-04: a suspended later game counts
- One definition of "begun" is used everywhere.
- I also took your pilot advice on missing weeks, as in the table. A server with no schedule at all is unchanged.

## The nflverse limit

- **Confirmed:** no status column. A cancelled game is removed: 2022 week 17, Buffalo at Cincinnati, isn't in the real file.
- **Owner's list:** `hosting/game-status.json` marks a game postponed, suspended or cancelled, with a source. It wins over a score until removed, and a mistake stops the job without changing anything.
- **Vanished games** become "off the schedule" and offers on them are refused.
- **Alarms:** `health` lists games with no score a day after kickoff and games that vanished.
- **On screen:** a game past its kickoff says "No update since kickoff", not "Not started".

Still true: there's no live status. Between a suspension and the owner marking it, the game counts as started, because its kickoff has passed. The gap that matters is a cancellation or a new time announced before kickoff: until it's marked or nflverse changes, offers follow the old kickoff.

## Limits

- Node's SQLite stands in for Cloudflare D1. Real simultaneous load isn't tested.
- Special statuses are tested through the real job script and the Worker with made-up games. No real game has had one since this was built.
- A player signed today is unmatched until nflverse's roster file has him.
- A wrong "suspended" mark on a game can't be undone for new offers on it.
- No real phones, accounts or push alerts were used.

## Releasing and going back

Steps are in `hosting/README.md`. There's a second migration, `004_status.sql`, and rosters are loaded before the Worker changes. Alerts stay off.
