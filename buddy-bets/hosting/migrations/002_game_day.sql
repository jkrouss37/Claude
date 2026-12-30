-- Counteroffers. Adds one table. Undo: 002_game_day_down.sql.
CREATE TABLE IF NOT EXISTS versions (bet TEXT NOT NULL, n INTEGER NOT NULL, by TEXT NOT NULL, line TEXT NOT NULL, points INTEGER NOT NULL, was TEXT NOT NULL, mid TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (bet, n), UNIQUE (by, mid));
