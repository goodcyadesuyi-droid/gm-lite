CREATE TABLE IF NOT EXISTS live_sessions (
  id BIGSERIAL PRIMARY KEY,
  room_name TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  host_identity TEXT NOT NULL,
  host_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','ended')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS live_sessions_status_started_idx ON live_sessions(status, started_at DESC);

CREATE TABLE IF NOT EXISTS live_chat (
  id BIGSERIAL PRIMARY KEY,
  room_name TEXT NOT NULL REFERENCES live_sessions(room_name) ON DELETE CASCADE,
  sender_identity TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS live_chat_room_created_idx ON live_chat(room_name, created_at DESC);

CREATE TABLE IF NOT EXISTS live_gifts (
  id BIGSERIAL PRIMARY KEY,
  room_name TEXT NOT NULL REFERENCES live_sessions(room_name) ON DELETE CASCADE,
  sender_identity TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  gift_type TEXT NOT NULL CHECK (gift_type IN ('heart','star','fire','crown')),
  gift_value INTEGER NOT NULL CHECK (gift_value IN (1,5,10,25)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS live_gifts_room_idx ON live_gifts(room_name);
CREATE INDEX IF NOT EXISTS live_gifts_created_idx ON live_gifts(created_at DESC);
