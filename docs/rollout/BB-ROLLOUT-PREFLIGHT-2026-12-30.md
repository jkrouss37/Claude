# Buddy Bets rollout: preflight and rollback check

December 30, 2026, 1:24 PM ET. **Read-only. Nothing deployed, migrated or changed in production.** Rehearsals used local copies.

**Recommendation: GO for the release, once Jordan approves. HOLD the pilot until the items under "Before the pilot" are done.**

## Candidate

| Check | Result |
|---|---|
| Source | `add986faf1a5b56c1c95dc5d3614fc0f65384ca8`, still the head of `buddy-bets-audit-fixes` |
| Worker | `234fc6400191377e5693ea27c5e7f177f36f333178c02129b464ab265197a57e`, matches the signoff. Rebuilt from source: identical |
| Site | `app-BNRMFHYM.js`. Rebuilt from source: identical. Tree `65bfd3a1404f98258d8ae30f3463846f022790e9` |
| Site changes from live | `app-*.js`, `index.html` and `sw.js` (plus the offline copy, which isn't served) |
| Unit and API tests | 260 of 260 |
| Audit tests | 11 of 11 (5, 4 and 2) |
| Browser checks | 47 of 47 |
| Type check, lint, build | Clean |

All run today from a clean checkout of the exact commit.

## Production now

| | |
|---|---|
| Worker | `8744d6f7-b381-4aa5-b353-95c5c14cf1f3`, 100% of traffic. Code SHA-256 `a28aabbb…0387`, identical to `buddy-bets/release/worker.js` |
| Site | `bc0887a0fe4bcd47dd8d2cb33df8f95f3be358f1`, `app-WGKEVS2F.js` |
| Flags | `sharing,sleeper,leagues,counter,funnel,scoring`. Push is off, and there are no secrets |
| Other settings | `STATS_URL` set to the `buddy-bets-stats` branch. Compatibility date 2026-12-01. Cron `*/5 * * * *` |
| Database | `b19bdd39-6c5a-49bc-9c61-6f61e1d8bae8`, 24 tables, quick check ok |
| Migrations | 001 and 002 applied. **003 and 004 not applied** |
| Accounts, challenges, leagues | 0, 0, 0 |
| Games | 79: 47 final, 32 scheduled, none with rosters yet |
| Worker errors in the last 4.5 hours | 0 of 52 runs. CPU: median 7.7 ms, slowest 1% 25.6 ms |
| Stats workflow | `main` at `e87cc41`, reading `buddy-bets-roadmap` at `54de579`. Last stats 8:17 AM ET |

Matches the values in the handoff. Moving `buddy-bets-roadmap` to the candidate is a plain fast-forward.

## Rollback points

| | |
|---|---|
| Worker and site together | Version `8744d6f7-b381-4aa5-b353-95c5c14cf1f3`. The version includes its own `SITE`, `FLAGS` and `STATS_URL`, so one action restores all of them |
| Workflow | `main` at `e87cc41` |
| Stats script | `buddy-bets-roadmap` at `54de579` |
| Database bookmark | `00000048-00000000-00005151-634f36caf59d292daa26734fe1f69c87`. **Taken again just before the migrations** |

## Rollback plan, checked

Rehearsed locally with the exact old and new Workers and 79 real game files: upgrade, new Worker, back to old, forward to new, back to old again. Each time stats reading, sync, send and accept worked, no challenge was lost, and the backfills ran again safely.

1. **Redeploy version `8744d6f7…` at 100%.** Restores the Worker and the site together. No upload needed.
2. **Put the workflow on `main` back to `e87cc41`'s version**, if step 6 of the release was done. **This wasn't in the README.** The old Worker answers 404 to `/api/health`, so the new alarm would fail on every run. Stats would still publish, because the check comes last.
3. Leave `buddy-bets-roadmap` alone. The old Worker reads the new files.
4. Leave the new columns. Never run the `_down` files in production.
5. Reload open pages. Confirm the version, `app-WGKEVS2F.js`, a stats read and no errors.
6. Restore the database only for real damage and only with Jordan's approval. It erases everything since the bookmark. Bookmarks last 7 days.

**If only automatic scoring is wrong:** remove `scoring` from `FLAGS` and keep the new Worker. People can still agree results by hand. Going back to the old Worker would also bring back the bugs the audit found.

Not rehearsed: the real Cloudflare redeploy and database restore, since both change production. The version is still listed and its settings were read back.

## Release steps, after approval

About 90 minutes, most of it waiting for rosters.

1. Fast-forward `buddy-bets-roadmap` to `add986f`. Run the stats job once. Wait about an hour. **Stop unless** all 32 scheduled games have rosters.
2. Recheck this page's values, take a new bookmark, then run 003 and 004 once each. **Stop unless** the 4 columns exist and the row counts match.
3. Push the site build to `buddy-bets-site`.
4. Upload the new Worker **as a version that isn't live yet**, with the new `SITE` and everything else the same. **Stop unless** its hash is `234fc640…a57e` and its settings are right. Then switch it to 100%.
5. Rerun the two backfills. **Stop unless** health says `ok: true` and `noRosters: 0`, and the page loads `app-BNRMFHYM.js`.
6. Replace the workflow on `main`. Run it once and confirm the alarm step passes.
7. Report "deployed, pending live validation".

**Getting the Worker there unchanged.** The connection here can't upload a file. To avoid retyping 127 KB, step 4 uses a small temporary Worker and a temporary database, both separate from Buddy Bets. The temporary Worker copies the file from the pinned commit, the hash is checked, and both are deleted right after. Approving the release covers these two temporary items.

## Before the pilot

- **Someone to watch game statuses.** Not assigned. They mark postponed, suspended and cancelled games in `game-status.json` and clear the marks.
- **Two iPhones** and the people using them.
- **Refresh.** There are no accounts, so only Jordan's own open copies matter.

## Known risks

- **The timer hasn't yet run on its own.** Its first run was due at 1:17 PM ET and hadn't started at 1:24. GitHub often starts these late. If it never does, stats need a manual run, so confirm one automatic run before inviting anyone.
- **CPU.** The slowest runs are above the free plan's 10 ms guideline. None has failed. If any does, lower the number of games read per run.
- **Next kickoff** is Ravens at Bengals, Thursday 8:15 PM ET. Releasing today leaves a day to test. Thursday evening isn't a good time to release.
- Not tested: real phones, real rosters, real results, push, and the real database under simultaneous use.
