# Buddy Bets | Phase 2 — Game day, matchup quality and beta

## Assignment for Claude

Continue from the newest editable Buddy Bets source after the corresponding tickets in [BUDDY-BETS-NEXT.md](../roadmap/BUDDY-BETS-NEXT.md) are complete. Build the releases below in order of dependency. Keep the existing sports identity, one-hand mobile layout, virtual-point competition, linking, data and accepted challenge history. Work through the runnable parts without pausing for routine decisions. Use the included prototype and tested reference logic as starting points. Map their data types to the existing app rather than adding a parallel store.

### What was verified on December 29, 2026

The published site branch still pointed to eb04b601c73db73cf990229756cc3e3ab849d86d (Sort rosters by projected fantasy points). Cloudflare reported a newer deployment at 11:35 PM Eastern, version 7a2e087a-5726-48c9-a11d-404fe66ce92d. The inspected production database contained the original account/link/bet schema and the Worker had no configured cron triggers. That evidence does not confirm completion of BB-01 through BB-09. A newer deployment may also contain unpublished work. Do not replace it with an older branch.

## Milestones and tickets

| Release | Ticket | Dependency | User benefit |
|---|---|---|---|
| V2.1 | BB-10 | BB-01–09 review | Reliable beta baseline and fast onboarding |
| V2.1 | BB-11 | BB-01–05 | One game-day home for everything needing attention |
| V2.2 | BB-12 | BB-01–04 | More interesting suggestions with fewer taps |
| V2.2 | BB-13 | Existing shared challenges + BB-03 | Negotiate a custom line without starting over |
| V2.3 | BB-14 | BB-03–04 | Understand, trust and replay odds and results |
| V2.3 | BB-15 | BB-08–09 | Weekly league recap and rivalry history |
| V2.4 | BB-16 | BB-10–15 + pilot | Private beta, season rollover and public launch decision |

### BB-10 | Reconcile the baseline and improve first use

1. Record the actual editable source commit, deployed version, migration level and feature flags. For each BB-01–09 ticket label it implemented and tested, implemented with gaps, blocked or pending. Review existing reports, run targeted tests and fix only critical gaps. Advance independent work when an external provider remains blocked.
2. Make the first session easy. After claiming a username, provide a choice to import a roster, link with a buddy or try the clearly labeled sample experience. If a buddy invite opened the app, preserve the invite through recovery and return to the intended pairing. Resume unsent drafts after every required setup step. On successful link, offer mutually consented team sharing using the previous roadmap.
3. Show install and alerts guidance only at useful points. Keep web mode fully usable. Offer the existing username recovery route and a compact account/help entry. Keep raw screenshots private and show the actual consent scope of shared rosters.
4. Verify a safe source checkout or source archive is recoverable. Include migrations, tests, build and deploy instructions and dependencies. Keep generated site artifacts separate. Never hand-edit the hashed JS bundles.

Acceptance: two new accounts get from an invite to their first challenge without repeating roster entry. A returning user resumes after recovery, refresh and offline reconnection. Track median elapsed time and blocking steps in tests. Target less than 90 seconds after both rosters exist, no broken drafts and no forced installation.

### BB-11 | Game Day home

Implement the attached Game Day reference inside the existing design system. Make Home a clear mobile navigation destination while retaining quick access to Matchups, Builder, Challenges and Buddies. Keep all existing routes reachable. First-use onboarding takes priority over an empty dashboard.

- At the top show actual season/week, next kickoff when available, active count, incoming requests and a short action list. Sort incoming offers needing a decision ahead of passive updates. Show a challenge's expiry time if relevant.
- Show In play with actual player totals, line, side, adjusted margin, game status, last update and freshness. Clicking opens the existing challenge detail. Do not fabricate a clock, live score, alert, unread count or opponent record. If live data is unavailable, show scheduled or awaiting stats with the corresponding last-known timestamp.
- Show linked buddies with fresh shared-team availability, then personalized suggested matchups from eligible players. Add a one-tap route into the existing line editor with a chosen buddy. If a shared roster is missing, take the user to the relevant permission/import action.
- Recent results distinguish provisional, final, corrected and void. Show both actual totals and the signed adjustment. A tap opens the current result and prior revisions. Include a See all action.
- Keep the season record and points synchronized with the effective ledger. Exclude local demo data from real social counts and standings. Do not double-count revisions or sum a recipient's prior settled result twice.
- Use the reference selectors in game-day-model.mjs as pure derivations of the existing authenticated data. Convert canonical domain fields at the boundary. Never serve a buddy's private records to another user. Use the UI's existing inbox and sync services. Add skeleton, empty, partial, offline and unsupported-feed states.

Acceptance: open a home with two waiting offers, an active 2v1, a scheduled game, a corrected result and a stale result. All links open the right existing page. Revoke a shared team and refresh, and the affected suggestion disappears while accepted terms remain. A 320px screen fits all actions without horizontal scrolling. A no-link user sees a useful next action.

### BB-12 | Better suggestions and quick challenge

The app's unique strength is custom friend-vs-friend player lines. Build on that.

- Add Quick challenge from Home and each buddy. Preselect the approved roster pair and preferred supported scoring. Show 3–5 diverse suggestions, with eligible players from each side, fair line, estimated win chances, stat unit, week, data confidence and a short explanation of eligibility. Rotate types between 1v1, 2v1, 1v2, fantasy points, yards and TDs as supported by the existing engine.
- Exclude ineligible or already locked players. Mark missing projections instead of treating them as zero. Avoid duplicate reversed pairings, repeated pick combinations and overlapping offers to the same buddy. Allow the full existing filters for more control.
- Prefer well-supported estimates close to balanced at the suggested line, then matchup diversity. Keep preferences transparent with explicit filters and saved favorites. Do not rank by predicted engagement or intensity of play.
- Add favorite stat type and reusable matchup template. A template stores only choices and restrictions. Re-resolve current IDs, eligibility, roster permissions, scoring, time and prices on each use. It must never automatically send an offer.
- Use the existing line editor for arbitrary supported decimal lines, plus fair reset, both signs and the usual side picker. Never change or simplify the odds engine during this ticket. Confirm recipient, player IDs, signed line, win rule, kickoffs and virtual points before submission. Preserve exact odds provenance and term snapshot.

Acceptance: stale data, same-player options, 2v1, 1v2, roster revocation, unrelated buddy, same-game correlation, late kickoff and ambiguous player IDs. No duplicate suggestions in the top list. Route from Quick challenge through review in three or fewer taps once the pairing exists. A copied template never opens an old offer or stale line as current.

### BB-13 | Challenge counteroffers

Today a custom line is a core interaction. Let both sides agree to a different line without rebuilding the challenge.

- Incoming open offer shows Accept, Decline and Counter. Counter opens the existing line editor on a new proposed version. For the first version allow only the signed line and optional virtual-point amount to change. Keep players, scoring, week and recipient fixed.
- Display original versus proposed line, exact winning condition and estimated price for both. The server recalculates or validates comparable odds provenance. Require explicit Send counteroffer. The proposer must wait for the other side's acceptance. The other person may accept, decline or counter again. Bound spam, preserve a chronological version history and never imply silent acceptance.
- Server-side mutation checks current offer revision, participant identities, current pending action, active relationship, earliest participating kickoff, valid stat/line range and point policy. A concurrent accept or counter gets a conflict and reloads. Reject changes to accepted or finished offers. Keep a withdrawn version in the audit history but never count it as a played result. Retry is idempotent.
- Notify through BB-05 only after the mutation succeeds. Clear stale incoming-action entries. Keep local-only challenges functional without network counteroffers.

Acceptance: A sends +29.5, B counters +34.5, both see the proposed version, A accepts, final immutable terms reflect +34.5 once. Replaying the original accept, late kickoff, simultaneous accept/counter, duplicate retries, unlink and offline failures never produce two accepted challenges. Tests in game-day-model.test.mjs cover the proposed local state rules. Production authorization and transaction tests are additionally required.

### BB-14 | Price transparency and evaluation

- Add a compact “How this was priced” disclosure to the existing editor and a result receipt. Show estimate timestamp, input source/version, estimated distribution, assumptions/confidence, quote anchor if used, and clear push probability. Show which sources are missing. A selected price is frozen with the challenge for later comparison.
- Build a reproducible historical replay with point-in-time inputs available before each game. Do not train or tune on the evaluated weeks. Evaluate ordinary 1v1, multi-player, correlated same-game, receiving/rushing/passing, fantasy points and TD markets separately. Use rolling seasons/weeks and held-out data. Distinguish sample size limitations, games with missing inputs, pushes and voids.
- Record A win, B win and push as three mutually exclusive probabilities. Report Brier score, log loss, outcome frequency by predicted probability bands, group sizes and baseline comparisons. If the app outputs conditional win prices after removing pushes, evaluate those separately on non-push outcomes. Do not label a small sample calibrated or imply sportsbook equivalence.
- Compare the existing model against a simple recent-history baseline and prior release on the same frozen fixtures. Demonstrate no degradation in core market groups before changing the engine. Report observed failures and no-overtime/availability rules explicitly. If no adequate historical pregame snapshots exist, start recording them with provenance now and call historical reconstruction exploratory.
- If quotes are available via a permitted provider, keep their timestamps, source and historical availability clear. If a feed or permission is unavailable, preserve existing manual quote entry and projection-only mode. Keep provider procurement separate from development.

Acceptance: replay deterministic seeds, sign reversal, +34 versus +34.5, no-push market, stale quote, correlation, mismatched markets, incomplete rows and held-out weeks. Export a calibration report with fixtures, code version, date and sample size. No production model adjustment solely to make the demo look balanced.

### BB-15 | Weekly wrap-up and rivalry pages

Extend the league and rivalry foundations from BB-08–09. Reuse official standings from the effective ledger.

- Create a league Week recap showing featured outcomes, standings movement, best-performing raw stat line, and close finishes measured in the same units within each market. Show new personal records and streaks derived from final eligible results. Label provisional results and update recaps after corrections.
- Add a Rivalry detail for each linked buddy with season-to-date W–L–P, last five, points trend, past challenge details and a Rematch action. Rematch generates a new draft using current eligibility and consent. If opponents have unlinked, apply existing history permissions.
- Add an optional shareable virtual-points result card with no account secrets, raw roster, private group name or unrelated user data. Preview and confirm the content before sharing. Do not send a group digest automatically without the recipient's opt-in.
- Keep league metrics based on final results and distinguish casual challenges. Follow existing season tie rules. Derive movement from actual weekly snapshots and recompute on material corrections.

Acceptance: six-week league replay with a corrected winner, postponed game, push, bye, membership change, deleted account, new season and a casual challenge. Confirm the corrected recap matches final standings on both accounts.

### BB-16 | Beta readiness and season rollover

- Keep the prior roadmap's permission model, security checks, recovery and data export. Verify backup restore, old client compatibility, offline cache invalidation, per-user authorization, revocation, account deletion, safe retry and automatic rollback plan for each enabled feature. Review dependency updates and minimize retained private data.
- Test original and newly introduced functionality on two iPhones with the installed web app where possible, plus a desktop browser. Verify supported notifications and clearly state hardware not available. Test reload, network interruption, sign reversal, duplicate offers and correction flow. No staging accounts or demo records may leak into real standings.
- Support upcoming-season discovery and off-season empty states. Archive historical seasons and show read-only recaps. Ask users to confirm their new-season roster. Never carry old players, weeks, prices or grants across different leagues automatically.
- Instrument a privacy-minimized funnel: roster added → buddy linked → sharing accepted → first suggestion viewed → challenge accepted → result viewed. Record anonymous completion count and duration, provider freshness, error rates, delayed settlements and duplicate outcomes. Avoid logging credentials, player selections tied to identity, screenshots or message contents.
- Run a small invitation-only pilot of five to ten volunteer users over at least one applicable game slate or a clearly labeled historical replay during the off-season. Collect reports on the steps where they get stuck and reliability. No external outreach or push sends on Jordan's behalf. Triage blockers before new features.
- Release readiness targets for the pilot: no unauthorized access or incorrect duplicate awards, at least 80% of pairs with usable rosters complete their first challenge within two minutes, at least 95% of eligible final-data replays settle correctly without manual intervention, and no unhandled critical app errors. Report denominators and actual results. These are pilot targets, not current performance or evidence.
- Prepare a concise launch checklist, rollback command, version manifest and outstanding bugs with severity. Keep payment features, public matchmaking, other sports and a new redesign outside this phase. Reassess them only after evidence that the private NFL experience works.

## Reference files in this directory

- game-day-reference.html — self-contained interactive visual study with fictional data. Demonstrates Home, filter navigation, detail, quick-challenge draft and a counteroffer. No live APIs or sends.
- game-day-model.mjs — framework-independent pure selectors, suggestion ranking, counteroffer eligibility and probabilistic evaluation logic. Normalize actual domain records before reuse. This is tested reference code, not a deployed replacement for the backend or pricing engine.
- game-day-model.test.mjs — run with `node --test game-day-model.test.mjs`. Supplement with integration, authorization, accessibility and two-device tests in the real source tree.

## Execution and handback

Complete BB-10, then ship one coherent BB-11 vertical slice. Continue through BB-12/13 and BB-14/15 where dependencies are available. Finish BB-16 preparation and produce evidence before proposing broader rollout. Record one reviewable commit per ticket, source branch and corresponding build. Keep genuinely blocked provider or hardware QA work visible, finish independent implementation and do not loop on the same unresolved dependency. Do not deploy to production without Jordan's authorization.
