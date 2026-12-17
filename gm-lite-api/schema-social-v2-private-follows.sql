-- G.M LITE social foundation v2: private-account follow requests
-- Additive migration. Existing follows and LIVE tables are preserved.
BEGIN;

CREATE TABLE IF NOT EXISTS gm_follow_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (requester_id <> target_id),
  UNIQUE (requester_id,target_id)
);

CREATE INDEX IF NOT EXISTS gm_follow_requests_inbox_idx
  ON gm_follow_requests (target_id,created_at DESC)
  WHERE status='pending';

CREATE INDEX IF NOT EXISTS gm_follow_requests_requester_idx
  ON gm_follow_requests (requester_id,updated_at DESC);

COMMIT;
