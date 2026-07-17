-- DeetsLeague D1 schema. Apply with:
--   npx wrangler d1 execute deets-league --file=schema.sql          (remote)
--   npx wrangler d1 execute deets-league --file=schema.sql --local  (dev)

-- One row per tracked person; doubles as the crawl queue.
CREATE TABLE IF NOT EXISTS players (
  puuid              TEXT PRIMARY KEY,
  game_name          TEXT NOT NULL,            -- canonical casing from Riot
  tag_line           TEXT NOT NULL,
  platform           TEXT NOT NULL DEFAULT 'na1',
  profile_icon_id    INTEGER,
  summoner_level     INTEGER,
  status             TEXT NOT NULL DEFAULT 'queued',  -- queued | backfilling | live
  backfill_cursor    INTEGER,                  -- epoch ms of oldest crawled match
  newest_crawled     INTEGER,                  -- epoch ms of newest crawled match
  matches_crawled    INTEGER NOT NULL DEFAULT 0,
  crawl_complete     INTEGER NOT NULL DEFAULT 0,
  added_at           INTEGER NOT NULL,
  riot_id_checked_at INTEGER NOT NULL,
  last_lookup_at     INTEGER,
  rank_json          TEXT,                     -- last seen ranked entries (trimmed
                                               -- league-v4), refreshed per profile fetch
                                               -- so /players serves rank with zero Riot calls
  rank_updated_at    INTEGER                   -- epoch ms of that rank snapshot
);
-- Migration for databases created before rank_json existed:
--   ALTER TABLE players ADD COLUMN rank_json TEXT;
--   ALTER TABLE players ADD COLUMN rank_updated_at INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS idx_players_riot_id
  ON players (game_name COLLATE NOCASE, tag_line COLLATE NOCASE);

-- One row per match, shared when two tracked players share a game.
CREATE TABLE IF NOT EXISTS matches (
  match_id      TEXT PRIMARY KEY,              -- e.g. NA1_5600629072
  queue_id      INTEGER NOT NULL,              -- raw int; label map lives in JS
  game_mode     TEXT NOT NULL,                 -- CLASSIC | ARAM | CHERRY | ...
  patch         TEXT NOT NULL,                 -- gameVersion truncated: '16.13'
  game_creation INTEGER NOT NULL,              -- epoch ms
  game_duration INTEGER NOT NULL,              -- seconds
  is_remake     INTEGER NOT NULL DEFAULT 0     -- excluded from all stats
);
CREATE INDEX IF NOT EXISTS idx_matches_creation ON matches (game_creation);

-- The workhorse: one row per participant per ingested match (all 10/16/18).
-- Storing every participant (not just tracked ones) is what lets the
-- scoreboard render straight from D1 and lets a newly-added friend's shared
-- games light up with no re-fetch. Arena augments are packed into the
-- `augments` JSON array on this row (not a side table) — folding them into a
-- row we already write drops ~80 extra rows per Arena match.
CREATE TABLE IF NOT EXISTS participations (
  match_id           TEXT NOT NULL,
  puuid              TEXT NOT NULL,
  champion_id        INTEGER NOT NULL,
  riot_id_game_name  TEXT,                     -- display name, for the D1 scoreboard
  team_position      TEXT,                     -- reliable on SR; '' in Arena
  win                INTEGER NOT NULL,         -- Arena: top-4 placement = 1
  placement          INTEGER,                  -- Arena only (1..teams), else NULL
  subteam_id         INTEGER,                  -- Arena only, else NULL
  kills              INTEGER NOT NULL,
  deaths             INTEGER NOT NULL,
  assists            INTEGER NOT NULL,
  cs                 INTEGER NOT NULL,         -- minions + neutral
  gold               INTEGER NOT NULL,
  damage_to_champs   INTEGER NOT NULL,
  vision_score       INTEGER NOT NULL,
  largest_multi_kill INTEGER NOT NULL,
  kill_participation REAL,                     -- challenges.* precomputed by Riot
  gold_per_min       REAL,
  damage_per_min     REAL,
  team_damage_pct    REAL,
  time_played        INTEGER NOT NULL,
  augments           TEXT,                     -- Arena only: JSON array of augment ids
  PRIMARY KEY (match_id, puuid)
);
CREATE INDEX IF NOT EXISTS idx_part_puuid ON participations (puuid);
CREATE INDEX IF NOT EXISTS idx_part_puuid_champ ON participations (puuid, champion_id);

-- Riot-call ledger: one row per 10-second bucket, split by source. Summing
-- the last 12 buckets = calls used in the rolling 2-minute key window.
-- Powers /budget, the crawler's yield-to-live-traffic check, and the
-- hard stop on live calls when the window is nearly spent.
CREATE TABLE IF NOT EXISTS rate_buckets (
  bucket INTEGER PRIMARY KEY,                  -- floor(epoch_s / 10)
  live   INTEGER NOT NULL DEFAULT 0,
  cron   INTEGER NOT NULL DEFAULT 0
);

-- (Arena augments used to live in their own `participation_augments` table —
-- one row per pick, ~80 per Arena match. They're now packed into
-- participations.augments, so that table is gone.)

-- KV write ledger: one row per UTC day. KV bills writes (puts), not reads,
-- at 1,000/day on the free tier; every put goes through cachePut, which bumps
-- today's row, and /budget reports it so we can see how close we are to the
-- cap. ~365 rows/year — no pruning needed.
CREATE TABLE IF NOT EXISTS kv_writes (
  day TEXT PRIMARY KEY,                          -- 'YYYY-MM-DD' UTC
  n   INTEGER NOT NULL DEFAULT 0
);
