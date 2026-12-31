# G.M LITE secure video upload rollout

This increment adds an authenticated Mux Direct Upload API. Mux receives the large media bytes directly from the browser; the G.M LITE API never proxies the video body.

## Environment variables

Set these only on the server deployment:
- `MUX_TOKEN_ID`: Mux API token ID.
- `MUX_TOKEN_SECRET`: Mux API token secret.
- `PUBLIC_APP_ORIGIN`: exact HTTPS origin of the deployed G.M LITE web app (for example `https://gmlite.us.mw` once its DNS is verified).
- `CORS_ORIGIN`: comma-separated exact trusted origins. The request Origin must match one entry, or PUBLIC_APP_ORIGIN is used as the configured Mux CORS origin.

Never put Mux credentials in a `NEXT_PUBLIC_` or other browser-exposed variable.

## Database migration

Back up the database and apply the base social schema first, then:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f gm-lite-api/schema-social-v4-media.sql
```

The migration only adds `mime_type` and `mux_upload_id` plus a partial unique index to `gm_videos`. It does not alter LIVE tables.

## API contract

All endpoints require a verified WorkOS/AuthKit bearer token.

1. `POST /api/social/uploads` JSON: `{"mimeType":"video/mp4","caption":"..."}`
   - Accepts `video/mp4`, `video/quicktime`, or `video/webm`.
   - Returns a short-lived Mux upload URL and a private processing video ID.
2. Client sends the file bytes to the returned Mux URL using the upload method required by Mux (currently PUT for standard direct uploads). The media body does not pass through G.M LITE.
3. `GET /api/social/uploads/:videoId` checks Mux upload/asset status for the authenticated owner. When ready, it stores the public playback URL and thumbnail URL in the owned video row and returns `ready_to_publish`.
4. `PATCH /api/social/uploads/:videoId` publishes only an owned video with a stored playback URL.

## Important production boundaries

- Configure Mux token credentials and exact CORS origins before enabling uploads.
- Apply and verify the migration in staging before deployment.
- This first increment uses authenticated polling for asset readiness; a signed Mux webhook worker is still recommended for reliable asynchronous state updates.
- The client Create Studio is not yet wired to these endpoints in this increment. Do not claim upload UX is complete until the browser upload, progress, retry, status polling and publish flow are connected and tested.
- Moderation, copyright/authorized-audio checks, quotas, duration/size enforcement at the edge, private playback policies and CDN policy still need implementation before broad public launch.
- The current public playback policy is explicit in the provider request. Review privacy/product policy before using it for sensitive or restricted posts.
- No production database migration or real Mux upload was run in this change because credentials and a staging database were not available to this run.
