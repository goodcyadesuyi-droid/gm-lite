-- G.M LITE social foundation v3: persistent member preferences.
-- Apply after schema-social-v1.sql. This migration is additive and safe to re-run.
BEGIN;

CREATE TABLE IF NOT EXISTS gm_user_settings (
  user_id TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{
    "theme":"system",
    "autoplay":true,
    "push":false,
    "fontSize":"standard",
    "reducedMotion":false,
    "restrictedMode":false,
    "contentLanguage":"en"
  }'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT gm_user_settings_object CHECK (jsonb_typeof(settings) = 'object')
);

COMMIT;
