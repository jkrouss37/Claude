# BB-AUDIT-01 to 05: completion report

For independent verification. **Nothing here is deployed.** The live site is still site commit `bc0887a` and Worker `8744d6f7`, with scoring on.

## References

| | |
|---|---|
| Branch | `buddy-bets-audit-fixes`, from the audited commit `54de579` |
| Tests failing before the fix | `1f9c885` adds your five tests to the audited source, unchanged: 0 pass, 5 fail |
| The fix | `989c1671372cc061d1e363cf6d309fcf7adc05d2` |
| Built site | `buddy-bets/build` (`app-QC63LIKL.js`, `app-CHT2MCQE.css`) |
| Built Worker | `buddy-bets/release-candidate/worker.js`, SHA-256 `918d0861800804278073630f78333ec20de2c4625c654d8cfcf29133361d6dcc` |
| Live Worker, for comparison | `buddy-bets/release/worker.js` |

The five fixes share files, so they are one commit rather than five.

## Results

| Check | Result |
|---|---|
| Your five tests, unchanged | 5 of 5 pass |
| All unit and API tests, including yours | 195 of 195 pass on Node 22.24, from a clean copy |
| Browser checks at eight screen sizes | 46 of 46 pass, including two-person linking and an upgrade from the live app |
| Type check and lint | Clean, 60 files |
| Odds engine | No changes. Prices match the saved baseline exactly |
| Most database queries in a stats run | 35 of the 50 allowed, with a failing file and 7 challenges to settle |
| Old Worker on the new database | Works, so rolling back is safe |

Run from `buddy-bets/`:

```
node --test --test-reporter=spec tests/independent-repro.test.ts
node --test --test-reporter=spec tests/integrity.test.ts tests/paging.test.ts
node --test tests/*.test.ts
```

`paging.test.ts` and one older test need React installed.

## What changed

### BB-AUDIT-01: a final result stays final
- **Before:** final A, 100 to 90. After late files of 100 to 101 and 100 to 102, the result became B with nobody agreeing.
- **After:** it stays A and in the standings. The newest numbers are only a suggestion until both people confirm.
- `autos.finalized` is set once and never cleared. It is separate from what's on screen and from the correction deadline.
- `autos.seq` goes up with every new file or agreement. Grading that started earlier writes nothing and runs again.
- Tested: identical and distinct late files, cancelled, missing and recovered games, an agreed change, both people's views, the ledger, league standings, inbox, two races, and results finalized by the old Worker. Corrections before the deadline still apply themselves.

### BB-AUDIT-02: the kickoff lock doesn't depend on automatic scoring
- **Before:** a finished game sent and accepted, HTTP 200.
- **After:** HTTP 409 for sending, countering and accepting, with the same reason for both people.
- `hosting/kickoff.js` finds each player's game from his team, the app's list and, once stats are in, his name. The app's list can add games to check but can't remove one. The earliest kickoff on the current schedule decides.
- **Rules for you to review:**
  - A postponed game hasn't started. A suspended one has. A cancelled one can't be used.
  - A player who can't be matched to a game closes with the first kickoff of that week.
  - A week with no schedule stays open, unless a later week has begun or its season is over.
- Hand settling still works for future games, weeks that aren't loaded and stats the feed doesn't have.

### BB-AUDIT-03: only complete, valid results are recorded
- **Before:** empty lines settled a challenge with outcome "unknown", and it disappeared for both people.
- **After:** HTTP 400 when proposed and HTTP 409 when confirmed. Nothing changes.
- Results are checked against the agreed terms, both when entered and when confirmed. Extra players, stats or fields are refused. New challenges must also be complete.
- An unusable result from before shows as accepted and still needing one. Nothing is made up. The live database has none.

### BB-AUDIT-04: the whole history arrives
- **Before:** 500 of 501, and the missing one was erased from the phone.
- **After:** pages of 200, in order of change time and then id. A challenge that changes during paging comes round again, so none is skipped.
- The app removes nothing and doesn't move its place until every page is in. A failed page carries on from where it stopped.
- Your test passes unchanged because apps from before paging get up to 2,000 in one reply. Beyond that, an old app must update.

### BB-AUDIT-05: one bad file can't hold up the rest
- **Before:** one failing file, and no others loaded in six runs.
- **After:** each game loads on its own. Failures wait 5 minutes, then longer, up to 2 hours, and go behind games not yet tried.
- A failed look never counts toward making a result final.
- `POST /api/health` reports failing files, waiting games and stale lists, with no personal data. The updated stats job example fails when something is stuck, and GitHub emails the owner.

## Found and fixed along the way

- Changes made after a slow stats download carried an earlier time, so a phone that had just synced could miss them.
- One unreadable challenge could stop grading for every other.
- A final result under review dropped out of league standings.

## Older tests I changed

- `social-api.test.ts` sent empty challenges and results like `{x: 1}`. It now uses complete ones and also checks that nonsense is refused.
- `remote.test.ts` expected an unusable settled result to vanish. It now expects the accepted challenge to stay.
- `roadmap.test.ts`: the wording of one message, and five minutes between retries.
- The alerts browser check sent a challenge on games already played. It now starts from a fresh week.

## Limits

- Tests use Node's SQLite in place of Cloudflare D1. Real D1 under simultaneous load isn't tested.
- A manual challenge can still be sent mid-week if a player's team is wrong, his game is under way and its stats aren't in yet. Once stats arrive, his name is matched.
- A player with the same name and position as someone who has already played that week could be refused by mistake.
- About 2,000 challenges on one phone comes close to browser storage limits. The app warns, and the server keeps everything.
- No real phones, accounts, push alerts or Sleeper leagues were used.

## Releasing and going back

Steps are in `hosting/README.md`, "Releasing the audit fixes". One migration, `003_integrity.sql`, adds two columns. Alerts stay off.
