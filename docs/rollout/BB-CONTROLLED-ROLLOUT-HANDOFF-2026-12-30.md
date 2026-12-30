# Buddy Bets — controlled rollout handoff to Claude
December 30, 2026. **Preparation authorized; do not deploy until Jordan explicitly authorizes production release.**

## 1. Release exactly the independently verified candidate
- Source: `jkrouss37/Claude`, `buddy-bets-audit-fixes`, commit `add986faf1a5b56c1c95dc5d3614fc0f65384ca8`. Branch head matched this revision at handoff.
- Worker: `buddy-bets/release-candidate/worker.js`, SHA-256 `234fc6400191377e5693ea27c5e7f177f36f333178c02129b464ab265197a57e`.
- Site: `buddy-bets/build/`, application asset `app-BNRMFHYM.js`. Same build as `38164e5`.
- Read `buddy-bets/hosting/README.md` at the pinned commit, especially Releasing the audit fixes and Going back. Read `buddy-bets/docs/audits/BB-AUDIT-RELEASE-COMPLETION-2026-12-30.md` and handoff branch `docs/audits/BB-AUDIT-RELEASE-SIGNOFF-2026-12-30.md`.
- Independent audit: all 11 original/follow-up/release-edge regressions green; 258/260 full-suite tests passed independently, two could not execute because React was unavailable. Claude reported 260/260, 47 browser checks and clean build/typecheck/lint. Candidate Worker hash verified. No release blockers in audited scope. Real phones, real users, live push and real distributed D1 load are still unverified.
- No feature changes, redesign, pricing changes, account/authentication redesign, new integrations or additional audit expansion in this deployment. If any relevant source, artifact, configuration, or migration differs, show the discrepancy before release; do not silently substitute a different build.

## 2. Preflight — read-only until release approval
[ ] Reconfirm candidate commit and both build artifacts; confirm exact reference and hash against the signoff.
[ ] Re-run normal dependency-complete CI if needed: full unit/API suite, typecheck, lint, build/browser suite and 11 audit regressions. Capture actual outputs.
[ ] Confirm current production Worker, SITE, FLAGS, cron, D1 binding, database schema/migration history, stats workflow and current account/challenge counts. Prior reported values are site `bc0887a`, Worker `8744d6f7`; do not assume unchanged. Do not expose credentials, user identity or records in reports.
[ ] Record current rollback Worker version, SITE commit, stats workflow reference, exact flags and D1 Time Travel bookmark. Verify recovery/rollback procedures and record how to restore config; no destructive down migrations.
[ ] Check status-file owner and designated game-status monitoring person; until assigned, mark as a pilot prerequisite. Current feed is postgame, not licensed live in-game stats.
[ ] Present Jordan with the preflight go/no-go and planned release window. **Wait for explicit production approval.**

## 3. Deployment — after approval only
Follow the pinned README release order. Track timestamps (ET), commands/operation IDs, observed outputs and stop at any failed checkpoint.

1. Update the approved implementation on `buddy-bets-roadmap` to the pinned audited source using the repository's normal integration workflow (no unrelated commits, no force push). Verify the GitHub stats job uses the right script. Run it once to generate roster-bearing stats. Allow time for the old Worker to ingest (README: about one hour). Verify jobs/index/file freshness, hashes, upcoming roster coverage and ingestion progress. Do not run artificial games or upload fake stats to production.
2. Reconfirm backup/rollback bookmark and migration status. Apply `hosting/migrations/003_integrity.sql` then `004_status.sql` **once each**, only if not previously applied. Confirm schema and existing rows are intact. Use the approved SQL rather than independently rewriting migrations.
3. Publish the verified built site to `buddy-bets-site`. Confirm asset `app-BNRMFHYM.js` and build manifest. Activate the verified Worker and set `SITE` to the matching new site commit in the same coordinated change. Preserve other settings/credentials and flags; expected features are sharing, Sleeper, leagues, counter, funnel and scoring if currently authorized. Keep push disabled. No live data provider or Yahoo/ESPN change.
4. Run just the documented `UPDATE` backfill at the end of each migration again as instructed, to reflect updates during transition. Do not rerun ALTER statements.
5. Verify live `POST /api/health` returns `ok: true`, `noRosters: 0`; confirm the stats job and Worker cron are running, due/failed/backlog counts are expected, actual new site serves the expected build and no new runtime errors. If health isn't ready, stop and diagnose rather than inviting users. If no live game has finished, do not claim real-world auto settlement.
6. Replace the approved workflow on `main` with the updated `docs/stats-job.example.yml` (per README) and confirm alarms/next execution; no unrelated workflow modifications. Confirm worker flags / actual deployment version and health again.
7. Require all existing users to refresh tabs or fully relaunch Home Screen app; confirm the new bundle loads. Old cached manual offers can still display an Accept button when closed; server denies them with HTTP 409. Do not start pilot until refreshed.
8. Report status: **deployed, pending live validation**, not production-certified.

## 4. Smoke and two-device closed pilot
Jordan selects two actual iPhones and authorizes test accounts. Use private test challenges only; no financial stakes or unauthorized roster access. No fake feed against production. Do not wipe real data or expose recovery codes.

- Install/open on both phones. New account: unique username, recovery code saved securely by each owner, persistent sign-in. Existing account: recover on second device with username and code; verify shared history, buddies and league records follow account. Unshared local rosters may not sync. Do not add email/password or Apple/Google sign-in during rollout.
- Link buddy via invite, test permission in each direction, verify no sharing until explicitly granted. Import an authorized real Sleeper roster (or manual import if unavailable); roster changes refresh without repeated upload. Verify bench filtering and revoke/unlink correctly on both devices, and outsiders cannot access private rosters.
- Build 1v1 and 2v1 challenges; check adjusted line/odds and frozen terms; send, counter, verify exact accepted terms on both devices. If already-started game is chosen, verify UI/API refuse. Verify decline/cancel and retry without duplicates.
- Live feed only supplies postgame facts. Validate real completed-game resolution across both devices, provisional state, consistent result/ledger/standings; check stat correction behavior when a real correction occurs. Use simulations in staging for repeated late corrections, postponement/suspension/cancellation and malformed stats. Never force them into production.
- Verify manual results require both to agree, and invalid/missing stats never silently become zero. Confirm challenge stays visible, ledger coherent, history sync/recovery, offline and reconnect. Verify league standings, recap, daily UX.
- Confirm inbox notifications for sent/accepted/completed. Push remains off; test separately on real devices after explicit approval.
- Record each check PASS/FAIL/NOT RUN (with observations, device, app commit, redacted screenshots if appropriate) and distinguish real from simulated. Do not claim completeness if no game finished.

After successful two-account testing, ask Jordan before expanding to 5–10 invited pilot users. Keep game-status handling monitored, watch health/queue freshness, and track onboarding-to-first-challenge, correct settlements/eligible completed challenges, and retention. No wrong winners, duplicate ledger entries, unauthorized roster access or disappearing history. Any such incident halts pilot immediately.

## 5. Stop conditions and rollback
- Before activation: unexpected migration state, mismatched hash/build, failing CI, missing roster data, stale/unhealthy stat ingestion, config differences, inability to establish rollback bookmark. Stop and inform Jordan.
- After activation: incorrect or unauthorized settlement, unauthorized roster sharing, repeated severe sync errors, database integrity error, sustained feed backlog, or nonfunctional site. Pause invitations and immediately inform Jordan with exact evidence and state. Follow the approved rollback plan; for an automated-scoring integrity issue evaluate disabling scoring to preserve manual resolution. Roll back Worker and SITE together if needed; leave additive schema in place. Avoid restoring an older DB without explicit approval because it can lose legitimate intervening activity. Never apply destructive down migrations to production.
- Report exact rollback action, time, restored version/health, and residual issues. Do not widen scope or retry a failed migration blindly.

## 6. Claude delivery report to Jordan
Use a concise status table:
- Approval received/date / rollout timestamp
- Source SHA, Worker version and SHA-256, site SHA and JS bundle
- Previous Worker/SITE, rollback bookmark (no secrets)
- Migration status and backfill status
- Feature flags, cron/workflow status, health `ok` / `noRosters`, current backlog and any error
- Tests executed (actual counts), device/user smoke checks, waiting items, known limitations
- Decision: **READY FOR CLOSED PILOT / HOLD / ROLLED BACK**.
- Any stop conditions, actions requiring Jordan's decision, and owner for game-status monitoring.

After deployment, send commit and release report to ChatGPT for a short, read-only verification of deployed versions, configuration and health. No further speculative feature or audit expansion unless a real correctness issue is found.

**Current state: independent audit passed. Preparing release only, pending Jordan's explicit production go-ahead.**