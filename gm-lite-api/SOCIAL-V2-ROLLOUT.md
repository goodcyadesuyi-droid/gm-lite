# G.M LITE social schema v2 rollout

## Order

1. Back up the staging PostgreSQL database and confirm the restore procedure.
2. Apply `gm-lite-api/schema-social-v1.sql`.
3. Apply `gm-lite-api/schema-social-v2.sql`.
4. Run the checks below and inspect the created indexes.
5. Deploy the matching authenticated API routes and moderation workers before exposing stories, blocks, reports, hashtags, playlists, reposts or verification in the client.

## Migration behavior

- Both migrations are additive and use the `gm_` namespace.
- V2 does not alter existing LIVE tables or existing video rows.
- Stories default to a 24-hour expiry. Expired rows are not automatically deleted by this migration; a scheduled cleanup job must delete expired rows after the product's retention policy is confirmed.
- Reports enter a pending review queue. Creating a report does not automatically suspend an account or remove content.
- Verification is review-based. Only one pending request per user is allowed; a user can submit again after a request is approved or rejected.
- The schema is not a substitute for API authorization. Every route must derive the actor from the verified AuthKit session, enforce visibility and mutual-block rules, and ensure playlist/story ownership before writes.

## Post-migration smoke checks

Run these queries in staging:

```sql
SELECT to_regclass('public.gm_stories') AS stories,
       to_regclass('public.gm_user_blocks') AS blocks,
       to_regclass('public.gm_reports') AS reports,
       to_regclass('public.gm_hashtags') AS hashtags,
       to_regclass('public.gm_playlists') AS playlists,
       to_regclass('public.gm_reposts') AS reposts,
       to_regclass('public.gm_verification_requests') AS verification;

SELECT indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname LIKE 'gm_%'
ORDER BY indexname;
```

Do not run production migrations until staging tests, authorization tests, backup and restore validation, and API deployment are complete.
