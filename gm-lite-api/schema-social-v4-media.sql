-- G.M LITE media upload provider metadata.
-- Additive migration; run after schema-social-v1.sql.
BEGIN;
ALTER TABLE gm_videos ADD COLUMN IF NOT EXISTS mime_type TEXT;
ALTER TABLE gm_videos ADD COLUMN IF NOT EXISTS mux_upload_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS gm_videos_mux_upload_id_idx
  ON gm_videos(mux_upload_id) WHERE mux_upload_id IS NOT NULL;
COMMIT;
