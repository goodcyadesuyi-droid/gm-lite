-- G.M LITE social foundation v2
-- Additive migration. Apply schema-social-v1.sql first.
-- This migration only creates persistence structures; API routes and workers must be
-- deployed separately before enabling these features in the client.
BEGIN;

CREATE TABLE IF NOT EXISTS gm_stories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  media_key TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('image','video')),
  caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 500),
  visibility TEXT NOT NULL DEFAULT 'followers' CHECK (visibility IN ('public','followers','close_friends')),
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('processing','published','removed')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_stories_active_idx ON gm_stories (created_at DESC, id)
  WHERE status='published';
CREATE INDEX IF NOT EXISTS gm_stories_creator_expiry_idx ON gm_stories (creator_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS gm_story_views (
  story_id UUID NOT NULL REFERENCES gm_stories(id) ON DELETE CASCADE,
  viewer_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (story_id, viewer_id)
);
CREATE INDEX IF NOT EXISTS gm_story_views_viewer_idx ON gm_story_views (viewer_id, viewed_at DESC);

CREATE TABLE IF NOT EXISTS gm_story_reactions (
  story_id UUID NOT NULL REFERENCES gm_stories(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  reaction TEXT NOT NULL CHECK (reaction IN ('like','love','laugh','wow','support')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (story_id, actor_id)
);

CREATE TABLE IF NOT EXISTS gm_user_blocks (
  blocker_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS gm_user_blocks_reverse_idx ON gm_user_blocks (blocked_id, blocker_id);

CREATE TABLE IF NOT EXISTS gm_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('user','video','comment','story','message','live')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('spam','harassment','hate','violence','sexual_content','self_harm','misinformation','copyright','other')),
  details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 2000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','reviewing','actioned','dismissed')),
  reviewer_id TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_reports_queue_idx ON gm_reports (status, created_at ASC);
CREATE INDEX IF NOT EXISTS gm_reports_target_idx ON gm_reports (target_type, target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gm_hashtags (
  id BIGSERIAL PRIMARY KEY,
  tag TEXT NOT NULL UNIQUE CHECK (tag = lower(tag) AND char_length(tag) BETWEEN 1 AND 64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS gm_video_hashtags (
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  hashtag_id BIGINT NOT NULL REFERENCES gm_hashtags(id) ON DELETE CASCADE,
  PRIMARY KEY (video_id, hashtag_id)
);
CREATE INDEX IF NOT EXISTS gm_video_hashtags_tag_idx ON gm_video_hashtags (hashtag_id, video_id);

CREATE TABLE IF NOT EXISTS gm_playlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','private')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_playlists_owner_idx ON gm_playlists (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS gm_playlist_videos (
  playlist_id UUID NOT NULL REFERENCES gm_playlists(id) ON DELETE CASCADE,
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (playlist_id, video_id),
  UNIQUE (playlist_id, position)
);

CREATE TABLE IF NOT EXISTS gm_reposts (
  user_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, video_id)
);
CREATE INDEX IF NOT EXISTS gm_reposts_feed_idx ON gm_reposts (created_at DESC);

CREATE TABLE IF NOT EXISTS gm_verification_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES gm_profiles(user_id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('creator','business','public_figure','brand','other')),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewer_id TEXT,
  reviewer_note TEXT NOT NULL DEFAULT '' CHECK (char_length(reviewer_note) <= 1000),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS gm_verification_one_pending_idx ON gm_verification_requests (user_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS gm_verification_queue_idx ON gm_verification_requests (status, created_at ASC);

COMMIT;
