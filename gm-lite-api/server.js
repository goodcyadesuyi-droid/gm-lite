import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pg from 'pg';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const app = express();
const PORT = Number(process.env.PORT || 10000);
const { Pool } = pg;
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes('render.com') ? { rejectUnauthorized: false } : undefined,
  max: 5
}) : null;
const livekitReady = Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET);
const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean);
let workosDiscovery;
let workosJwks;

async function authenticatedUser(req, res, next) {
  try {
    const clientId = process.env.WORKOS_CLIENT_ID;
    if (!clientId) return res.status(503).json({ error: 'Authentication is not configured. Set WORKOS_CLIENT_ID before enabling account actions.' });
    const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    if (!match) return res.status(401).json({ error: 'Sign in to G.M LITE to continue.' });
    if (!workosDiscovery) {
      workosDiscovery = fetch(`https://api.workos.com/user_management/${encodeURIComponent(clientId)}/.well-known/openid-configuration`)
        .then(async response => { if (!response.ok) throw new Error('WorkOS discovery failed'); return response.json(); });
    }
    const config = await workosDiscovery;
    if (!workosJwks) workosJwks = createRemoteJWKSet(new URL(config.jwks_uri));
    const { payload } = await jwtVerify(match[1], workosJwks, { issuer: config.issuer });
    if (payload.client_id !== clientId || typeof payload.sub !== 'string' || !payload.sub) {
      return res.status(401).json({ error: 'Your sign-in session could not be verified.' });
    }
    req.member = { id: payload.sub, name: clean(payload.name || payload.email || 'G.M LITE Member', 48) || 'G.M LITE Member' };
    return next();
  } catch (error) {
    console.error('G.M LITE AuthKit verification:', error.message);
    return res.status(401).json({ error: 'Your sign-in session is invalid or expired. Please sign in again.' });
  }
}
const roomService = livekitReady ? new RoomServiceClient(
  process.env.LIVEKIT_URL.replace('wss://','https://').replace('ws://','http://'),
  process.env.LIVEKIT_API_KEY,
  process.env.LIVEKIT_API_SECRET
) : null;

if (pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS live_sessions (
      id BIGSERIAL PRIMARY KEY, room_name TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
      host_identity TEXT NOT NULL, host_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','ended')),
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), ended_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS live_chat (
      id BIGSERIAL PRIMARY KEY, room_name TEXT NOT NULL, sender_identity TEXT NOT NULL,
      sender_name TEXT NOT NULL, message TEXT NOT NULL CHECK (char_length(message) <= 500),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS live_chat_room_created_idx ON live_chat(room_name, created_at DESC);
    CREATE TABLE IF NOT EXISTS live_gifts (
      id BIGSERIAL PRIMARY KEY, room_name TEXT NOT NULL, sender_identity TEXT NOT NULL,
      sender_name TEXT NOT NULL, gift_type TEXT NOT NULL,
      gift_value INTEGER NOT NULL DEFAULT 1 CHECK (gift_value BETWEEN 1 AND 100),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS live_gifts_room_idx ON live_gifts(room_name);
  `);
}
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.includes(origin)) {
    return res.status(403).json({ error: 'This website is not allowed to access the G.M LITE LIVE API.' });
  }
  return next();
});
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin not allowed'));
  },
  methods: ['GET','POST','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization'],
  optionsSuccessStatus: 204
}));
app.use(express.json({ limit:'32kb' }));
app.use('/api/', rateLimit({ windowMs:60_000, limit:100, standardHeaders:true, legacyHeaders:false }));

const requireLiveKit = (req,res,next) => livekitReady ? next() : res.status(503).json({error:'Live streaming is not configured yet. Add LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET to the backend environment.'});
const dbReady = (req,res,next) => pool ? next() : res.status(503).json({error:'Database is not configured yet. Add DATABASE_URL to the backend environment.'});
const clean = (v,max=80) => String(v ?? '').replace(/[<>\u0000-\u001f]/g,'').trim().slice(0,max);
const safeRoom = v => clean(v,48).toLowerCase().replace(/[^a-z0-9-]/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'');

// Liveness only confirms that the Node process can answer HTTP requests.
app.get('/health', (req,res) => res.json({ok:true,service:'gm-lite-live-api'}));

// Readiness checks the dependencies required for real LIVE actions. It never
// returns connection strings, credentials, provider error details or user data.
app.get('/health/ready', async (req,res) => {
  const checks = {
    database: false,
    workos: Boolean(process.env.WORKOS_CLIENT_ID),
    livekit: livekitReady
  };
  if (pool) {
    try {
      await pool.query('SELECT 1');
      checks.database = true;
    } catch (error) {
      console.error('G.M LITE readiness database check failed:', error.message);
    }
  }
  const ready = checks.database && checks.workos && checks.livekit;
  return res.status(ready ? 200 : 503).json({
    ready,
    service:'gm-lite-live-api',
    checks
  });
});

app.get('/api/live/rooms', requireLiveKit, async (req,res) => {
  try {
    const result = await roomService.listRooms();
    const rooms = await Promise.all((result.rooms || []).map(async room => {
      let participants = [];
      try { participants = await roomService.listParticipants(room.name); } catch {}
      return { roomName:room.name, title:room.metadata || 'G.M LITE LIVE', viewers:Math.max(0,participants.length-1), participants:participants.length };
    }));
    let sessions = [];
    if(pool) {
      const q = await pool.query("SELECT room_name,title,host_name,started_at FROM live_sessions WHERE status='live' ORDER BY started_at DESC");
      sessions = q.rows;
    }
    res.json({rooms:rooms.map(r=>({...r,...(sessions.find(s=>s.room_name===r.roomName)||{})}))});
  } catch(e) { console.error('list rooms',e); res.status(502).json({error:'Could not retrieve live rooms'}); }
});

app.post('/api/live/token', authenticatedUser, requireLiveKit, dbReady, async (req,res) => {
  try {
    const role = req.body?.role === 'host' ? 'host' : 'viewer';
    const roomName = safeRoom(req.body?.roomName);
    const identity = req.member.id;
    const displayName = clean(req.member.name, 48) || 'G.M LITE Member';
    if(!roomName) return res.status(400).json({error:'A valid room name is required'});
    if (role === 'host') {
      const title = clean(req.body?.title || displayName+' is live',100) || displayName+' is live';
      const claimed = await pool.query(`INSERT INTO live_sessions(room_name,title,host_identity,host_name,status)
        VALUES($1,$2,$3,$4,'live')
        ON CONFLICT(room_name) DO UPDATE SET
          title=EXCLUDED.title,host_identity=EXCLUDED.host_identity,
          host_name=EXCLUDED.host_name,status='live',started_at=NOW(),ended_at=NULL
        WHERE live_sessions.status='ended' OR live_sessions.host_identity=EXCLUDED.host_identity
        RETURNING room_name`,[roomName,title,identity,displayName]);
      if (!claimed.rowCount) {
        return res.status(409).json({ error: 'That LIVE room is already owned by another creator.' });
      }
    } else {
      const active = await pool.query("SELECT 1 FROM live_sessions WHERE room_name=$1 AND status='live'", [roomName]);
      if (!active.rowCount) return res.status(404).json({ error: 'This LIVE room is not active.' });
    }
    const at = new AccessToken(process.env.LIVEKIT_API_KEY,process.env.LIVEKIT_API_SECRET,{identity,name:displayName,ttl:'2h'});
    at.addGrant({roomJoin:true,room:roomName,canPublish:role==='host',canSubscribe:true,canPublishData:true});
    res.json({serverUrl:process.env.LIVEKIT_URL,token:await at.toJwt(),roomName,identity,role});
  } catch(e) { console.error('token',e); res.status(500).json({error:'Could not create a live room token'}); }
});

app.post('/api/live/end', authenticatedUser, requireLiveKit, dbReady, async (req,res) => {
  const roomName=safeRoom(req.body?.roomName);
  const identity=req.member.id;
  if(!roomName) return res.status(400).json({error:'Room name required'});
  try {
    const q=await pool.query("UPDATE live_sessions SET status='ended',ended_at=NOW() WHERE room_name=$1 AND host_identity=$2 AND status='live' RETURNING room_name",[roomName,identity]);
    if(!q.rowCount) return res.status(403).json({error:'Only the room host can end this broadcast'});
    try { await roomService.deleteRoom(roomName); } catch {}
    res.json({ok:true});
  } catch(e) { console.error('end live',e); res.status(500).json({error:'Could not end broadcast'}); }
});

app.get('/api/live/:roomName/chat', dbReady, async (req,res) => {
  const room=safeRoom(req.params.roomName);
  if(!room) return res.status(400).json({error:'A valid room name is required'});
  try {
    const active=await pool.query("SELECT 1 FROM live_sessions WHERE room_name=$1 AND status='live'",[room]);
    if(!active.rowCount) return res.status(404).json({error:'This LIVE room is not active.'});
    const q=await pool.query('SELECT sender_name AS name,message,created_at FROM live_chat WHERE room_name=$1 ORDER BY created_at DESC LIMIT 50',[room]);
    res.json({messages:q.rows.reverse()});
  } catch(e){res.status(500).json({error:'Could not load chat'});}
});
app.post('/api/live/:roomName/chat', authenticatedUser, dbReady, async (req,res) => {
  const room=safeRoom(req.params.roomName), name=req.member.name, identity=req.member.id, message=clean(req.body?.message,500);
  if(!room) return res.status(400).json({error:'A valid room name is required'});
  if(!message) return res.status(400).json({error:'Message is empty'});
  try {
    const active=await pool.query("SELECT 1 FROM live_sessions WHERE room_name=$1 AND status='live'",[room]);
    if(!active.rowCount) return res.status(404).json({error:'This LIVE room is not active.'});
    const q=await pool.query('INSERT INTO live_chat(room_name,sender_identity,sender_name,message) VALUES($1,$2,$3,$4) RETURNING sender_name AS name,message,created_at',[room,identity,name,message]);
    res.status(201).json({message:q.rows[0]});
  } catch(e){res.status(500).json({error:'Could not save chat message'});}
});

app.post('/api/live/:roomName/gifts', authenticatedUser, dbReady, async (req,res) => {
  const room=safeRoom(req.params.roomName), name=req.member.name, identity=req.member.id, gift=clean(req.body?.gift||'heart',24);
  const allowed={heart:1,star:5,fire:10,crown:25};
  if(!room) return res.status(400).json({error:'A valid room name is required'});
  if(!(gift in allowed)) return res.status(400).json({error:'Unknown gift'});
  try {
    const active=await pool.query("SELECT 1 FROM live_sessions WHERE room_name=$1 AND status='live'",[room]);
    if(!active.rowCount) return res.status(404).json({error:'This LIVE room is not active.'});
    const q=await pool.query('INSERT INTO live_gifts(room_name,sender_identity,sender_name,gift_type,gift_value) VALUES($1,$2,$3,$4,$5) RETURNING gift_type,gift_value,created_at',[room,identity,name,gift,allowed[gift]]);
    res.status(201).json({ok:true,gift:q.rows[0],note:'These are free demo gifts; no payment was charged.'});
  } catch(e){res.status(500).json({error:'Could not record gift'});}
});
app.get('/api/live/leaderboard', dbReady, async (req,res) => {
  try { const q=await pool.query(`SELECT sender_identity AS identity,sender_name AS name,SUM(gift_value)::int AS points,COUNT(*)::int AS gifts FROM live_gifts WHERE created_at>NOW()-INTERVAL '7 days' GROUP BY sender_identity,sender_name ORDER BY points DESC LIMIT 20`); res.json({leaderboard:q.rows}); }
  catch(e){res.status(500).json({error:'Could not load leaderboard'});}
});


// ---- Persistent social API v1: profiles, follows and cursor-paginated feeds ----
const validUsername = value => /^[a-zA-Z0-9_]{3,24}$/.test(String(value || ''));

app.get('/api/social/profiles/:username', dbReady, async (req,res) => {
  const username = clean(req.params.username,24).toLowerCase();
  if (!validUsername(username)) return res.status(400).json({error:'Invalid username'});
  try {
    const q = await pool.query(`SELECT p.username,p.display_name,p.bio,p.avatar_url,p.is_private,p.created_at,
      (SELECT COUNT(*)::int FROM gm_follows f WHERE f.followed_id=p.user_id) AS followers,
      (SELECT COUNT(*)::int FROM gm_follows f WHERE f.follower_id=p.user_id) AS following,
      (SELECT COUNT(*)::int FROM gm_videos v WHERE v.creator_id=p.user_id AND v.status='published') AS videos
      FROM gm_profiles p WHERE lower(p.username)=lower($1)`,[username]);
    if (!q.rowCount) return res.status(404).json({error:'Profile not found'});
    res.json({profile:q.rows[0]});
  } catch(e) { console.error('profile lookup',e); res.status(500).json({error:'Could not load profile'}); }
});

app.put('/api/social/me/profile', authenticatedUser, dbReady, async (req,res) => {
  const username = clean(req.body?.username,24).toLowerCase();
  const displayName = clean(req.body?.displayName,48);
  const bio = clean(req.body?.bio,160);
  if (!validUsername(username)) return res.status(400).json({error:'Username must be 3–24 letters, numbers or underscores.'});
  try {
    const q = await pool.query(`INSERT INTO gm_profiles(user_id,username,display_name,bio)
      VALUES($1,$2,$3,$4)
      ON CONFLICT(user_id) DO UPDATE SET username=EXCLUDED.username,display_name=EXCLUDED.display_name,bio=EXCLUDED.bio,updated_at=NOW()
      RETURNING user_id,username,display_name,bio,is_private,created_at,updated_at`,
      [req.member.id,username,displayName,bio]);
    res.json({profile:q.rows[0]});
  } catch(e) {
    if (e.code === '23505') return res.status(409).json({error:'That username is already taken.'});
    console.error('profile update',e); res.status(500).json({error:'Could not save profile'});
  }
});

app.post('/api/social/follows/:userId', authenticatedUser, dbReady, async (req,res) => {
  const target = clean(req.params.userId,200);
  if (!target || target === req.member.id) return res.status(400).json({error:'You cannot follow this account.'});
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const exists = await client.query('SELECT user_id,is_private FROM gm_profiles WHERE user_id=$1 FOR SHARE',[target]);
    if (!exists.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({error:'Account not found'}); }
    if (exists.rows[0].is_private) {
      const pending = await client.query(
        `INSERT INTO gm_follow_requests(requester_id,target_id,status)
         VALUES($1,$2,'pending')
         ON CONFLICT(requester_id,target_id) DO UPDATE
           SET status='pending',updated_at=NOW()
           WHERE gm_follow_requests.status='rejected'
         RETURNING id`,
        [req.member.id,target]);
      const existing = pending.rowCount ? null : await client.query(
        'SELECT id,status FROM gm_follow_requests WHERE requester_id=$1 AND target_id=$2',
        [req.member.id,target]);
      const request = pending.rows[0] || existing?.rows[0];
      if (request?.status === 'accepted') {
        await client.query('COMMIT');
        return res.json({following:true,requested:false});
      }
      if (pending.rowCount) {
        await client.query(
          "INSERT INTO gm_notifications(recipient_id,actor_id,kind,entity_type,entity_id,payload) VALUES($1,$2,'follow','follow_request',$3,$4::jsonb)",
          [target,req.member.id,request.id,JSON.stringify({status:'pending'})]);
      }
      await client.query('COMMIT');
      return res.status(pending.rowCount ? 201 : 200).json({following:false,requested:true,created:Boolean(pending.rowCount)});
    }
    const result = await client.query('INSERT INTO gm_follows(follower_id,followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING follower_id',
      [req.member.id,target]);
    if (result.rowCount) await client.query(
      "INSERT INTO gm_notifications(recipient_id,actor_id,kind,entity_type,entity_id) VALUES($1,$2,'follow','profile',$2)",
      [target,req.member.id]);
    await client.query('COMMIT');
    res.status(result.rowCount ? 201 : 200).json({following:true,created:Boolean(result.rowCount),requested:false});
  } catch(e) {
    await client.query('ROLLBACK');
    console.error('follow',e); res.status(500).json({error:'Could not follow account'});
  } finally { client.release(); }
});

const validRequestId = value => /^[0-9a-f-]{36}$/i.test(String(value || ''));

app.get('/api/social/me/follow-requests', authenticatedUser, dbReady, async (req,res) => {
  const limit = Math.min(50,Math.max(1,Number.parseInt(req.query.limit,10)||25));
  try {
    const q = await pool.query(
      `SELECT r.id,r.requester_id,r.created_at,p.username,p.display_name,p.avatar_url
       FROM gm_follow_requests r LEFT JOIN gm_profiles p ON p.user_id=r.requester_id
       WHERE r.target_id=$1 AND r.status='pending'
       ORDER BY r.created_at DESC,r.id DESC LIMIT $2`,
      [req.member.id,limit]);
    res.json({requests:q.rows});
  } catch(e) { console.error('list follow requests',e); res.status(500).json({error:'Could not load follow requests'}); }
});

app.post('/api/social/me/follow-requests/:requestId/approve', authenticatedUser, dbReady, async (req,res) => {
  const requestId=req.params.requestId;
  if (!validRequestId(requestId)) return res.status(400).json({error:'Invalid follow request ID'});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const q=await client.query(
      "SELECT id,requester_id FROM gm_follow_requests WHERE id=$1 AND target_id=$2 AND status='pending' FOR UPDATE",
      [requestId,req.member.id]);
    if (!q.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({error:'Pending follow request not found'}); }
    const requester=q.rows[0].requester_id;
    await client.query('INSERT INTO gm_follows(follower_id,followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[requester,req.member.id]);
    await client.query("UPDATE gm_follow_requests SET status='accepted',updated_at=NOW() WHERE id=$1",[requestId]);
    await client.query(
      "INSERT INTO gm_notifications(recipient_id,actor_id,kind,entity_type,entity_id,payload) VALUES($1,$2,'follow','profile',$3,$4::jsonb)",
      [requester,req.member.id,req.member.id,JSON.stringify({status:'accepted'})]);
    await client.query('COMMIT');
    res.json({approved:true,requestId});
  } catch(e) {
    await client.query('ROLLBACK');
    console.error('approve follow request',e); res.status(500).json({error:'Could not approve follow request'});
  } finally { client.release(); }
});

app.delete('/api/social/me/follow-requests/:requestId', authenticatedUser, dbReady, async (req,res) => {
  const requestId=req.params.requestId;
  if (!validRequestId(requestId)) return res.status(400).json({error:'Invalid follow request ID'});
  try {
    const q=await pool.query(
      "UPDATE gm_follow_requests SET status='rejected',updated_at=NOW() WHERE id=$1 AND target_id=$2 AND status='pending' RETURNING id",
      [requestId,req.member.id]);
    if (!q.rowCount) return res.status(404).json({error:'Pending follow request not found'});
    res.json({rejected:true,requestId});
  } catch(e) { console.error('reject follow request',e); res.status(500).json({error:'Could not reject follow request'}); }
});

app.delete('/api/social/follows/:userId', authenticatedUser, dbReady, async (req,res) => {
  const target = clean(req.params.userId,200);
  if (!target) return res.status(400).json({error:'Account ID required'});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM gm_follows WHERE follower_id=$1 AND followed_id=$2',[req.member.id,target]);
    await client.query(
      "UPDATE gm_follow_requests SET status='rejected',updated_at=NOW() WHERE requester_id=$1 AND target_id=$2 AND status='accepted'",
      [req.member.id,target]);
    await client.query('COMMIT');
    res.json({following:false});
  } catch(e) {
    await client.query('ROLLBACK');
    console.error('unfollow',e); res.status(500).json({error:'Could not unfollow account'});
  } finally { client.release(); }
});

app.get('/api/social/feed', dbReady, async (req,res) => {
  const limit = Math.min(30,Math.max(1,Number.parseInt(req.query.limit,10)||12));
  const mode = req.query.mode === 'following' ? 'following' : 'for-you';
  const cursorTime = req.query.before;
  const cursorId = req.query.beforeId;
  if ((cursorTime && Number.isNaN(Date.parse(cursorTime))) || (cursorId && !/^[0-9a-f-]{36}$/i.test(cursorId)))
    return res.status(400).json({error:'Invalid feed cursor'});
  try {
    let viewerId = null;
    if (req.headers.authorization) {
      // Optional identity: invalid or expired tokens do not silently become another user.
      const verify = await new Promise(resolve => authenticatedUser(req,{status(code){this.code=code;return this;},json(){resolve(null);}},()=>resolve(req.member)));
      viewerId = verify?.id || null;
    }
    if (mode === 'following' && !viewerId) return res.status(401).json({error:'Sign in to view your Following feed.'});
    const values = [limit + 1,viewerId];
    let where = "v.status='published' AND v.published_at IS NOT NULL";
    where += " AND (v.visibility='public' OR (v.visibility='followers' AND EXISTS (SELECT 1 FROM gm_follows vf WHERE vf.follower_id=$2 AND vf.followed_id=v.creator_id)))";
    where += " AND (COALESCE(p.is_private,FALSE)=FALSE OR EXISTS (SELECT 1 FROM gm_follows pf WHERE pf.follower_id=$2 AND pf.followed_id=v.creator_id))";
    if (mode === 'following') where += ' AND EXISTS (SELECT 1 FROM gm_follows f WHERE f.follower_id=$2 AND f.followed_id=v.creator_id)';
    if (cursorTime && cursorId) { values.push(cursorTime,cursorId); where += ` AND (v.published_at,v.id) < (${values.length-1}::timestamptz,${values.length}::uuid)`; }
    const q = await pool.query(`SELECT v.id,v.creator_id,v.caption,v.playback_url,v.thumbnail_key,v.duration_ms,v.view_count,v.published_at,
      p.username,p.display_name,p.avatar_url,
      (SELECT COUNT(*)::int FROM gm_video_likes l WHERE l.video_id=v.id) AS likes,
      (SELECT COUNT(*)::int FROM gm_comments c WHERE c.video_id=v.id AND c.status='visible') AS comments
      FROM gm_videos v LEFT JOIN gm_profiles p ON p.user_id=v.creator_id
      WHERE ${where} ORDER BY v.published_at DESC NULLS LAST,v.id DESC LIMIT $1`,values);
    const hasMore = q.rows.length > limit;
    const videos = q.rows.slice(0,limit);
    const last = videos[videos.length-1];
    res.json({videos,nextCursor:hasMore && last ? {before:last.published_at,beforeId:last.id} : null});
  } catch(e) { console.error('social feed',e); res.status(500).json({error:'Could not load feed'}); }
});



// ---- Persistent social API v2: likes, comments, saves and notification inbox ----
const validId = value => /^[0-9a-f-]{36}$/i.test(String(value || ''));

async function publishedVideo(videoId, viewerId=null) {
  if (!validId(videoId)) return null;
  const q = await pool.query(
    `SELECT v.id,v.creator_id FROM gm_videos v
     LEFT JOIN gm_profiles p ON p.user_id=v.creator_id
     WHERE v.id=$1 AND v.status='published'
       AND (v.visibility='public' OR (v.visibility='followers' AND $2::text IS NOT NULL AND EXISTS (
         SELECT 1 FROM gm_follows f WHERE f.follower_id=$2 AND f.followed_id=v.creator_id
       )))
       AND (COALESCE(p.is_private,FALSE)=FALSE OR ($2::text IS NOT NULL AND EXISTS (
         SELECT 1 FROM gm_follows f WHERE f.follower_id=$2 AND f.followed_id=v.creator_id
       )))`,
    [videoId,viewerId]);
  return q.rows[0] || null;
}

app.post('/api/social/videos/:videoId/like', authenticatedUser, dbReady, async (req,res) => {
  const video = await publishedVideo(req.params.videoId,req.member.id);
  if (!video) return res.status(404).json({error:'Video not found'});
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      'INSERT INTO gm_video_likes(user_id,video_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING video_id',
      [req.member.id,video.id]);
    if (inserted.rowCount && video.creator_id !== req.member.id) {
      await client.query(
        "INSERT INTO gm_notifications(recipient_id,actor_id,kind,entity_type,entity_id) VALUES($1,$2,'like','video',$3)",
        [video.creator_id,req.member.id,video.id]);
    }
    const count = await client.query('SELECT COUNT(*)::int AS count FROM gm_video_likes WHERE video_id=$1',[video.id]);
    await client.query('COMMIT');
    res.status(inserted.rowCount ? 201 : 200).json({liked:true,created:Boolean(inserted.rowCount),likes:count.rows[0].count});
  } catch(e) {
    await client.query('ROLLBACK');
    console.error('like video',e); res.status(500).json({error:'Could not like video'});
  } finally { client.release(); }
});

app.delete('/api/social/videos/:videoId/like', authenticatedUser, dbReady, async (req,res) => {
  if (!validId(req.params.videoId)) return res.status(400).json({error:'Invalid video ID'});
  const video = await publishedVideo(req.params.videoId,req.member.id);
  if (!video) return res.status(404).json({error:'Video not found'});
  try {
    const result = await pool.query('DELETE FROM gm_video_likes WHERE user_id=$1 AND video_id=$2 RETURNING video_id',[req.member.id,req.params.videoId]);
    const count = await pool.query('SELECT COUNT(*)::int AS count FROM gm_video_likes WHERE video_id=$1',[req.params.videoId]);
    res.json({liked:false,deleted:Boolean(result.rowCount),likes:count.rows[0]?.count || 0});
  } catch(e) { console.error('unlike video',e); res.status(500).json({error:'Could not unlike video'}); }
});

app.get('/api/social/videos/:videoId/comments', dbReady, async (req,res) => {
  if (!validId(req.params.videoId)) return res.status(400).json({error:'Invalid video ID'});
  const limit = Math.min(50,Math.max(1,Number.parseInt(req.query.limit,10)||20));
  try {
    // Optional identity allows approved followers to read comments on private
    // and followers-only videos. Invalid supplied credentials fail closed.
    let viewerId = null;
    if (req.headers.authorization) {
      const verify = await new Promise(resolve => authenticatedUser(req,{status(){return this;},json(){resolve(null);}},()=>resolve(req.member)));
      if (!verify?.id) return res.status(401).json({error:'Your sign-in session could not be verified.'});
      viewerId = verify.id;
    }
    const video = await publishedVideo(req.params.videoId,viewerId);
    if (!video) return res.status(404).json({error:'Video not found'});
    const q = await pool.query(
      `SELECT id,author_id,parent_id,body,created_at
       FROM gm_comments WHERE video_id=$1 AND status='visible'
       ORDER BY created_at DESC,id DESC LIMIT $2`,[video.id,limit]);
    res.json({comments:q.rows});
  } catch(e) { console.error('list comments',e); res.status(500).json({error:'Could not load comments'}); }
});

app.post('/api/social/videos/:videoId/comments', authenticatedUser, dbReady, async (req,res) => {
  const body = clean(req.body?.body,2000);
  const parentId = req.body?.parentId ? String(req.body.parentId) : null;
  if (!validId(req.params.videoId)) return res.status(400).json({error:'Invalid video ID'});
  if (!body) return res.status(400).json({error:'Comment cannot be empty'});
  if (parentId && !validId(parentId)) return res.status(400).json({error:'Invalid reply target'});
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const v = await client.query(
      `SELECT v.id,v.creator_id FROM gm_videos v LEFT JOIN gm_profiles p ON p.user_id=v.creator_id
       WHERE v.id=$1 AND v.status='published'
         AND (v.visibility='public' OR (v.visibility='followers' AND EXISTS (
           SELECT 1 FROM gm_follows f WHERE f.follower_id=$2 AND f.followed_id=v.creator_id
         )))
         AND (COALESCE(p.is_private,FALSE)=FALSE OR EXISTS (
           SELECT 1 FROM gm_follows f WHERE f.follower_id=$2 AND f.followed_id=v.creator_id
         )) FOR SHARE OF v`,
      [req.params.videoId,req.member.id]);
    if (!v.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({error:'Video not found'}); }
    if (parentId) {
      const parent = await client.query("SELECT id FROM gm_comments WHERE id=$1 AND video_id=$2 AND status='visible'",[parentId,req.params.videoId]);
      if (!parent.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({error:'Reply target does not belong to this video'}); }
    }
    const inserted = await client.query(
      'INSERT INTO gm_comments(video_id,author_id,parent_id,body) VALUES($1,$2,$3,$4) RETURNING id,video_id,author_id,parent_id,body,created_at',
      [req.params.videoId,req.member.id,parentId,body]);
    const recipient = parentId
      ? (await client.query('SELECT author_id FROM gm_comments WHERE id=$1',[parentId])).rows[0]?.author_id
      : v.rows[0].creator_id;
    if (recipient && recipient !== req.member.id) {
      await client.query(
        "INSERT INTO gm_notifications(recipient_id,actor_id,kind,entity_type,entity_id,payload) VALUES($1,$2,'comment','video',$3,$4::jsonb)",
        [recipient,req.member.id,req.params.videoId,JSON.stringify({commentId:inserted.rows[0].id,parentId})]);
    }
    await client.query('COMMIT');
    res.status(201).json({comment:inserted.rows[0]});
  } catch(e) {
    await client.query('ROLLBACK');
    console.error('create comment',e); res.status(500).json({error:'Could not save comment'});
  } finally { client.release(); }
});

app.post('/api/social/videos/:videoId/save', authenticatedUser, dbReady, async (req,res) => {
  const video = await publishedVideo(req.params.videoId,req.member.id);
  if (!video) return res.status(404).json({error:'Video not found'});
  try {
    const q = await pool.query('INSERT INTO gm_video_saves(user_id,video_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING video_id',[req.member.id,video.id]);
    res.status(q.rowCount ? 201 : 200).json({saved:true,created:Boolean(q.rowCount)});
  } catch(e) { console.error('save video',e); res.status(500).json({error:'Could not save video'}); }
});

app.delete('/api/social/videos/:videoId/save', authenticatedUser, dbReady, async (req,res) => {
  if (!validId(req.params.videoId)) return res.status(400).json({error:'Invalid video ID'});
  try {
    const q = await pool.query('DELETE FROM gm_video_saves WHERE user_id=$1 AND video_id=$2 RETURNING video_id',[req.member.id,req.params.videoId]);
    res.json({saved:false,deleted:Boolean(q.rowCount)});
  } catch(e) { console.error('unsave video',e); res.status(500).json({error:'Could not remove saved video'}); }
});

app.get('/api/social/me/notifications', authenticatedUser, dbReady, async (req,res) => {
  const limit = Math.min(50,Math.max(1,Number.parseInt(req.query.limit,10)||25));
  try {
    const q = await pool.query(
      `SELECT n.id,n.kind,n.entity_type,n.entity_id,n.payload,n.read_at,n.created_at,
        p.username AS actor_username,p.display_name AS actor_display_name,p.avatar_url AS actor_avatar
       FROM gm_notifications n LEFT JOIN gm_profiles p ON p.user_id=n.actor_id
       WHERE n.recipient_id=$1 ORDER BY n.created_at DESC,n.id DESC LIMIT $2`,
      [req.member.id,limit]);
    const unread = await pool.query('SELECT COUNT(*)::int AS count FROM gm_notifications WHERE recipient_id=$1 AND read_at IS NULL',[req.member.id]);
    res.json({notifications:q.rows,unread:unread.rows[0].count});
  } catch(e) { console.error('notifications',e); res.status(500).json({error:'Could not load notifications'}); }
});

app.patch('/api/social/me/notifications/:notificationId/read', authenticatedUser, dbReady, async (req,res) => {
  if (!validId(req.params.notificationId)) return res.status(400).json({error:'Invalid notification ID'});
  try {
    const q = await pool.query(
      'UPDATE gm_notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND recipient_id=$2 RETURNING id,read_at',
      [req.params.notificationId,req.member.id]);
    if (!q.rowCount) return res.status(404).json({error:'Notification not found'});
    res.json({notification:q.rows[0]});
  } catch(e) { console.error('mark notification read',e); res.status(500).json({error:'Could not update notification'}); }
});


// ---- Persistent social API v3: authenticated recommendation event ingestion ----
const allowedVideoEvents = new Set(['impression','play','complete','rewatch','share','skip','not_interested']);

app.post('/api/social/videos/:videoId/events', authenticatedUser, dbReady, async (req,res) => {
  const videoId = req.params.videoId;
  const eventType = clean(req.body?.eventType,24);
  const watchMs = req.body?.watchMs === undefined ? 0 : req.body.watchMs;
  if (!validId(videoId)) return res.status(400).json({error:'Invalid video ID'});
  if (!allowedVideoEvents.has(eventType)) return res.status(400).json({error:'Unsupported video event'});
  if (!Number.isSafeInteger(watchMs) || watchMs < 0 || watchMs > 900000)
    return res.status(400).json({error:'watchMs must be an integer between 0 and 900000'});
  try {
    const video = await publishedVideo(videoId,req.member.id);
    if (!video) return res.status(404).json({error:'Video not found'});
    const result = await pool.query(
      'INSERT INTO gm_video_events(video_id,user_id,event_type,watch_ms) VALUES($1,$2,$3,$4) RETURNING id,video_id,event_type,watch_ms,created_at',
      [video.id,req.member.id,eventType,watchMs]);
    res.status(201).json({event:result.rows[0]});
  } catch(e) {
    console.error('record video event',e);
    res.status(500).json({error:'Could not record video event'});
  }
});

app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:'Unexpected server error'});});
app.listen(PORT,'0.0.0.0',()=>console.log('G.M LITE LIVE API listening on',PORT));
