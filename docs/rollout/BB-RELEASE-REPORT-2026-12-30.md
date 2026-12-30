# Buddy Bets release report

**Status: deployed, pending live validation. Decision: HOLD the pilot until the items at the end are done.** Not production-certified. For read-only verification.

| | |
|---|---|
| Approved by Jordan | December 30, 2026, 1:43 PM ET |
| Live since | 2:47:06 PM ET, deployment `f5164376-8d13-4ecd-b40a-1b2ddc36a51a` |
| Source | `add986faf1a5b56c1c95dc5d3614fc0f65384ca8` |
| Worker | `71e5067b-34c6-4213-b93a-cc59aa3d7402`, 100%. SHA-256 read back from Cloudflare: `234fc6400191377e5693ea27c5e7f177f36f333178c02129b464ab265197a57e` |
| Site | `01aae9a22eda126478e0e27394ab3732fc8b80d7`, tree `65bfd3a1404f98258d8ae30f3463846f022790e9` (same as the candidate's build), `app-BNRMFHYM.js` |
| Flags | `sharing,sleeper,leagues,counter,funnel,scoring`, unchanged. Push is off |
| Cron | `*/5 * * * *`, unchanged |
| Migrations | 003 and 004 applied once, 2:46 PM ET. 79 of 79 games kept, 47 marked as begun, quick check ok |
| Backfills | Rerun 2:53 PM ET. Same 47 games, no results to mark |
| Stats script | `buddy-bets-roadmap` at `add986f`, fast-forward |
| Workflow | `main` at `71ac592`, with the alarm. Run 52827977986 passed every step |
| Health | `ok: true`, `noRosters: 0`, nothing failing, nothing waiting (2:54 PM ET, from the workflow's own check) |
| Worker errors since release | 0 of 7 runs. CPU: median 2.7 ms, slowest 17.0 ms |
| Accounts and challenges | 0 and 0 |

At 3:05 PM ET the new Worker had read the 2:54 PM stats list on its own schedule, with no failures.

## To go back

| | |
|---|---|
| Worker and site | `8744d6f7-b381-4aa5-b353-95c5c14cf1f3` (site `bc0887a`) |
| Workflow | `e87cc41` |
| Database, only for real damage and with approval | `0000005c-0000000c-00005151-8fdfdd54ff0830e12e754ba0bb116304`, taken 2:46 PM ET, just before the migrations |

Steps are in `BB-ROLLOUT-PREFLIGHT-2026-12-30.md`. No stop condition came up.

The temporary Worker and database, both named `bb-release-tmp`, are deleted.

## Tests

- Before release, on the exact commit: 260 of 260 unit and API, 11 of 11 audit, 47 of 47 browser.
- Live: health, versions, hashes, settings, database counts, a stats run, and the new file name in the live `sw.js`.
- **NOT RUN live:** sign-up, linking, challenges, results, or any screen. That needs the two phones.

## Before the pilot

1. **The stats timer still hasn't started by itself.** Its first slot, 1:17 PM ET, passed with no run by 3:05 PM. All three runs so far were started by hand. The next slot is 4:17 AM ET Thursday.
2. **Someone to watch game statuses:** not assigned.
3. **Two iPhones** for the closed test, with every old copy of the app reopened first.

If the timer never starts, stats don't update and the alarm doesn't fire either, because the alarm is part of the same job.
