-- G.M LITE LIVE persistence migration
-- Apply once to the Neon PostgreSQL database before enabling LIVE.
-- Safe to re-run: all objects are created with IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS live_sessions (
  room_name TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  host_identity TEXT NOT NULL,
  host_name TEXT NOT NULL CHECK (char_length(host_name) BETWEEN 1 AND 48),
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS live_sessions_status_started_idx
  ON live_sessions (status, started_at DESC);

CREATE INDEX IF NOT EXISTS live_sessions_host_started_idx
  ON live_sessions (host_identity, started_at DESC);

CREATE TABLE IF NOT EXISTS live_chat (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_name TEXT NOT NULL REFERENCES live_sessions(room_name) ON DELETE CASCADE,
  sender_identity TEXT NOT NULL,
  sender_name TEXT NOT NULL CHECK (char_length(sender_name) BETWEEN 1 AND 48),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS live_chat_room_created_idx
  ON live_chat (room_name, created_at DESC);

CREATE TABLE IF NOT EXISTS live_gifts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_name TEXT NOT NULL REFERENCES live_sessions(room_name) ON DELETE CASCADE,
  sender_identity TEXT NOT NULL,
  sender_name TEXT NOT NULL CHECK (char_length(sender_name) BETWEEN 1 AND 48),
  gift_type TEXT NOT NULL CHECK (gift_type IN ('heart', 'star', 'fire', 'crown')),
  gift_value INTEGER NOT NULL CHECK (gift_value > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS live_gifts_created_idx
  ON live_gifts (created_at DESC);

CREATE INDEX IF NOT EXISTS live_gifts_sender_created_idx
  ON live_gifts (sender_identity, created_at DESC);

-- Keep room-based leaderboard queries efficient.
CREATE INDEX IF NOT EXISTS live_gifts_room_created_idx
  ON live_gifts (room_name, created_at DESC);
