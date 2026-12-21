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

These endpoints only expose published public videos at this stage.

The public and following feed query also excludes creators whose profile is private. Follow requests for private accounts are not implemented, so this conservative rule prevents their posts from appearing through either feed until an approved-request workflow exists. Follow requests for private accounts, follower-only visibility, comment moderation workflows, push/email delivery, and notification pagination cursors are not implemented yet.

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



## Private-profile feed and metadata privacy hardening

Public feed queries must exclude videos owned by profiles where `gm_profiles.is_private = TRUE`, even if a video row is individually marked public. Until approved-follower feed access is implemented and tested, this branch intentionally fails closed for private creators in both For You and Following feeds. Public profile responses report zero videos for private profiles and count only published videos with public visibility for public profiles; this avoids leaking the existence/count of hidden uploads. This does not replace authorization on playback URLs or object storage: media must remain private and be served only through short-lived, server-authorized playback URLs.


## Social foundation v2: stories, safety, discovery and creator collections

The additive migration `gm-lite-api/schema-social-v2.sql` extends v1 without changing existing LIVE tables. Apply it only after v1 and after taking a database backup:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f gm-lite-api/schema-social-v2.sql
```

It adds:

- `gm_stories`, `gm_story_views`, `gm_story_reactions`: expiring story metadata, viewer lists and reactions. Stories default to a 24-hour lifetime; feed queries must always filter `status='published' AND expires_at > NOW()`.
- `gm_user_blocks`: directional block relationships. Every profile, feed, search, comment and messaging query must exclude blocked relationships in both directions.
- `gm_reports`: a durable moderation queue with review states. A report is an intake record, not an automatic suspension or content removal.
- `gm_hashtags`, `gm_video_hashtags`: normalized hashtag discovery and video links.
- `gm_playlists`, `gm_playlist_videos`: creator-owned ordered video collections.
- `gm_video_reposts`: idempotent repost relationships.
- `gm_verification_requests`: human-reviewed verification requests; approval must be an explicit admin action.

### Required service behavior not implied by the schema

The migration creates persistence only; it does not claim these features are wired to the client or API. Before exposing these tables, implement authenticated routes that derive user IDs from the verified AuthKit subject, enforce ownership and visibility, and check block relationships in both directions. Admin review routes must require a separate admin authorization check and write audit events. Story cleanup must be a scheduled worker that marks expired rows and deletes their object-storage assets; the database cannot delete CDN/object-storage files by itself. Never expose private story or video object keys as public URLs.

### Safe verification plan

Run against a disposable PostgreSQL database after applying v1 and v2:

1. A story is excluded from the active feed after `expires_at` and its viewer/reaction rows cascade when metadata is purged.
2. A block in either direction prevents feed/profile discovery and new direct interactions.
3. A report creates a pending moderation item but does not automatically suspend a user or remove a video.
4. Hashtags are stored lowercase and duplicate video/tag links are rejected by the primary key.
5. Playlist positions cannot duplicate within one playlist, and users cannot modify another creator's playlist through the API.
6. Reposting the same video twice remains one row; un-reposting affects only the caller.
7. Only an authorized reviewer can change verification/report status.

No migration has been run against the connected production database in this increment. Do not apply it to production until the backup, API authorization, and integration tests are complete.


## Safety API routes added with social foundation v2

These routes are implemented in `gm-lite-api/server.js` and require a valid AuthKit bearer token:

| Method | Route | Behavior |
|---|---|---|
| POST | `/api/social/blocks/:userId` | Block a known profile; removes follows in both directions |
| DELETE | `/api/social/blocks/:userId` | Unblock an account blocked by the caller |
| GET | `/api/social/me/blocks` | List the caller's blocked accounts |
| POST | `/api/social/reports` | Submit a deduplicated moderation report |

Block relationships are checked in the For You/Following feed, follow creation, video lookup for likes/saves/events, and comment creation. CORS preflight now permits the API's existing PUT, PATCH and DELETE methods. The report endpoint validates target categories and reason codes, and creates a pending review item only; it never automatically penalizes the reported account.

The block/report routes depend on the v2 migration being applied to the API's PostgreSQL database first. The story, hashtag, playlist, repost and verification tables are persistence foundations only; matching routes and background workers are not implemented yet. Public profile lookup and the separate Supabase messaging client still need their own block-aware authorization checks before claiming complete block enforcement across every surface.
