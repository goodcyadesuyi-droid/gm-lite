import { randomInt } from 'node:crypto';
import { cleanText, getDb, requireUser } from '../../lib/live.js';

function send(res, status, body) { return res.status(status).json(body); }
function asyncRoute(handler) {
  return async (req, res) => {
    const allowed = (process.env.CORS_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean);
    const origin = req.headers.origin;
    if (origin && allowed.length && !allowed.includes(origin)) return send(res, 403, { error: 'Origin not allowed' });
    if (origin && allowed.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, POST, DELETE, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(204).end();
    try { await handler(req, res); }
    catch (error) {
      if (error.message === 'UNAUTHORIZED') return send(res, 401, { error: 'Sign in to G.M LITE first.' });
      if (error.message === 'AUTH_NOT_CONFIGURED') return send(res, 503, { error: 'Authentication is not configured.' });
      if (error.message === 'DATABASE_NOT_CONFIGURED') return send(res, 503, { error: 'The G.M LITE database is not connected.' });
      if (error.code === '23505') return send(res, 409, { error: 'That username or account already exists.' });
      console.error('G.M LITE social API:', error);
      return send(res, 500, { error: 'The social request could not be completed.' });
    }
  };
}

async function ensureUser(db, user) {
  await db.query(
    `INSERT INTO users(id,status) VALUES($1,'active')
     ON CONFLICT(id) DO UPDATE SET updated_at=NOW()`,
    [user.id]
  );
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = 'GML-' + String(randomInt(0, 1_000_000_000)).padStart(9, '0');
    const inserted = await db.query(
      `INSERT INTO gm_public_user_ids(user_id, public_id)
       VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING public_id`,
      [user.id, candidate]
    );
    if (inserted.rowCount) return inserted.rows[0].public_id;
    const existing = await db.query(
      'SELECT public_id FROM gm_public_user_ids WHERE user_id=$1',
      [user.id]
    );
    if (existing.rowCount) return existing.rows[0].public_id;
  }
  throw new Error('PUBLIC_ID_ALLOCATION_FAILED');
}

export default asyncRoute(async (req, res) => {
  const path = new URL(req.url, 'https://gm-lite.invalid').pathname
    .replace(/\/+$/, '').split('/').filter(Boolean).slice(2);
  const db = getDb();

  // Public profile lookup exposes the stable public G.M LITE ID, never the WorkOS subject.
  if (path.length === 2 && path[0] === 'profile' && req.method === 'GET') {
    const username = cleanText(path[1], 30).toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(username)) return send(res, 400, { error: 'Invalid username.' });
    const result = await db.query(
      `SELECT p.username,p.display_name,p.bio,p.avatar_key,p.is_private,p.created_at,
        ids.public_id AS public_user_id,
        (SELECT COUNT(*)::int FROM follows f WHERE f.followed_id=p.user_id) AS followers,
        (SELECT COUNT(*)::int FROM follows f WHERE f.follower_id=p.user_id) AS following,
        (SELECT COUNT(*)::int FROM videos v WHERE v.creator_id=p.user_id AND v.status='published') AS videos
       FROM profiles p JOIN gm_public_user_ids ids ON ids.user_id=p.user_id
       WHERE lower(p.username)=lower($1)`,
      [username]
    );
    if (!result.rowCount) return send(res, 404, { error: 'Profile not found.' });
    return send(res, 200, { profile: result.rows[0] });
  }

  // Following is private to the signed-in member; Trending and For You remain public.
  if (path.length === 1 && path[0] === 'feed' && req.method === 'GET' && req.query?.feed === 'following') {
    const member = await requireUser(req);
    await ensureUser(db, member);
    const cursor = req.query?.before ? new Date(req.query.before) : null;
    if (cursor && Number.isNaN(cursor.getTime())) return send(res, 400, { error: 'Invalid feed cursor.' });
    const limit = Math.min(Math.max(Number.parseInt(req.query?.limit || '10', 10) || 10, 1), 20);
    const result = await db.query(
      `SELECT v.id,v.creator_id,v.caption,v.playback_key,v.thumbnail_key,v.mime_type,v.duration_ms,v.published_at,
        p.username,p.display_name,p.avatar_key,
        (SELECT COUNT(*)::int FROM video_likes l WHERE l.video_id=v.id) AS likes,
        EXISTS(SELECT 1 FROM video_likes mine WHERE mine.video_id=v.id AND mine.user_id=$1) AS liked,
        true AS followed
       FROM videos v JOIN profiles p ON p.user_id=v.creator_id
       JOIN follows f ON f.followed_id=v.creator_id AND f.follower_id=$1
       WHERE v.status='published' AND v.visibility='public'
         AND ($2::timestamptz IS NULL OR v.published_at < $2)
       ORDER BY v.published_at DESC NULLS LAST,v.created_at DESC
       LIMIT $3`,
      [member.id, cursor ? cursor.toISOString() : null, limit]
    );
    const nextCursor = result.rows.length ? result.rows[result.rows.length - 1].published_at : null;
    return send(res, 200, { videos: result.rows, nextCursor, hasMore: result.rows.length === limit });
  }

  // Trending ranks real public posts by recent likes and comments; no seeded/sample content.
  if (path.length === 1 && path[0] === 'feed' && req.method === 'GET' && req.query?.feed === 'trending') {
    const limit = Math.min(Math.max(Number.parseInt(req.query?.limit || '10', 10) || 10, 1), 20);
    const result = await db.query(
      `SELECT v.id,v.creator_id,v.caption,v.playback_key,v.thumbnail_key,v.mime_type,v.duration_ms,v.published_at,
        p.username,p.display_name,p.avatar_key,
        (SELECT COUNT(*)::int FROM video_likes l WHERE l.video_id=v.id) AS likes,
        false AS liked,false AS followed,
        ((SELECT COUNT(*) FROM video_likes l WHERE l.video_id=v.id) * 3 +
         (SELECT COUNT(*) FROM comments c WHERE c.video_id=v.id AND c.status='visible') * 2) AS trend_score
       FROM videos v JOIN profiles p ON p.user_id=v.creator_id
       WHERE v.status='published' AND v.visibility='public'
         AND v.published_at >= NOW() - INTERVAL '7 days'
       ORDER BY trend_score DESC,v.published_at DESC NULLS LAST
       LIMIT $1`,
      [limit]
    );
    return send(res, 200, { videos: result.rows, nextCursor: null, hasMore: false });
  }

  // The For You feed is public: guests can read public posts without a WorkOS session.
  if (path.length === 1 && path[0] === 'feed' && req.method === 'GET') {
    const cursor = req.query?.before ? new Date(req.query.before) : null;
    if (cursor && Number.isNaN(cursor.getTime())) return send(res, 400, { error: 'Invalid feed cursor.' });
    const limit = Math.min(Math.max(Number.parseInt(req.query?.limit || '10', 10) || 10, 1), 20);
    const result = await db.query(
      `SELECT v.id,v.creator_id,v.caption,v.playback_key,v.thumbnail_key,v.mime_type,v.duration_ms,v.published_at,
        p.username,p.display_name,p.avatar_key,
        (SELECT COUNT(*)::int FROM video_likes l WHERE l.video_id=v.id) AS likes,
        false AS liked,false AS followed
       FROM videos v JOIN profiles p ON p.user_id=v.creator_id
       WHERE v.status='published' AND v.visibility='public'
         AND ($1::timestamptz IS NULL OR v.published_at < $1)
       ORDER BY v.published_at DESC NULLS LAST,v.created_at DESC
       LIMIT $2`,
      [cursor ? cursor.toISOString() : null, limit]
    );
    const nextCursor = result.rows.length ? result.rows[result.rows.length - 1].published_at : null;
    return send(res, 200, { videos: result.rows, nextCursor, hasMore: result.rows.length === limit });
  }

  const user = await requireUser(req);
  await ensureUser(db, user);

  if (path.length === 1 && path[0] === 'me' && req.method === 'GET') {
    const result = await db.query(
      `SELECT u.id,ids.public_id AS public_user_id,p.username,p.display_name,p.bio,p.avatar_key,p.is_private,p.created_at,
        (SELECT COUNT(*)::int FROM follows f WHERE f.followed_id=u.id) AS followers,
        (SELECT COUNT(*)::int FROM follows f WHERE f.follower_id=u.id) AS following,
        (SELECT COUNT(*)::int FROM videos v WHERE v.creator_id=u.id AND v.status='published') AS videos
       FROM users u LEFT JOIN gm_public_user_ids ids ON ids.user_id=u.id
       LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=$1`, [user.id]
    );
    return send(res, 200, { profile: result.rows[0] || { id: user.id, needsSetup: true } });
  }

  if (path.length === 1 && path[0] === 'profile' && req.method === 'PATCH') {
    const username = cleanText(req.body?.username, 30);
    const displayName = cleanText(req.body?.displayName, 48);
    const bio = cleanText(req.body?.bio, 160);
    if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) return send(res, 400, { error: 'Username must be 3–30 letters, numbers or underscores.' });
    if (!displayName) return send(res, 400, { error: 'Display name is required.' });
    const result = await db.query(
      `INSERT INTO profiles(user_id,username,display_name,bio)
       VALUES($1,$2,$3,$4)
       ON CONFLICT(user_id) DO UPDATE SET username=EXCLUDED.username,
         display_name=EXCLUDED.display_name,bio=EXCLUDED.bio,updated_at=NOW()
       RETURNING user_id,username,display_name,bio,avatar_key,is_private,created_at,updated_at`,
      [user.id, username.toLowerCase(), displayName, bio]
    );
    return send(res, 200, { profile: result.rows[0] });
  }

  if (path.length === 2 && path[0] === 'follow' && req.method === 'POST') {
    const targetId = cleanText(path[1], 200);
    if (!targetId || targetId === user.id) return send(res, 400, { error: 'You cannot follow this account.' });
    const target = await db.query('SELECT id FROM users WHERE id=$1 AND status=\'active\'', [targetId]);
    if (!target.rowCount) return send(res, 404, { error: 'Account not found.' });
    const result = await db.query(
      `INSERT INTO follows(follower_id,followed_id) VALUES($1,$2)
       ON CONFLICT(follower_id,followed_id) DO NOTHING RETURNING follower_id`,
      [user.id, targetId]
    );
    return send(res, 200, { following: true, created: Boolean(result.rowCount) });
  }

  if (path.length === 2 && path[0] === 'follow' && req.method === 'DELETE') {
    const targetId = cleanText(path[1], 200);
    if (!targetId || targetId === user.id) return send(res, 400, { error: 'Invalid account.' });
    const result = await db.query('DELETE FROM follows WHERE follower_id=$1 AND followed_id=$2 RETURNING follower_id', [user.id, targetId]);
    return send(res, 200, { following: false, deleted: Boolean(result.rowCount) });
  }

  if (path.length === 2 && path[0] === 'like' && req.method === 'POST') {
    const videoId = cleanText(path[1], 64);
    const result = await db.query(
      `WITH target AS (
         SELECT id,creator_id FROM videos
         WHERE id=$1::uuid AND status='published' AND visibility='public'
       ), added AS (
         INSERT INTO video_likes(user_id,video_id)
         SELECT $2,id FROM target
         ON CONFLICT(user_id,video_id) DO NOTHING RETURNING video_id
       ), notice AS (
         INSERT INTO notifications(recipient_id,actor_id,kind,entity_id)
         SELECT target.creator_id,$2,'like',target.id::text
         FROM target JOIN added ON added.video_id=target.id
         WHERE target.creator_id <> $2 RETURNING id
       )
       SELECT EXISTS(SELECT 1 FROM target) AS accessible,
              EXISTS(SELECT 1 FROM added) AS created`,
      [videoId, user.id]
    );
    if (!result.rows[0]?.accessible) return send(res, 404, { error: 'Video not found or unavailable.' });
    return send(res, 200, { liked: true, created: result.rows[0].created });
  }

  if (path.length === 2 && path[0] === 'like' && req.method === 'DELETE') {
    const videoId = cleanText(path[1], 64);
    const result = await db.query(
      `DELETE FROM video_likes l USING videos v
       WHERE l.video_id=v.id AND l.video_id=$1::uuid AND l.user_id=$2
         AND v.status='published' AND v.visibility='public'
       RETURNING l.video_id`,
      [videoId, user.id]
    );
    return send(res, 200, { liked: false, deleted: Boolean(result.rowCount) });
  }

  if (path.length === 2 && path[0] === 'comments' && req.method === 'GET') {
    const videoId = cleanText(path[1], 64);
    const limit = Math.min(Math.max(Number.parseInt(req.query?.limit || '20', 10) || 20, 1), 50);
    const before = req.query?.before ? new Date(req.query.before) : null;
    if (before && Number.isNaN(before.getTime())) return send(res, 400, { error: 'Invalid comments cursor.' });
    const video = await db.query(
      "SELECT id FROM videos WHERE id=$1::uuid AND status='published' AND visibility='public'",
      [videoId]
    );
    if (!video.rowCount) return send(res, 404, { error: 'Video not found or unavailable.' });
    const result = await db.query(
      `SELECT c.id,c.video_id,c.parent_id,c.body,c.created_at,
        p.username,p.display_name,p.avatar_key
       FROM comments c JOIN profiles p ON p.user_id=c.author_id
       WHERE c.video_id=$1::uuid AND c.status='visible'
         AND ($2::timestamptz IS NULL OR c.created_at < $2)
       ORDER BY c.created_at DESC LIMIT $3`,
      [videoId, before ? before.toISOString() : null, limit]
    );
    const nextCursor = result.rows.length ? result.rows[result.rows.length - 1].created_at : null;
    return send(res, 200, { comments: result.rows, nextCursor, hasMore: result.rows.length === limit });
  }

  if (path.length === 2 && path[0] === 'comments' && req.method === 'POST') {
    const videoId = cleanText(path[1], 64);
    const body = cleanText(req.body?.body, 2000);
    const parentId = req.body?.parentId ? cleanText(req.body.parentId, 64) : null;
    if (!body) return send(res, 400, { error: 'Comment cannot be empty.' });
    const result = await db.query(
      `WITH target AS (
         SELECT id,creator_id FROM videos
         WHERE id=$1::uuid AND status='published' AND visibility='public'
       ), parent AS (
         SELECT c.id,c.author_id FROM comments c JOIN target t ON t.id=c.video_id
         WHERE c.id=$2::uuid AND c.status='visible'
       ), added AS (
         INSERT INTO comments(video_id,author_id,parent_id,body)
         SELECT target.id,$3,parent.id,$4 FROM target
         LEFT JOIN parent ON ($2::uuid IS NULL OR parent.id IS NOT NULL)
         WHERE $2::uuid IS NULL OR parent.id IS NOT NULL
         RETURNING id,video_id,parent_id,body,created_at
       ), notice AS (
         INSERT INTO notifications(recipient_id,actor_id,kind,entity_id)
         SELECT target.creator_id,$3,'comment',target.id::text
         FROM target JOIN added ON added.video_id=target.id
         WHERE target.creator_id <> $3 RETURNING id
       )
       SELECT EXISTS(SELECT 1 FROM target) AS accessible,
              EXISTS(SELECT 1 FROM parent) AS parent_exists,
              (SELECT row_to_json(added) FROM added) AS comment`,
      [videoId, parentId, user.id, body]
    );
    const row = result.rows[0];
    if (!row?.accessible) return send(res, 404, { error: 'Video not found or unavailable.' });
    if (parentId && !row.parent_exists) return send(res, 400, { error: 'Reply target is not a visible comment on this video.' });
    return send(res, 201, { comment: row.comment });
  }

  if (path.length === 1 && path[0] === 'notifications' && req.method === 'GET') {
    const limit = Math.min(Math.max(Number.parseInt(req.query?.limit || '20', 10) || 20, 1), 50);
    const result = await db.query(
      `SELECT n.id,n.kind,n.entity_id,n.payload,n.read_at,n.created_at,
        p.username AS actor_username,p.display_name AS actor_display_name,p.avatar_key AS actor_avatar_key
       FROM notifications n LEFT JOIN profiles p ON p.user_id=n.actor_id
       WHERE n.recipient_id=$1 ORDER BY n.created_at DESC LIMIT $2`,
      [user.id, limit]
    );
    return send(res, 200, { notifications: result.rows });
  }

  if (path.length === 1 && path[0] === 'feed' && req.method === 'GET') {
    const cursor = req.query?.before ? new Date(req.query.before) : null;
    if (cursor && Number.isNaN(cursor.getTime())) return send(res, 400, { error: 'Invalid feed cursor.' });
    const limit = Math.min(Math.max(Number.parseInt(req.query?.limit || '10', 10) || 10, 1), 20);
    const result = await db.query(
      `SELECT v.id,v.creator_id,v.caption,v.playback_key,v.thumbnail_key,v.mime_type,v.duration_ms,v.published_at,
        p.username,p.display_name,p.avatar_key,
        (SELECT COUNT(*)::int FROM video_likes l WHERE l.video_id=v.id) AS likes,
        EXISTS(SELECT 1 FROM video_likes mine WHERE mine.video_id=v.id AND mine.user_id=$1) AS liked,
        EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=v.creator_id) AS followed
       FROM videos v JOIN profiles p ON p.user_id=v.creator_id
       WHERE v.status='published' AND v.visibility='public'
         AND ($2::timestamptz IS NULL OR v.published_at < $2)
       ORDER BY v.published_at DESC NULLS LAST,v.created_at DESC
       LIMIT $3`,
      [user.id, cursor ? cursor.toISOString() : null, limit]
    );
    const nextCursor = result.rows.length ? result.rows[result.rows.length - 1].published_at : null;
    return send(res, 200, { videos: result.rows, nextCursor, hasMore: result.rows.length === limit });
  }


  // Secure Mux direct-upload flow. Provider credentials remain server-side.
  if (path.length === 1 && path[0] === 'uploads' && req.method === 'POST') {
    const tokenId = process.env.MUX_TOKEN_ID;
    const tokenSecret = process.env.MUX_TOKEN_SECRET;
    if (!tokenId || !tokenSecret) return send(res, 503, { error: 'Video uploads are not configured yet. Mux credentials are required.' });
    const mimeType = cleanText(req.body?.mimeType, 80).toLowerCase();
    const allowedTypes = ['video/mp4', 'video/quicktime', 'video/webm'];
    if (!allowedTypes.includes(mimeType)) return send(res, 400, { error: 'Choose an MP4, MOV or WebM video.' });
    const caption = cleanText(req.body?.caption, 2200);
    const origin = req.headers.origin;
    const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean);
    const corsOrigin = origin && allowedOrigins.includes(origin) ? origin : (process.env.PUBLIC_APP_ORIGIN || '');
    if (!corsOrigin) return send(res, 503, { error: 'A verified public app origin is required for secure browser uploads.' });
    const response = await fetch('https://api.mux.com/video/v1/uploads', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(tokenId + ':' + tokenSecret).toString('base64'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ cors_origin: corsOrigin, timeout: 3600, new_asset_settings: { playback_policies: ['public'], video_quality: 'basic' } })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.data?.id || !payload.data?.url) {
      console.error('Mux direct upload creation failed:', response.status);
      return send(res, 502, { error: 'The video upload service could not create an upload.' });
    }
    const video = await db.query(
      `INSERT INTO gm_videos(creator_id,caption,media_key,mime_type,mux_upload_id,status,visibility)
       VALUES($1,$2,$3,$4,$5,'processing','private') RETURNING id,status,created_at`,
      [user.id, caption, 'mux-upload:' + payload.data.id, mimeType, payload.data.id]
    );
    return send(res, 201, { video: video.rows[0], uploadUrl: payload.data.url, uploadId: payload.data.id, expiresInSeconds: 3600 });
  }

  if (path.length === 2 && path[0] === 'uploads' && path[1] && req.method === 'GET') {
    const tokenId = process.env.MUX_TOKEN_ID, tokenSecret = process.env.MUX_TOKEN_SECRET;
    if (!tokenId || !tokenSecret) return send(res, 503, { error: 'Video uploads are not configured.' });
    const video = await db.query('SELECT id,mux_upload_id,status FROM gm_videos WHERE id=$1::uuid AND creator_id=$2', [path[1], user.id]);
    if (!video.rowCount) return send(res, 404, { error: 'Upload not found.' });
    const auth = { Authorization: 'Basic ' + Buffer.from(tokenId + ':' + tokenSecret).toString('base64') };
    const uploadResponse = await fetch('https://api.mux.com/video/v1/uploads/' + encodeURIComponent(video.rows[0].mux_upload_id), { headers: auth });
    const uploadPayload = await uploadResponse.json().catch(() => ({}));
    if (!uploadResponse.ok) return send(res, 502, { error: 'Could not check video processing status.' });
    const assetId = uploadPayload.data?.asset_id;
    if (!assetId) return send(res, 200, { video: { id: path[1], status: 'processing' } });
    const assetResponse = await fetch('https://api.mux.com/video/v1/assets/' + encodeURIComponent(assetId), { headers: auth });
    const assetPayload = await assetResponse.json().catch(() => ({}));
    if (!assetResponse.ok) return send(res, 502, { error: 'Could not retrieve processed video.' });
    const asset = assetPayload.data || {};
    const playbackId = asset.playback_ids?.find(item => item.policy === 'public')?.id;
    if (asset.status === 'ready' && playbackId) {
      const playbackUrl = 'https://stream.mux.com/' + playbackId + '.m3u8';
      const thumbnailUrl = 'https://image.mux.com/' + playbackId + '/thumbnail.jpg';
      await db.query(
        `UPDATE gm_videos SET playback_url=$1,thumbnail_key=$2,duration_ms=$3,updated_at=NOW()
         WHERE id=$4::uuid AND creator_id=$5`,
        [playbackUrl, thumbnailUrl, Number.isFinite(asset.duration) ? Math.round(asset.duration * 1000) : null, path[1], user.id]
      );
      return send(res, 200, { video: { id: path[1], status: 'ready_to_publish', playbackUrl, thumbnailUrl } });
    }
    if (asset.status === 'errored') {
      await db.query("UPDATE gm_videos SET status='rejected',updated_at=NOW() WHERE id=$1::uuid AND creator_id=$2", [path[1], user.id]);
      return send(res, 200, { video: { id: path[1], status: 'failed' } });
    }
    return send(res, 200, { video: { id: path[1], status: 'processing' } });
  }

  if (path.length === 2 && path[0] === 'uploads' && path[1] && req.method === 'PATCH') {
    const result = await db.query(
      `UPDATE gm_videos SET status='published',visibility='public',published_at=NOW(),updated_at=NOW()
       WHERE id=$1::uuid AND creator_id=$2 AND status='processing' AND playback_url IS NOT NULL
       RETURNING id,status,published_at`,
      [path[1], user.id]
    );
    if (!result.rowCount) return send(res, 409, { error: 'This upload is not ready to publish yet.' });
    return send(res, 200, { video: result.rows[0] });
  }

  return send(res, 404, { error: 'G.M LITE social endpoint not found.' });
});
