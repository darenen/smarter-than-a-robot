-- One row per GitHub account. This is everything that's kept.
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY, -- GitHub's number for the account
  name TEXT NOT NULL,     -- its username
  points INTEGER NOT NULL,
  time INTEGER NOT NULL   -- when those points were reached, in seconds
) STRICT;
CREATE INDEX IF NOT EXISTS best ON players (points DESC, time);
