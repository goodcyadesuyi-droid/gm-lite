# G.M LITE social foundation migration

This is an additive PostgreSQL migration for the first persistent social graph and feed foundation. It intentionally leaves the existing LIVE tables and endpoints untouched.

## Apply

Back up the database first, then apply once with a PostgreSQL client:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f gm-lite-api/schema-social-v1.sql
```

The migration uses `CREATE TABLE/INDEX IF NOT EXISTS` and a transaction. PostgreSQL's `gen_random_uuid()` is available on supported modern PostgreSQL versions.

## Tables

- `gm_profiles`: AuthKit subject keyed profile and unique username.
- `gm_videos`: upload metadata and processing/publication lifecycle. `media_key` is an object-storage key, not a client-provided public URL.
- `gm_follows`, `gm_video_likes`, `gm_video_saves`: idempotent social relationships.
- `gm_comments`: threaded comments with moderation state.
- `gm_notifications`: durable in-app notification inbox and unread index.
- `gm_user_settings`: persisted per-user preferences.
- `gm_video_events`: watch and feedback signals for later ranking.

## Important integration boundaries

This migration does not create public API routes, upload credentials, object storage, transcoding workers, push delivery, recommendation jobs, payment records or native apps. Those must be implemented and tested separately. Never accept a user ID from the request body for ownership; derive it from the verified AuthKit subject on the server. Generate signed upload URLs server-side and keep storage credentials in server environment variables.

## Rollback

Do not blindly drop these tables in production: they may contain user data. Use a reviewed, backup-backed rollback plan. The migration is additive and does not modify the existing LIVE schema.
