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
  try {
    const exists = await pool.query('SELECT user_id,is_private FROM gm_profiles WHERE user_id=$1',[target]);
    if (!exists.rowCount) return res.status(404).json({error:'Account not found'});
    if (exists.rows[0].is_private) return res.status(403).json({error:'This account is private; follow requests are not enabled yet.'});
    const result = await pool.query('INSERT INTO gm_follows(follower_id,followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING follower_id',
      [req.member.id,target]);
    if (result.rowCount) await pool.query(
      "INSERT INTO gm_notifications(recipient_id,actor_id,kind,entity_type,entity_id) VALUES($1,$2,'follow','profile',$2)",
      [target,req.member.id]);
    res.status(result.rowCount ? 201 : 200).json({following:true,created:Boolean(result.rowCount)});
  } catch(e) { console.error('follow',e); res.status(500).json({error:'Could not follow account'}); }
});

app.delete('/api/social/follows/:userId', authenticatedUser, dbReady, async (req,res) => {
  const target = clean(req.params.userId,200);
  if (!target) return res.status(400).json({error:'Account ID required'});
  try {
    await pool.query('DELETE FROM gm_follows WHERE follower_id=$1 AND followed_id=$2',[req.member.id,target]);
    res.json({following:false});
  } catch(e) { console.error('unfollow',e); res.status(500).json({error:'Could not unfollow account'}); }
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
    const values = [limit + 1];
    let where = "v.status='published' AND v.visibility='public' AND v.published_at IS NOT NULL";
    if (mode === 'following') { values.push(viewerId); where += ' AND EXISTS (SELECT 1 FROM gm_follows f WHERE f.follower_id=$2 AND f.followed_id=v.creator_id)'; }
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

app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:'Unexpected server error'});});
app.listen(PORT,'0.0.0.0',()=>console.log('G.M LITE LIVE API listening on',PORT));
