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



## Social API v4: private-account follow requests

Apply the additive migration after v1:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f gm-lite-api/schema-social-v2-private-follows.sql
```

| Method | Route | Behavior |
|---|---|---|
| POST | `/api/social/follows/:userId` | Follow a public account or create a pending request for a private account |
| GET | `/api/social/me/follow-requests?limit=25` | List pending requests addressed to the authenticated account |
| POST | `/api/social/me/follow-requests/:requestId/approve` | Approve a request and create the follower relationship atomically |
| DELETE | `/api/social/me/follow-requests/:requestId` | Reject a pending request |

The request owner is always derived from the verified AuthKit subject. Approval locks the pending request and inserts the follow relationship in one transaction. Duplicate requests are idempotent; a previously rejected request may be submitted again. Notifications use the existing `follow` kind with `entity_type='follow_request'` and a payload status, avoiding a change to the existing notification-kind constraint.

**Visibility boundary:** the feed query, shared published-video lookup, and comment creation now check the approved follower relationship for private profiles and `followers` visibility. Anonymous public comment reads cannot access private/follower-only videos. The media playback URL itself is still not a signed or entitlement-checked delivery layer; before production, object-storage/CDN delivery must enforce the same authorization. Do not expose raw object-storage URLs.

## Verification required

Run the v1 and v2 migrations on a disposable PostgreSQL database, then verify: request creation for private profiles; direct follow for public profiles; duplicate request idempotency; only the target account can list/approve/reject; approval creates exactly one follow; rejection creates no follow; and invalid/expired AuthKit tokens are rejected. These runtime checks have not been performed by this change.


## Vercel deployment configuration note

The Vercel GitHub integration reported a schema validation failure because the nested `gm-lite/vercel.json` explicitly set `framework: "other"`, which is not accepted by the current project schema. The feature branch removes that unsupported override and lets Vercel detect the static HTML/PWA project from its configured root directory. This is a configuration correction only; a successful deployment still requires a fresh Vercel build result.


### Private-video comment reads (follow-up)

`GET /api/social/videos/:videoId/comments` accepts an optional AuthKit bearer token. When supplied, the token is verified and the viewer identity is passed to the same published-video visibility check used by other social actions. Approved followers can therefore read comments on private-profile and followers-only videos. Anonymous requests remain limited to public videos; an invalid supplied token returns 401 rather than silently falling back to anonymous access. This endpoint still requires the database migration and a configured AuthKit client ID.

## Operator status correction — 2026-12-19

This section is the current status authority for the private-account work in this branch. Earlier v2/v3 paragraphs above describe the feature state at the time they were written and are superseded where they conflict with the later v4 and private-comment follow-up sections.

### Implemented in this branch (pending merge and production verification)

- Public-account follow and private-account follow-request creation.
- Authenticated pending-request inbox, target-owner-only approval, and rejection.
- Approval writes the accepted follow relationship transactionally.
- Feed lookup, shared published-video lookup, and comment creation enforce private-profile and followers visibility using the approved follow relationship.
- Comment reads accept an optional verified AuthKit bearer token: anonymous reads are public-only; authenticated approved followers may read private/followers-only video comments; an invalid supplied token fails closed with HTTP 401.
- gm-lite/vercel.json removes the unsupported framework: other override.

### Required database migration order

Apply both migrations to the same PostgreSQL database, in order, before testing the social routes:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f gm-lite-api/schema-social-v1.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f gm-lite-api/schema-social-v2-private-follows.sql
```

Take a backup first. Use a disposable database for integration tests. Do not run destructive tests against production data.

### Still not implemented or not production-verified

- Entitlement-checked signed media delivery at the object-storage/CDN layer. The API visibility checks do not make a publicly reachable media URL private.
- Real PostgreSQL integration tests for the migrations, follow request lifecycle, feed visibility, and comment visibility.
- End-to-end AuthKit tests using real configured issuer/JWKS and representative expired/invalid tokens.
- Push/email delivery, recommendation ranking, secure upload/transcoding, and the broader messaging/payments/admin product scope.
- A successful fresh Vercel deployment of the updated configuration.

### CI and deployment interpretation

The current GitHub Actions run checks JavaScript syntax and the existing static HTML/PWA validation. It does not provision PostgreSQL, apply migrations, call WorkOS, exercise authorization behavior, or prove media entitlement. A passing CI run must not be described as a database or production integration test.

The nested Vercel project root must remain configured to the intended gm-lite application directory. After this pull request is merged, trigger a fresh deployment and inspect the Vercel result; the prior gm-lite check was failing while the separate gm-lite-social deployment check was successful. Do not change project roots or replace the existing application merely to make the check green.