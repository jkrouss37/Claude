# Before and after release

The first release went out on December 30, 2026. Automatic results followed the same day. Still to do: alerts, iPhone checks and the pilot.

## Before

- [ ] Export the database and note the current Worker version and `SITE` value
- [ ] Rehearse both migrations on a copy of that export
- [ ] Run unit tests, type check, lint and every browser check on the commit being released
- [ ] Release in the order in `hosting/README.md`, switches off first
- [ ] Sign in with an existing username and open an old challenge before switching anything on
- [ ] Switch on sharing, Sleeper, leagues, counteroffers and counts
- [ ] Set the stats secret in both places and start the timer. Check one finished game
- [ ] On two iPhones: Home Screen install, screenshots, sharing, a counteroffer, offline, then alerts

## Pilot, five to ten people Jordan picks

| Target | How to read it |
|---|---|
| No wrong or double results, no access to someone else's data | Any report stops the pilot |
| 80% of pairs with teams send a first challenge within 2 minutes | `first-challenge-*` counts measure from signup, so also ask |
| 95% of finished games settle without help | `grade-auto` against `grade-review` in `counts` |
| No crashes | Ask people. The app has no crash reporting |

Report the number of people and games with every percentage. None of these has been measured with real people yet.

## Going back

See "Going back" in `hosting/README.md`. Switch the part off first. Then roll back the site commit, then the Worker. Leave the tables.

## Known issues

| Severity | Issue |
|---|---|
| Medium | No live scores. A challenge says it's waiting for stats until the morning after |
| Medium | Results depend on a timer outside Cloudflare. If it stops, people enter results by hand |
| Medium | Rematching a week 17 matchup is only possible for players who still have a game |
| Low | A traded or renamed player may need matching by hand before a team can settle by itself |
| Low | Your next-season team has to be picked again. That's on purpose |
| Not tested | Real iPhones, real push services, a real Sleeper league from inside the app, screen readers |
