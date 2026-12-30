# Buddy Bets | From linked buddies to private leagues

## Claude assignment

Build the five releases below in order, with one reviewable change per ticket. Start by implementing BB-01 and BB-02 together as a working two-person experience. Continue through independent tickets without waiting for routine design decisions. If an external provider, key or permission is unavailable, finish the adapter, realistic replay tests and fallback, leave that integration off, record the exact dependency and move on. Never describe simulated or staging behavior as live. Keep production deployments, paid subscriptions, live notifications and irreversible migrations separate from this assignment.

**First milestone** — Jordan uploads a lineup once. Sam does the same. They link, each chooses a team and approves sharing, then both see the same eligible players in Suggested. Sam substitutes a starter. Jordan sees the change without another upload. Their previously accepted +34.5 challenge stays unchanged.

### Baseline and working rules

- Reference build [buddy-bets-site at eb04b60](https://github.com/jkrouss37/Claude/tree/eb04b601c73db73cf990229756cc3e3ab849d86d) loads app-7MECT5OY.js. This plan lives in buddy-bets-ui-handoff, an older design branch. Start the implementation from the newest editable source matching or superseding the deployed React app and Cloudflare Worker/D1 backend. Record branch, SHA, build command and migration location. Locate source in the Claude workspace and deployment history. Do not edit generated bundles or merge an old site snapshot over newer work. If source is unavailable, deliver independent modules, migration proposals and runnable tests, clearly identifying what still needs integration.
- Preserve the existing username/recovery flow, #join- invite routing, buddy links, local screenshot OCR, manual entry, exports, demo, PWA, calculator, pricing engine, drafts and shared challenge history. Keep virtual points only. Retain the cobalt/orange design, readable score rows, and mobile controls.
- Reuse the existing POST ./api/ convention, authenticated identity, sync cursor, send and revision-checked act operations. The observed client refreshes while visible about once per minute and on focus. Add server-side work for events that must occur when both phones are closed. Proposed names below are logical contracts. Map them onto actual source before adding tables or endpoints.
- Use stable account, player, team, game and challenge IDs. Key football data by sport, season, season type and week. Never match an ambiguous player by name alone. Keep server timestamps in UTC and show local time. Store scoring rules, stat units, precision, eligibility, line, parties, player IDs, point award, start lock and tie/void policy with the challenge. Separate mutable suggestions from frozen terms.
- Extend the existing data model incrementally. Add revision checks, mutation IDs for retry safety, unique constraints and sync deletion records. Commit each state change with its corresponding event atomically. A retry must never double-send, double-award, or overwrite a newer revision. Use feature switches for sharing, scoring, push, each provider and groups. Keep old clients and historical records readable.
- Before adding features, test two disposable users linking, sending, accepting, settling and correcting through the existing service. Preserve the manual flow where automation cannot work. Keep real users and production data out of test fixtures.

## 1 · Share a team once

### BB-01 | Consent and permissions

**Entry points** — After linking, show “Share a team with Sam?” if a team exists. Otherwise offer “Add my team” and “Later.” Add Manage sharing under each buddy and each owned roster. Linking alone grants zero roster access. Existing accounts start private.

**Consent screen** — Pick the team, preview the exact shared fields and choose Starters only (default) or Include bench. Show “Sam will see your team name, selected players, lineup slots and future lineup changes until you stop sharing.” Actions are Share with Sam and Keep private. Do not preselect every friend or forward data to a group. A second roster or a new buddy requires its own grant.

**Data** — Keep raw images, pasted text, OCR output, notes, private projections, credentials and unrelated league members on the owner’s side. Send only approved normalized fields plus football identifiers, status, revision and freshness. Derive projections independently through the existing engine. Update every “rosters stay on this device” message before enabling sharing. Explain server storage, retention and revocation in setup, settings and recovery.

**Suggested records** — roster_share(owner_id, buddy_id, roster_id, scope, grant_revision, active, updated_at), roster_snapshot(owner_id, roster_id, revision, season, week, players, updated_at). Require an active buddy relationship and the correct directional grant on every server read and write. Restrict returned fields by viewer. A starters-only grant must never download bench data. Exclude borrowed and demo rosters from re-sharing.

**Operations** — share_set, share_stop, roster_publish, roster_request and incremental sync. Derive owner from the session. Treat the two directions independently. A may share with B without granting A access to B. Once both have opted in, each account can see the pairing automatically. If only one has shared, the recipient may compare with their own local team, while the other sees “Waiting for Sam to share” and an optional request. Decline or ignore must be possible. Deduplicate requests.

### BB-02 | Suggested matchups and updates

- In Buddies, show Share my team, Request team, Waiting, Compare teams or Manage sharing according to actual access. Tap Compare teams to open Matchups with the buddy selected as recipient. In the opponent picker, group Shared by buddies separately from local teams. Remember the last valid team per buddy. If multiple teams are available, ask once. Never overwrite a local roster with a similarly named shared one.
- On save, lineup edit or provider refresh, publish a new revision only if approved fields changed. Sync on app open, focus, reconnect and the current refresh interval. Show last updated, pending offline edits and a refresh action. Recheck the grant revision before replaying queued work. Older snapshots cannot resurrect revoked access. Resolve conflicting owner edits explicitly.
- Recompute Suggested, Yards, Points, TDs and combined sides using existing pricing. No bench exposure outside the grant. Resolve scoring differences with a visible choice of Full PPR, Half PPR, Standard or supported custom rules. Show unavailable matchup reasons for missing projections. Keep the active editor stable and flag changed inputs for review. Never silently reprice an offer. Lock accepted terms even after a trade or unlink.
- Stop sharing, scope reduction, roster removal, account deletion and unlink must remove unauthorized access server-side immediately. Purge the remote cache at next contact and remove it from exports, backups and service-worker caches. Prefer memory-only buddy copies. Explain that an offline device may retain previously displayed data until reconnect. Relinking requires fresh permission. Keep the existing unlink policy for unanswered versus accepted challenges. Keep standalone snapshots only while needed by an active grant, subject to existing deletion rules.

**Exit test** — A and B upload independently, link in either order, share and compare. A third account C sees nothing. B changes starters and A sees it within one successful sync cycle. A revokes while B is offline. B reconnects, loses access and cannot reshare. Check opposite direction, bench scope changes, multiple teams, different scoring, sign-out, recovery, concurrent edits, old clients and unchanged accepted challenges. Measure time to first suggested matchup and repeat upload count. Target zero friend re-uploads after consent.

## 2 · Game progress and automatic results

### BB-03 | Score a completed game first

Create a provider interface for schedules, player-ID mappings, game status, player totals, timestamps and correction revisions. Reuse existing nflverse ingestion for postgame data wherever coverage permits. Check its [published update schedule](https://nflreadr.nflverse.com/articles/nflverse_data_schedule.html). Distinguish a schedule refresh from a complete player stat update.

Implement a deterministic, versioned scoring function shared by review, live progress, settlement and replay. Use fixed precision per frozen scoring rules. Sum every eligible player on a side, then add the signed A line exactly once to A. Compare adjusted A with raw B. A mirrored B line is display-only. Never apply both. Keep odds separate from actual scoring. Use the existing virtual award and push rules. Freeze terms at send, require reacceptance after edits and reject late acceptance at the earliest participating kickoff using server time. Existing legacy challenges lacking required identifiers stay manual.

| Replay fixture | Expected result |
|---|---|
| A receives 62 yards, B 96, A +34.5 | A wins by 0.5 |
| Same totals at +34 | Push |
| Same totals at +29.5 | B wins by 4.5 |
| A receivers 40 and 22, B 96, A +34.5 | A wins by 0.5, one handicap |
| B corrected from 96 to 97 at +34.5 | B wins by 0.5, reverse prior result once |
| One game final, another in progress | Show progress, no settlement |
| No player row or ambiguous ID | Pending review, never infer zero |

### BB-04 | Live tracking and corrections

- Evaluate an authorized in-game feed on NFL coverage, stable IDs, delay, correction history, permitted display/redistribution, limits and price. Use a provider-approved trial or recorded fixtures first. If unavailable, ship postgame automation and label it “Awaiting final stats.” Do not simulate live scores in production.
- Schedule server work only around relevant games. Fetch once per game per interval, cache the response and fan out to affected challenges. Start at 30–60 seconds only where supported. Respect limits, back off on errors, bound daily calls and expose last successful update. Use a slower schedule outside games. Keep the existing client sync lightweight.
- Challenges → In play shows player totals, game state, period/clock when supplied, adjusted margin and remaining requirement. Example with A at 62 and B at 78, A +34.5 reads “You lead by 18.5 adjusted yards.” Show last update and stale status. Never mark a result final because the scheduled end time passed.
- Track scoring separately from acceptance. Scheduled → In play → Awaiting stats → Provisional → Final. Support Review and Void. Wait for all relevant games and all required totals. Distinguish confirmed zero, inactive, DNP, postponement, suspension and missing data. Show the actual applicable rule before acceptance. Route undefined cases to review and preserve manual evidence/correction tools.
- Persist game revision, scoring version, previous/new totals, source and reason. Recheck after game completion, daily through the following Thursday and at least once after seven days, including a provider-specific sweep for later adjustments. Process rescheduled games relative to actual finish. Make the correction window configurable. After finalization, retain a reviewed late-correction path with an audit record. Protect deliberate manual decisions from silent replacement.
- Record settlement as a versioned ledger entry with one effective outcome per challenge. On correction reverse the old award, apply the replacement and recompute records, streaks and league standings in chronological order. Notify both participants once per material change. Reject duplicate and older feed revisions. Handle a corrected tie and corrected void as well as winner flips.

**Exit test** — Replay fixtures above plus mixed kickoffs, custom scoring, negative line, partial updates, outage, confirmed zero, duplicate jobs, out-of-order stats, conflicting manual correction and a late correction after standings publish. Verify both users see identical history after refresh with both clients closed during grading.

## 3 · Bring buddies back to the challenge

### BB-05 | In-app inbox and opt-in Web Push

Create a durable event outbox beside the existing challenge mutations. This ticket can use manual challenge events while the live feed is pending. Track event ID, challenge ID, revision, recipient, event kind and creation time. Keep one inbox entry per recipient and event. Track delivery separately per subscribed device. Process asynchronously so a failed push never rolls back a challenge.

| Event | Recipient | Example and destination |
|---|---|---|
| Offer sent | Opponent | “Sam sent you a challenge.” Open review |
| Accepted | Sender | “Sam accepted your challenge.” Open current matchup |
| Completed | Both | “Your result is ready.” Open result with provisional/final label |
| Corrected | Both affected users | “Updated stats changed your result.” Open before/after breakdown |

- Offer “Enable challenge alerts” after a meaningful action such as the first link. Explain value first, then request permission from a user gesture. On supported iPhones guide users through Add to Home Screen and opening the installed app. See [WebKit Web Push guidance](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Feature-detect support. Keep the inbox and unread counts working when denied, unsupported or offline.
- Extend the existing service worker. Use Web Push with a maintained client/server library and server-held VAPID secrets. Associate subscriptions per account/device. Support per-event settings, optional quiet hours and a privacy mode for lock screens. Disable old subscriptions on sign-out, account changes, revocation and deletion. Never include tokens or recovery codes in messages or URLs.
- On tap, focus an existing tab or open the specific challenge. Authenticate, confirm access and refresh before displaying it. Fall back to the inbox if withdrawn or inaccessible. Suppress stale offers after acceptance. Deduplicate retries and overlapping sync events. Expire undeliverable subscriptions and bound retries. Keep delivery and actual opens distinct.

**Exit test** — Verify sent, accepted, completed and corrected events on two accounts, including background and closed app, installed iPhone web app and supported desktop browser. Test denied permission, duplicate jobs, stale link, sign-out on a shared device and two devices on one account. Document any hardware test still outstanding. Use only staging accounts.

## 4 · Import teams without retyping

### BB-06 | Sleeper first

Add Rosters → Import from Sleeper next to Screenshot, Paste, Type and file import. Keep imports read-only. Review the [Sleeper API](https://docs.sleeper.com/) and confirm permitted usage for this product before enabling commercial use. Public lookup does not prove ownership. Label the source as imported and require explicit team selection. Never represent an imported team as a verified identity.

1. Resolve a username with GET /v1/user/{username}. Save the stable user ID. Choose season and NFL league from GET /v1/user/{user_id}/leagues/nfl/{season}.
2. Fetch league details, users and rosters from /v1/league/{league_id}, /users and /rosters under that league. Match owner IDs and handle co-managers, missing owners or ambiguous selections by asking. Store league ID, roster ID, season and provider provenance. Preview team, starters, bench, reserve/taxi handling, scoring differences and unmatched players before saving.
3. Cache /v1/players/nfl centrally and refresh at most daily. Map by stable IDs to the existing player index. Resolve ambiguous matches explicitly. Separate lineup order, empty slots, reserve and bench. Use weekly matchup data where appropriate for that week. A current roster must not overwrite historical lineups.
4. Add Sync now, last successful refresh, changes since last sync and Disconnect. Refresh linked teams on open if stale and periodically during active weeks. Coalesce requests by league. Proposed default is 15 minutes near kickoff and six hours otherwise, within service limits. Use backoff and retain the last valid roster on failures. Never treat a partial or failed response as an empty team.
5. Keep local overrides visible with a reset option. Only update the selected team. Publish permitted changes automatically through BB-01. An import never implies permission to share. Require new confirmation on season rollover, owner changes or league replacement. Disconnect stops future refreshes, offers a local copy and explains how to stop any existing sharing.

**Exit test** — Compare a recorded fixture to the preview and saved lineup. Simulate renamed user, trade, waiver, position change, empty slot, bye, co-owner, unknown ID, rate limiting, failed fetch, new season and disconnect. Confirm one changed starter flows to a consenting buddy without re-upload or a change to an accepted challenge.

### BB-07 | ESPN and Yahoo feasibility

Investigate both after Sleeper works. Deliver a comparison with links to current official documentation, access requirements, private-league authorization, roster and lineup coverage, scoring, refresh limits, rights, costs and a go/no-go recommendation. Use the same normalized adapter and tests.

- ESPN — Supported access remains unverified. Check for an authorized integration or approved partner access. Keep screenshot, paste and file flows if unavailable. Never collect session cookies or require users to extract credentials.
- Yahoo — Start with [Yahoo Developer Network](https://developer.yahoo.com/api/) and its [Fantasy Sports guide](https://developer.yahoo.com/fantasysports/guide/). Verify current application registration, OAuth flow, scopes, team roster access and refresh support in a test league. Store authorized tokens server-side, handle expiry and revocation, and remove credentials on disconnect.
- Build supported integrations behind independent switches. Do not expose a Connect button that cannot complete. Record the reason and best working import fallback for each blocked provider.

## 5 · Private league competition

### BB-08 | Groups and weekly challenges

Create a private group with a name, season, commissioner, member list and expiring revocable invite. Allow members to leave and commissioners to remove members or transfer ownership. A league invite grants no buddy link or roster access. Require invitation acceptance and check membership for every league view. Keep individual screenshots, rosters and non-league challenges private.

League home shows This week, Standings and Rivalries. Start with a weekly featured head-to-head challenge using the existing builder. Commissioner chooses the stat, scoring rules, matchups, virtual points and lock time. Rotate pairings, handle odd membership with a bye, and allow participants to accept or decline before kickoff. Give each pairing a unique week identifier to avoid duplicate rounds. A scoring challenge belongs to one group and season and must be tagged before acceptance. Keep casual side challenges out of standings by default.

### BB-09 | Standings and rivalry history

- Proposed starting rules for comparable standings — one ranked matchup per person per week, equal virtual points, win = 1 standings point, push = 0.5, loss = 0. A bye, decline, void or unanswered offer earns no result. Display games played, W–L–P, points and current streak. Mark provisional results visibly. Count only final results in official standings.
- Rank by standings points, then wins, then head-to-head for an exactly two-way tie when they have played. Otherwise share the rank. Document rules before play and version any future changes. Avoid silently changing a season midstream.
- Show personal season record, last five, longest winning streak, opponent history and an optional rematch. A loss or push ends a winning streak. Byes and voids skip it. Recompute by scheduled week and original game order after corrections. A rematch is a fresh challenge with current players, prices and consent.
- Keep historical season summaries separate. Freeze completed results on member departure subject to existing account deletion rules. Reconcile deletion and any required anonymization before enabling leagues. A commissioner cannot alter settled grades without the normal correction record.

**Exit test** — Run a simulated six-week league with five users, a rotating bye, a declined challenge, a tie, a departure and a stat correction that changes first place. Confirm equal ranks, streak recalculation, no double counting, no disclosure to outsiders and no automatic sharing between group members.

## Delivery checklist for every milestone

- Provide a review branch, source SHA, changed paths, data migration and rollback steps, feature flags, tests run, known limitations and screenshots for phone and desktop. Include a two-account test script and anonymized fixtures. Use screenshots of staging data only.
- Track time to first shared suggestion, repeat upload count, sync failures, scoring delay, unresolved games, duplicate awards, notification opens, import mismatches and weekly participation. Keep identifiers and sensitive content out of analytics. Show measured results separately from targets.
- First demo for Jordan — two clean profiles, one upload each, mutual opt-in, lineup edit, automatically refreshed suggestions, 2v1 challenge at +34.5, acceptance and revocation. Prove the accepted terms still match on both devices. Then demonstrate the scoring replay, notifications, provider refresh and league correction as those tickets land.
- Prioritize working flows over redesign. Do not reopen completed visual work, expand to other sports, add real-money functions or rebuild the pricing model as part of these tickets.

## Follow-on development

Once the corresponding BB-01–09 dependencies are working, continue with [Buddy Bets Phase 2](../phase-2/BUDDY-BETS-PHASE-2.md). The next seven tickets include a Game Day experience, improved suggestions, counteroffers, price transparency and evaluation, weekly recaps, and beta readiness. Use its attached interactive prototype and passing reference tests. Reconcile the actual source baseline before implementing.
