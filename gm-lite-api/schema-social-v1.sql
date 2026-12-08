-- G.M LITE social foundation v1
-- Additive migration: deliberately uses gm_ prefixed tables and does not alter LIVE tables.
BEGIN;

CREATE TABLE IF NOT EXISTS gm_profiles (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '' CHECK (char_length(bio) <= 160),
  avatar_url TEXT,
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_profiles_username_prefix_idx ON gm_profiles (lower(username) text_pattern_ops);

CREATE TABLE IF NOT EXISTS gm_videos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 2200),
  media_key TEXT NOT NULL UNIQUE,
  playback_url TEXT,
  thumbnail_key TEXT,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('draft','processing','published','rejected','deleted')),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','followers','private')),
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms BETWEEN 1 AND 900000),
  view_count BIGINT NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_videos_feed_idx ON gm_videos (published_at DESC, id) WHERE status='published' AND visibility='public';
CREATE INDEX IF NOT EXISTS gm_videos_creator_idx ON gm_videos (creator_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gm_follows (
  follower_id TEXT NOT NULL,
  followed_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);
CREATE INDEX IF NOT EXISTS gm_follows_followed_idx ON gm_follows (followed_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gm_video_likes (
  user_id TEXT NOT NULL,
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, video_id)
);
CREATE TABLE IF NOT EXISTS gm_video_saves (
  user_id TEXT NOT NULL,
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, video_id)
);

CREATE TABLE IF NOT EXISTS gm_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  parent_id UUID REFERENCES gm_comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','removed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_comments_video_idx ON gm_comments (video_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gm_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id TEXT NOT NULL,
  actor_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('like','comment','follow','mention','message','live')),
  entity_type TEXT,
  entity_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_notifications_inbox_idx ON gm_notifications (recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gm_notifications_unread_idx ON gm_notifications (recipient_id) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS gm_user_settings (
  user_id TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{"theme":"system","autoplay":true,"push":false}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gm_video_events (
  id BIGSERIAL PRIMARY KEY,
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  user_id TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('impression','play','complete','rewatch','share','skip','not_interested')),
  watch_ms INTEGER NOT NULL DEFAULT 0 CHECK (watch_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_video_events_video_time_idx ON gm_video_events (video_id, created_at DESC);
CREATE INDEX IF NOT EXISTS gm_video_events_user_time_idx ON gm_video_events (user_id, created_at DESC) WHERE user_id IS NOT NULL;

COMMIT;
