// The only outside files the site uses: nflverse season stats (CC BY 4.0), passed through /data.
const BASE = "https://github.com/nflverse/nflverse-data/releases/download/";
export function source(name) {
  if (name === "games.csv.gz") return `${BASE}schedules/games.csv.gz`;
  const m = /^(stats|rosters|injuries)-(20\d\d)\.csv\.gz$/.exec(name);
  return m ? BASE + { stats: `stats_player/stats_player_week_${m[2]}`, rosters: `rosters/roster_${m[2]}`, injuries: `injuries/injuries_${m[2]}` }[m[1]] + ".csv.gz" : null;
}
