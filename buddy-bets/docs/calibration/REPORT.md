# How good are the odds?

**Exploratory.** This replays finished games through the app's current estimates and odds. It was rebuilt from final stats, not from forecasts saved before kickoff, so it can't show how injury news or late changes would have moved things. It doesn't compare the app with a sportsbook.

- Model: buddybets-sim 1.0, code d01c301590834ce1
- Unseen seasons: 2023 and 2024, weeks 5 to 18, 2338 made-up challenges
- The estimates were fitted on 2025. 2026 was looked at while the spreads were being set, so it is listed separately and isn't in the main figures.
- Rerun: `node scripts/calibrate.ts <folder>`. The same files give the same report.

## When the app says a side wins this often, does it?

| App said | Challenges | Average said | Really won | Give or take |
|---|---:|---:|---:|---:|
| 50.0% to 55.0% | 279 | 50.6% | 52.7% | 4.9% |
| 55.0% to 60.0% | 72 | 59.4% | 48.6% | 9.7% |
| 60.0% to 70.0% | 690 | 63.4% | 64.2% | 3.0% |
| 70.0% to 80.0% | 521 | 72.3% | 72.7% | 3.2% |
| 80.0% to 90.0% | 672 | 85.2% | 84.5% | 2.3% |
| 90.0% to 100.0% | 63 | 95.1% | 96.8% | 3.6% |

Ties are left out here. "Give or take" is a 90% range from sample size alone.

## By type, unseen seasons

Brier score: lower is better. It scores win, loss and tie chances together. A coin flip scores 0.5 when ties can't happen.

| Type | Challenges | App | Recent games only | Coin flip | App against recent games | Lean | Spread |
|---|---:|---:|---:|---:|---|---:|---:|
| **All** | 2338 | 0.3887 | 0.4186 | 0.5175 | Better (0.0228 to 0.037) | 0.006 | 1.008 |
| Receiving yards, 1v1 | 336 | 0.4058 | 0.4518 | 0.5000 | Better (0.0309 to 0.0612) | 0.001 | 0.968 |
| Rushing yards, 1v1 | 336 | 0.3855 | 0.4126 | 0.5000 | Better (0.019 to 0.035) | 0.039 | 0.96 |
| Passing yards, 1v1 | 335 | 0.3965 | 0.4204 | 0.5000 | Better (0.0002 to 0.0479) | -0.07 | 1.02 |
| Fantasy points (PPR), 1v1 | 336 | 0.4015 | 0.4272 | 0.5000 | Better (0.0015 to 0.0504) | 0.003 | 1.004 |
| Touchdowns, 1v1 | 336 | 0.3557 | 0.3799 | 0.6220 | Better (0.0054 to 0.0458) | 0.043 | 0.958 |
| Receiving yards, 2v1 and 2v2 | 336 | 0.3885 | 0.4014 | 0.5000 | Better (0.0043 to 0.0215) | 0.043 | 1.09 |
| Same game, passer and receiver pairs (PPR) | 323 | 0.3874 | 0.4372 | 0.5000 | Better (0.0344 to 0.0678) | -0.019 | 1.043 |

"Recent games only" sets each side's last 8 games against the other's, with no model. The range is 90%, resampling whole weeks. Lean should be near 0 and spread near 1; a spread above 1 means results swing more than the app expects.

## By season

| Season | What it was to the model | Challenges | App Brier | Recent games | Log loss | Spread |
|---|---|---:|---:|---:|---:|---:|
| 2023 | never seen | 1169 | 0.3876 | 0.4185 | 0.5787 | 1.024 |
| 2024 | never seen | 1169 | 0.3898 | 0.4186 | 0.5794 | 0.991 |
| 2026 | checked while spreads were being set | 997 | 0.3757 | 0.3895 | 0.5653 | 0.98 |

Ties: 41 happened, 42.8 expected.

## Left out

- Had an estimate but no stat line (void in the app): 2152
- Too few earlier games for an estimate: 4055
- Engine declined to price: 0

## Limits

- Challenges only include players who had a stat line that week. In the app, a player who doesn't play means the challenge is voided or decided by both people.
- Lines were moved up to one spread away from fair on purpose. Lopsided lines are easier to call, so the coin-flip column flatters the app. Compare it with recent games instead.
- Overtime counts, as it does in the app.
- Pairs were picked by a fixed shuffle and lines were spread around the fair line. Real challenges may be picked differently.
- Demo, book quote and longest-play pricing aren't covered: no permitted source had saved quotes, and the weekly file has no longest plays.
- Nothing in the odds engine was changed because of this report.
