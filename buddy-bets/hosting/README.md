# Running the site

One Cloudflare Worker (`buddy-bets`) serves the site and `/api`. One D1 database holds usernames, links, shared challenges and whatever people chose to share. The Worker serves files from one pinned commit of the `buddy-bets-site` branch, named in its `SITE` setting.

## Settings

| Name | Kind | What it does |
|---|---|---|
| `DB` | D1 binding | The database |
| `SITE` | Text | `{"ref": commit, "files": [...]}` |
| `FLAGS` | Text | Comma list of switched-on parts. Empty means today's behavior |
| `STATS_URL` | Text | Where published stats are read from. `scoring` needs this or `INGEST_SECRET` |
| `INGEST_SECRET` | Secret | Optional. Signs operator calls and the older stats job |
| `VAPID` | Secret | Push key as JSON. `push` stays off without it |
| `CONTACT` | Text | Contact address sent to push services |
| `CORRECTION_DAYS` | Text | Days before a result is final. 7 if unset |

Parts: `sharing`, `scoring`, `push`, `sleeper`, `leagues`, `counter`, `funnel`.

Make a push key: `node -e 'crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign"]).then(k=>crypto.subtle.exportKey("jwk",k.privateKey)).then(k=>console.log(JSON.stringify(k)))'`. Keep it. A new key means everyone turns alerts on again.

## First release of these features, in order

1. Export the database from Cloudflare (D1, buddy-bets, Export), and note the current Worker version and `SITE` value.
2. Run `migrations/001_roadmap.sql`, then `migrations/002_game_day.sql`. They only add tables. The Worker that's live now keeps working after them.
3. Build with `node scripts/build.mjs` and `node scripts/build.mjs --server`. Put `dist/` on the site branch.
4. Upload `dist-server/worker.js` with `FLAGS` empty and the old `SITE`. Check sign in, sync and an old challenge.
5. Point `SITE` at the new commit. Check again.
6. Switch on `sharing,sleeper,leagues,counter,funnel`.
7. Start the stats job, set `STATS_URL`, add a cron trigger `*/5 * * * *`, then switch on `scoring`.
8. Set `VAPID` and switch on `push` last, after testing on a real phone.

## Stats job

`docs/stats-job.example.yml` is a GitHub Actions timer. It runs `scripts/ingest.ts` with `STATS_OUT`, which writes one small file a game plus a list, and replaces the `buddy-bets-stats` branch with them. The Worker's five-minute timer reads that list from `STATS_URL` and fetches up to four changed games at a time. No key is needed. It runs outside Cloudflare because reading the full season files takes more time than the free plan allows.

Anyone who can push to the repository can change results, the same people who can already change the site.

GitHub can switch off timers in a public repository after 60 days without activity. Start it again under Actions each August. If the job stops, nothing breaks: challenges say they're waiting for stats, and people can still enter results together.

The older way still works too: `INGEST_SECRET` and `SITE_URL` send signed results straight to the Worker.

## When a game is postponed, suspended or cancelled

nflverse has no status for these. A cancelled game just disappears from its schedule. So the owner says it, in `hosting/game-status.json` on the branch the stats job checks out:

```json
{ "v": 1, "games": { "2026_17_BUF_CIN": { "status": "suspended", "source": "nfl.com, Jan 2" } } }
```

- `status` is `postponed`, `suspended` or `cancelled`. `source` is required, so there's a record of where it came from.
- Add `"kickoff": "2027-01-04T18:00:00Z"` (UTC) for a new time, or for a game nflverse has dropped.
- Then run the job: Actions, Buddy Bets stats, Run workflow. The site picks it up within about 10 minutes.
- **The mark wins until you remove it**, even over a score. The job warns when a marked game has a final score. Remove the mark once the game is really over, and the challenge settles itself.
- A mistake in the file stops the job and changes nothing. GitHub emails you.
- Once a game has been live, suspended or final, no later mark opens it to new offers. Marking the wrong game as suspended can't be undone for new offers on that game.

You'll know to look when `health` lists a game with no score a day after kickoff, or one that's gone from the schedule. Offers on a vanished game are refused, and accepted ones ask both people to decide.

There's no live in-game status. During a game the app says there's been no update since kickoff.

## Releasing the audit fixes (BB-AUDIT-01 to 05 and FOLLOWUP-01 to 04)

Not released yet. In order:

1. Note the live Worker version and the D1 Time Travel bookmark.
2. Bring `buddy-bets-roadmap` up to date and run the stats job once, so files carry rosters. The Worker that's live reads them without trouble. Give it an hour to load them.
3. Run `migrations/003_integrity.sql`, then `migrations/004_status.sql`, once each. They add two columns to `autos` and two to `games`, and mark results that are already final and games that have begun. The Worker that's live keeps working after it.
4. Push the new build to `buddy-bets-site`. Then upload the new Worker **with `SITE` already set to that commit**, and every other setting the same, so the new rules and new screens arrive together.
5. Run the `UPDATE` at the end of each of those two files again, for anything that changed between steps 3 and 4.
6. `POST /api/health` should answer `"ok": true` and `"noRosters": 0`.
7. Replace the workflow on `main` with `docs/stats-job.example.yml`, which adds the alarm.
8. **Refresh every open copy before anyone plays.** Reload the tab, or close the Home Screen app fully and open it again. Then check that the page loads the new `app-*.js`. A page left open keeps running the old app until then. If `SELECT COUNT(*) FROM users` was 0 at step 1, only your own devices matter. Otherwise tell everyone to do it, and don't start the pilot until they have.

What a page left open on the old app gets wrong: for an offer settled by hand, it still shows Accept after the offer has closed. The server refuses it and says why, so nothing wrong is recorded. For automatic offers it shows open and closed correctly, but says "the first game has started" whatever the reason, and shows a game that's off the schedule as cancelled.

Name one person to watch for cancelled, postponed and suspended games, keep `game-status.json` up to date and clear its marks.

To go back: roll the Worker back and set `SITE` to the old commit. Leave the new columns; the old Worker ignores them. If you later go forward again, repeat step 5.

Anything recorded before the fix without a usable score (`SELECT bet FROM ledger WHERE outcome = 'unknown'`) shows as accepted and still needing a result. Both people can enter it again. Nothing is filled in for them.

## Going back

- **One part misbehaves:** take it out of `FLAGS`. Saved data stays.
- **The app is broken:** set `SITE` to the old commit. Phones pick it up on their next visit.
- **The Worker is broken:** in Cloudflare, Workers, buddy-bets, Deployments, roll back.
- **The new tables:** leave them. The `_down.sql` files erase shared teams, leagues and result history, so they're for test databases.
- **The database is damaged:** D1 Time Travel can restore an earlier minute. On the free plan it goes back 7 days.

Old copies of the app keep working with the new Worker, and the new app hides anything the Worker hasn't switched on.

## Watching it

Signed calls (see `post` in `scripts/ingest.ts`):

- `health`: open to anyone, with game ids and times only. Says whether stats are loading, which files are failing and since when, and what's waiting. The stats job checks it and fails if something is stuck, which emails the repository owner.
- `counts`: totals per day, how many challenges wait for stats, when stats last arrived. Nothing about who.
- `grade`: works through waiting results now.
- `forecasts`: saved chances next to what happened, with no people, players or challenge ids. Feed these to a future accuracy check.
