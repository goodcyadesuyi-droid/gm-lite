-- G.M LITE social foundation v2
-- Additive PostgreSQL migration. Does not alter existing tables or LIVE services.
-- Apply only after schema-social-v1.sql.
BEGIN;

-- User safety: blocks are enforced by API queries in both directions.
CREATE TABLE IF NOT EXISTS gm_user_blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS gm_user_blocks_blocked_idx
  ON gm_user_blocks (blocked_id, blocker_id);

-- Reports are durable moderation intake, not an automatic punishment.
CREATE TABLE IF NOT EXISTS gm_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('user','video','comment','message','story','live')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('spam','harassment','hate','violence','sexual_content','self_harm','misinformation','copyright','impersonation','other')),
  details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 2000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','reviewing','actioned','dismissed','appealed')),
  reviewer_id TEXT,
  reviewer_note TEXT NOT NULL DEFAULT '' CHECK (char_length(reviewer_note) <= 2000),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (reporter_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS gm_reports_queue_idx
  ON gm_reports (status, created_at ASC);

-- Hashtags are normalized once and linked to published videos.
CREATE TABLE IF NOT EXISTS gm_hashtags (
  id BIGSERIAL PRIMARY KEY,
  tag TEXT NOT NULL UNIQUE CHECK (tag = lower(tag) AND char_length(tag) BETWEEN 1 AND 64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS gm_video_hashtags (
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  hashtag_id BIGINT NOT NULL REFERENCES gm_hashtags(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (video_id, hashtag_id)
);
CREATE INDEX IF NOT EXISTS gm_video_hashtags_tag_idx
  ON gm_video_hashtags (hashtag_id, created_at DESC);

-- Stories expire by timestamp. A scheduled worker must delete expired media
-- from object storage after deleting/expiring the metadata row.
CREATE TABLE IF NOT EXISTS gm_stories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id TEXT NOT NULL,
  media_key TEXT NOT NULL UNIQUE,
  media_type TEXT NOT NULL CHECK (media_type IN ('image','video')),
  caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 500),
  visibility TEXT NOT NULL DEFAULT 'followers' CHECK (visibility IN ('public','followers','close_friends')),
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('processing','published','expired','removed')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS gm_stories_active_feed_idx
  ON gm_stories (creator_id, expires_at DESC)
  WHERE status='published';
CREATE INDEX IF NOT EXISTS gm_stories_expiry_idx
  ON gm_stories (expires_at)
  WHERE status='published';

CREATE TABLE IF NOT EXISTS gm_story_views (
  story_id UUID NOT NULL REFERENCES gm_stories(id) ON DELETE CASCADE,
  viewer_id TEXT NOT NULL,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (story_id, viewer_id)
);
CREATE TABLE IF NOT EXISTS gm_story_reactions (
  story_id UUID NOT NULL REFERENCES gm_stories(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  reaction TEXT NOT NULL CHECK (reaction IN ('like','love','laugh','wow','sad','fire')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (story_id, user_id)
);

-- Creator-curated playlists.
CREATE TABLE IF NOT EXISTS gm_playlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','private')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_playlists_creator_idx
  ON gm_playlists (creator_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS gm_playlist_videos (
  playlist_id UUID NOT NULL REFERENCES gm_playlists(id) ON DELETE CASCADE,
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (playlist_id, video_id),
  UNIQUE (playlist_id, position)
);

CREATE TABLE IF NOT EXISTS gm_video_reposts (
  user_id TEXT NOT NULL,
  video_id UUID NOT NULL REFERENCES gm_videos(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, video_id)
);
CREATE INDEX IF NOT EXISTS gm_video_reposts_feed_idx
  ON gm_video_reposts (created_at DESC);

-- Verification is a review workflow; no badge is granted automatically.
CREATE TABLE IF NOT EXISTS gm_verification_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 100),
  category TEXT NOT NULL CHECK (category IN ('creator','business','public_figure','organization','other')),
  evidence_url TEXT,
  statement TEXT NOT NULL DEFAULT '' CHECK (char_length(statement) <= 2000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','reviewing','approved','rejected')),
  reviewer_id TEXT,
  reviewer_note TEXT NOT NULL DEFAULT '' CHECK (char_length(reviewer_note) <= 2000),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gm_verification_queue_idx
  ON gm_verification_requests (status, created_at ASC);
CREATE INDEX IF NOT EXISTS gm_verification_user_idx
  ON gm_verification_requests (user_id, created_at DESC);

COMMIT;
