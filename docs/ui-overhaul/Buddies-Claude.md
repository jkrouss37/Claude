# Buddy Bets | Linking and shared challenges

This expands the main redesign assignment. Open Buddy-Bets.html and Buddies.html together. Use the state selector at the bottom of Buddies to inspect first use, invite redemption, offline and returning users. Preview controls are simulations. Remove the state selector, fixture records, mock codes, example.invalid URLs and simulated sends in production.

## Start from the right build

The handoff branch was forked from an older site. The newer buddy-bets-site build inspected for this supplement references app-HM4VG4TP.js and includes #buddies. Locate the editable source for the newest linking-enabled version. Verify that opening an invite, recovering a profile, requesting by username and sending to a linked buddy work before changing presentation. Keep that version’s routing, worker/API, data contracts, server validation and sync behavior. Avoid deploying the handoff branch or modifying compiled bundles. If the editable source is missing, deliver isolated UI components as specified in the main brief and flag the integration gap.

## Navigation and visual assets

Use the Buddies tab on desktop and the More > Buddies entry on mobile. Keep pending request counts on desktop Buddies and mobile More, with accessible labels. Add a direct Buddies shortcut beside the roster controls on Matchups. On small phones allow a second row. Expose Invite buddy from an empty recipient picker. Preserve deep links through sign-in and recovery. Keep the existing invite parser ahead of default route handling.

Reuse the embedded chain emblem or buddy-link.svg, cobalt and orange field stripe, name shields, ruled list and two-column score treatment from Buddies.html. Use the same local display and body fonts as Matchups. Set score order to you first, buddy second. Spell out wins, losses, pushes and number in play. Derive records from real shared challenges, excluding demo data. Collapse to one column with requests first on mobile. Wrap long handles. Keep action targets at least 44px. Keep destructive actions visually secondary and label each with the buddy name for assistive tech.

## Control wiring and state transitions

| Surface | Wire to the existing behavior | Success and failure |
|---|---|---|
| First use | Choose a username or restore with username and recovery code. Retain the current 3–20 character rules. | Show availability errors inline. Require acknowledgment after presenting a new recovery code and preserve its Copy control. Never log the code. |
| Open invite | Resolve the token before showing the inviter. Let a new user join during setup. Existing users explicitly choose Link up or dismiss. | Handle checking, invalid or replaced links, self-invites and already linked users. Never announce a link until the service confirms it. |
| Invite buddy | Display the current read-only invite URL. Enable sharing and copying only when ready. Use native share when supported. | User cancellation is silent. Preserve clipboard fallback and manual selection. Copying a link never creates a pending person. |
| Replace invite link | Confirm that the previous link stops working and existing connections stay. | Replace the displayed URL only on success. Never cache a stale link in the share handler. |
| Request by username | Trim and validate input. Use the current request action. | Distinguish pending from an immediate link. Show outgoing requests separately. Handle unknown names, self, duplicates and crossed requests using the service response. |
| Incoming request | Show named Accept and Decline controls. | Disable while pending. Refresh counts and roster after confirmation. Retain the request on error with Retry. |
| Linked buddy | Challenge opens Matchups with the buddy ID selected. Show the recipient and Change through Builder and review. | Keep recipient separate from roster ownership and side. Preserve unsent work while linking or editing. Revalidate membership before sending. |
| Send challenge | Use the actual selected draft and current side assignment. Show both sides, stat, period, signed line, win rule and points. Allow changing your side and recipient. | Submit exactly once via the existing direct send action. Show confirmed pending status only after acknowledgment. On failure keep the draft. Keep local save, card sharing and export separate. |
| Incoming challenge | Keep the waiting-on-you count and shortcut to the specific challenge or list. | Preserve existing response, settlement, correction and shared-score behavior. Never auto-accept. |
| Unlink | Confirm the named buddy. Explain that unanswered offers are withdrawn and accepted and finished challenges remain. | Clear stale recipient selection and reconcile offers after success. On failure keep the connection visible. |
| Account controls | Keep username details, code replacement, sign-out and permanent deletion separate from unlinking. | Preserve the existing warnings, confirmations and recovery acknowledgment. Preserve the deletion warning covering both parties’ shared records. |
| Offline or unsupported | Preserve the website-only limitation and local draft tools. | Show last known state as stale where supported. Disable network mutations and offer a reconnect path. Never show false delivery. |

Render names as text. Keep invite credentials and recovery codes out of analytics, test captures and logs. Share only the intended challenge terms. Local rosters and screenshots remain private. Use native dialogs or equivalent focus management, restore focus on close, support keyboard activation, and announce action outcomes through a polite live region.

## Release checks

Use two isolated browser profiles with disposable accounts against a test backend. Verify both sides after each action. Skip live sends to real users.

1. Create A, acknowledge recovery, invite B, join and refresh both. Restore B from a fresh profile. Confirm the relationship appears once.
2. Rotate A’s link. Confirm the old link fails for a new user and B stays linked. Test native share cancellation, clipboard denial and unavailable share support.
3. Use a third test profile to request by username. Decline, request again and accept. Check counts, double taps, duplicate names and interrupted responses.
4. Start from B’s row. Build a 2v1 with +34.5, choose side B and send. Verify recipient, side, line and terms at both ends. Repeat from an unlinked draft and verify the return path. Check retry after offline failure.
5. Verify unlink with pending, accepted and finished examples. Confirm only unanswered offers are withdrawn. Check scores after settlement and correction.
6. Check 320, 390, 768 and 1440px, long handles, zoom, keyboard, focus return, reduced motion and route refresh. Capture redacted before/after screens. Report source commit, changed files, test results, unsupported cases and any backend dependencies. Keep release separate.
