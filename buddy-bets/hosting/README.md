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

## Going back

- **One part misbehaves:** take it out of `FLAGS`. Saved data stays.
- **The app is broken:** set `SITE` to the old commit. Phones pick it up on their next visit.
- **The Worker is broken:** in Cloudflare, Workers, buddy-bets, Deployments, roll back.
- **The new tables:** leave them. The `_down.sql` files erase shared teams, leagues and result history, so they're for test databases.
- **The database is damaged:** D1 Time Travel can restore an earlier minute. On the free plan it goes back 7 days.

Old copies of the app keep working with the new Worker, and the new app hides anything the Worker hasn't switched on.

## Watching it

Signed calls (see `post` in `scripts/ingest.ts`):

- `counts`: totals per day, how many challenges wait for stats, when stats last arrived. Nothing about who.
- `grade`: works through waiting results now.
- `forecasts`: saved chances next to what happened, with no people, players or challenge ids. Feed these to a future accuracy check.
