-- G.M LITE public account IDs.
-- Apply after 002_social_core.sql. IDs are public display identifiers, not login credentials.
BEGIN;
CREATE TABLE IF NOT EXISTS gm_public_user_ids (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT gm_public_user_ids_format CHECK (public_id ~ '^GML-[0-9]{9}$')
);
COMMENT ON TABLE gm_public_user_ids IS
  'One immutable public G.M LITE ID per WorkOS user. Never store authentication tokens or personal secrets here.';
COMMIT;
