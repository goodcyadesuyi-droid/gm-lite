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


## Social API v2: video interactions and notifications

All routes below use the verified AuthKit bearer token for member-specific actions. The server derives the acting user from the token; clients must not submit an owner ID.

| Method | Route | Behavior |
|---|---|---|
| POST | `/api/social/videos/:videoId/like` | Idempotently like a published public video |
| DELETE | `/api/social/videos/:videoId/like` | Remove the current member's like |
| GET | `/api/social/videos/:videoId/comments?limit=20` | List visible comments |
| POST | `/api/social/videos/:videoId/comments` | Create a comment or reply using `body` and optional `parentId` |
| POST | `/api/social/videos/:videoId/save` | Save a published public video |
| DELETE | `/api/social/videos/:videoId/save` | Remove a saved video |
| GET | `/api/social/me/notifications?limit=25` | Retrieve the authenticated member's inbox and unread count |
| PATCH | `/api/social/me/notifications/:notificationId/read` | Mark only the authenticated member's notification as read |

Like creation and its notification are committed in one database transaction. Comment creation, reply-target validation and notification creation are also transactional. A reply target must belong to the same video. Saves and likes are idempotent through the database primary keys.

These endpoints only expose published public videos at this stage. Follow requests for private accounts, follower-only visibility, comment moderation workflows, push/email delivery, and notification pagination cursors are not implemented yet.

## Verification required before production

The repository CI syntax check does not prove database behavior. Before production, run these against a disposable PostgreSQL database after applying the migration:

1. Two identical like requests create one like and one notification.
2. Unliking removes only the caller's like.
3. A reply referencing a comment on another video is rejected.
4. A user cannot mark another user's notification as read.
5. Duplicate saves remain a single row.
6. Missing, malformed and expired AuthKit tokens are rejected for all member routes.

Do not use production user data for destructive integration tests.


## Social API v3: recommendation event ingestion

| Method | Route | Behavior |
|---|---|---|
| POST | `/api/social/videos/:videoId/events` | Record an authenticated impression, play, completion, rewatch, share, skip or not-interested signal |

The route derives the member ID from the verified AuthKit token, accepts only published public videos, validates the event type against the database constraint, and bounds `watchMs` to an integer from 0 to 900000. It writes to `gm_video_events`; it does not claim to rank or personalize the feed yet. Clients should send one impression per actual feed exposure and avoid generating events on every render.

## Social API v4: personalized recommendation feed

| Method | Route | Behavior |
|---|---|---|
| GET | `/api/social/recommendations?limit=12` | Return a ranked feed for the authenticated member |

The baseline ranker uses PostgreSQL event data and creator-follow relationships. It combines freshness, the member's observed watch duration and completion, rewatches, shares and skips, creator affinity, and recent aggregate completion/share/exposure signals. A video marked `not_interested` by the member in the preceding 30 days is suppressed. The endpoint returns a ranking version and a reason code for each item.

This is an explainable baseline ranking algorithm, not a trained machine-learning model. It does not yet use declared interest/topic profiles, language preferences, collaborative filtering, diversity constraints, creator fairness constraints, or moderation risk scores. It is intentionally separate from the chronological `/api/social/feed` endpoint. The route requires a valid AuthKit bearer token and returns only published public videos from the preceding 90 days, excluding the member's own uploads.

### Recommendation validation before production

Use a disposable PostgreSQL database with representative synthetic accounts and videos. Verify that:
1. Missing/invalid AuthKit tokens are rejected.
2. The endpoint returns no private, processing, rejected, deleted, or own videos.
3. A recent `not_interested` event suppresses only that member's candidate.
4. Followed creators receive the documented affinity contribution.
5. Completion/watch and skip signals change scores in the expected direction.
6. Freshness decays as publication age increases.
7. The limit is clamped to 1–30 and response ordering is stable for equal scores.
8. Query latency and query plans are measured with production-like event volume; add/adjust indexes only from measured plans.

The endpoint has been committed as code, but database behavior and ranking quality must be tested against a configured PostgreSQL instance before production use.


### Recommendation ranking v1.1

The baseline recommendation query also considers public engagement from the last seven days: likes and visible comments. These are aggregate freshness signals, not personalized endorsements, and are combined with viewer watch/completion/rewatch/share/skip history, followed creators, freshness and recent global video events. The score remains a transparent heuristic; it is not a trained model. Candidate selection is capped at the newest 600 eligible public videos, so this first version is not a complete discovery index. Validate ranking quality, query plans and diversity against a disposable PostgreSQL dataset before production.
