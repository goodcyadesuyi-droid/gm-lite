-- G.M LITE social foundation v3: persistent member preferences.
-- Apply after schema-social-v1.sql. Safe for both fresh and existing v1 databases.
BEGIN;

CREATE TABLE IF NOT EXISTS gm_user_settings (
  user_id TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE gm_user_settings
  ALTER COLUMN settings SET DEFAULT '{
    "theme":"system",
    "autoplay":true,
    "push":false,
    "fontSize":"standard",
    "reducedMotion":false,
    "restrictedMode":false,
    "contentLanguage":"en"
  }'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gm_user_settings_object'
      AND conrelid = 'gm_user_settings'::regclass
  ) THEN
    ALTER TABLE gm_user_settings
      ADD CONSTRAINT gm_user_settings_object
      CHECK (jsonb_typeof(settings) = 'object');
  END IF;
END $$;

COMMIT;
