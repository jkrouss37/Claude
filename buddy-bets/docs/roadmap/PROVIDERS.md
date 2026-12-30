# League and stats providers

Checked in December 2026. Nothing here was signed up for or paid for.

## Importing a league

| | Sleeper | Yahoo | ESPN |
|---|---|---|---|
| Decision | **Built** | **Blocked: needs Yahoo's approval** | **No-go** |
| Official API | Yes, public and read-only | Yes, read-only by default | None found |
| What a person gives | A username or league number | Sign-in on Yahoo's own page (OAuth) | Unofficial tools need two sign-in cookies, which act like a password |
| What Jordan needs | Nothing | An approved application and a signed access agreement | Not applicable |
| Cost | None listed | None listed | Not applicable |
| Limits | Under 1,000 calls a minute, non-commercial use | Described as non-commercial; read the current terms before applying | Not applicable |
| Updating a roster | Works again and again, keeps local edits | Would work once approved | Screenshots, paste or a file |

- Sleeper: https://docs.sleeper.com
- Yahoo application: https://sports.yahoo.com/developer/access/ and https://sports.yahoo.com/developer/application-confirmation/
- Yahoo terms: https://legal.yahoo.com/us/en/yahoo/terms/product-atos/fantasysportsapi/index.html

**ESPN.** The app never asks for ESPN cookies or passwords and shows no Connect button. ESPN rosters come in from screenshots, pasted text or a file, which already work.

**Yahoo.** Next step is Jordan's: apply, read the terms, sign the agreement if they suit. The import screens, player matching, refresh rules and disconnect are shared with Sleeper, so a Yahoo version needs the OAuth exchange, encrypted token storage on the server and a reader for Yahoo's format. No Yahoo button is shown until then.

**If Buddy Bets ever charges money**, Sleeper's non-commercial terms stop fitting. Ask Sleeper first.

Not tested: a real Sleeper league from inside the app. This workspace can't reach Sleeper, so tests use a made-up league in Sleeper's documented format, plus one public answer read by hand to confirm field names.

## Scores and stats

| Source | What it gives | Cost | Decision |
|---|---|---|---|
| nflverse | Schedules, kickoffs, final scores, player stats after games | Free, CC BY 4.0 | **In use** for final results |
| SportsDataIO | Live player stats with a licence | Live use is quoted; lower developer tiers aren't live | Blocked: paid |
| Sportradar | Live box stats | 30-day trial, then quoted | Blocked: paid |
| Goalserve | Live scores and stats | About $300 a month when checked | Blocked: paid |

Because nflverse posts after games, challenges say "awaiting stats" during a game, never "live". The feed format already carries a live status, clock and partial stats, and tests cover it with made-up games. A licensed source would only need an adapter that writes that format.

**What nflverse can't say.** Its schedule has no status. A game without a score could be under way, late, postponed or suspended, and a cancelled one is removed (2022 week 17, Buffalo at Cincinnati, isn't in the file). Buddy Bets doesn't guess: the owner marks these in `hosting/game-status.json`, and `health` lists games that need a look. Rosters come from nflverse too, and are how the server knows which game a player is in.

Results start as provisional. They become final a week after the last kickoff, once the stats have been checked again.
