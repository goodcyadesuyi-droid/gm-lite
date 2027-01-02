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

-- Backfill existing accounts as part of the migration. IDs are public labels, not secrets;
-- uniqueness is enforced by the database and collisions are retried.
DO $
DECLARE
  account RECORD;
  candidate TEXT;
  inserted_count INTEGER;
BEGIN
  FOR account IN SELECT id FROM users LOOP
    IF NOT EXISTS (SELECT 1 FROM gm_public_user_ids WHERE user_id = account.id) THEN
      LOOP
        candidate := 'GML-' || lpad(floor(random() * 1000000000)::bigint::text, 9, '0');
        INSERT INTO gm_public_user_ids(user_id, public_id)
        VALUES (account.id, candidate)
        ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS inserted_count = ROW_COUNT;
        EXIT WHEN inserted_count = 1
          OR EXISTS (SELECT 1 FROM gm_public_user_ids WHERE user_id = account.id);
      END LOOP;
    END IF;
  END LOOP;
END $;

COMMIT;
