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



## Social API v4: personalized For You recommendations

| Method | Route | Behavior |
|---|---|---|
| GET | `/api/social/recommendations?limit=12&offset=0` | Return an authenticated member's ranked public-video candidates |

This deterministic baseline ranks from first-party PostgreSQL records. It combines recent creator affinity derived from watch events, likes and visible comments; a follow bonus; recent public likes/comments; and a freshness term. Videos marked `not_interested` by the current member in the last 30 days are excluded. The member's own uploads and videos from private profiles are excluded. The response includes `liked_by_me`, `saved_by_me`, a reason code, `rankingVersion`, and offset pagination metadata.

This is not a trained machine-learning model and does not yet implement topic embeddings, exploration/diversity constraints, abuse-quality penalties, Redis caching, or stable cursor pagination. Offset pagination is intended for the current baseline only; ranking can shift as new activity arrives. The endpoint requires a valid AuthKit bearer token and the social v1 migration. It does not expose scores for other users.

## Recommendation verification before production

Run against a disposable PostgreSQL database with synthetic accounts/videos:
1. Unauthenticated and expired-token requests return 401.
2. Own uploads and private-profile videos are absent.
3. A recent not-interested event excludes only that member's video candidate.
4. Followed creators receive the follow signal.
5. Completion, rewatch, share, like and visible-comment activity affect creator affinity.
6. Unpublished, follower-only and deleted videos never appear.
7. Empty candidate sets return an empty list with `hasMore=false`.
8. Explain reason codes and pagination remain consistent with returned rows.

Do not treat a successful syntax check as proof of SQL correctness or recommendation quality.
