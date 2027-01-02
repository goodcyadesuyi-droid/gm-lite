-- G.M LITE age assurance: persist only the provider's minimal age-band result.
-- Never store selfie images, video, face templates, faceprints, or inferred exact birth dates.
BEGIN;

CREATE TABLE IF NOT EXISTS gm_age_assurance (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','verified_13_plus','under_13','manual_review','expired','revoked')),
  age_band TEXT CHECK (age_band IS NULL OR age_band IN ('under_13','13_15','16_17','18_plus','unknown')),
  provider TEXT NOT NULL,
  provider_assertion_id TEXT,
  method TEXT NOT NULL CHECK (method IN ('facial_age_estimation','trusted_age_credential','manual_review')),
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  review_reason_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((status = 'verified_13_plus' AND age_band IN ('13_15','16_17','18_plus') AND verified_at IS NOT NULL) OR status <> 'verified_13_plus')
);
CREATE INDEX IF NOT EXISTS gm_age_assurance_status_idx ON gm_age_assurance(status, updated_at DESC);
COMMENT ON TABLE gm_age_assurance IS 'Minimal age-assurance result only. Do not add selfie, image, video, faceprint, biometric template, or exact DOB columns.';
COMMIT;
