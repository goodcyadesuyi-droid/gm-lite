import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import { cleanText, getDb, liveKitHost, liveKitReady, requireUser, safeRoom } from '../../lib/live.js';

let roomService;
function getRoomService() {
  if (!liveKitReady()) throw new Error('LIVEKIT_NOT_CONFIGURED');
  if (!roomService) roomService = new RoomServiceClient(liveKitHost(), process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
  return roomService;
}

function send(res, status, body) {
  res.status(status).json(body);
}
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
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(204).end();
    try { await handler(req, res); }
    catch (error) {
      if (error.message === 'UNAUTHORIZED') return send(res, 401, { error: 'Sign in to G.M LITE to use LIVE.' });
      if (error.message === 'AUTH_NOT_CONFIGURED') return send(res, 503, { error: 'WorkOS sign-in must be configured before LIVE accounts can be used.' });
      if (error.message === 'DATABASE_NOT_CONFIGURED') return send(res, 503, { error: 'Neon database is not connected yet.' });
      if (error.message === 'LIVEKIT_NOT_CONFIGURED') return send(res, 503, { error: 'LiveKit Cloud is not connected yet.' });
      console.error('G.M LITE LIVE API:', error);
      return send(res, 500, { error: 'G.M LITE LIVE could not complete this request.' });
    }
  };
}

export default asyncRoute(async (req, res) => {
  const pathname = new URL(req.url, 'https://gm-lite.invalid').pathname.replace(/\/+$/, '');
  const parts = pathname.split('/').filter(Boolean).slice(2); // /api/live/...
  const db = () => getDb();

  if (req.method === 'GET' && parts[0] === 'health') {
    // Distinguish configured credentials from working infrastructure.
    let databaseConnected = false;
    let liveSchemaReady = false;
    if (process.env.DATABASE_URL) {
      try {
        const health = await db().query(
          "SELECT to_regclass('public.live_sessions') AS sessions, to_regclass('public.live_chat') AS chat, to_regclass('public.live_gifts') AS gifts"
        );
        databaseConnected = true;
        liveSchemaReady = Boolean(health.rows[0]?.sessions && health.rows[0]?.chat && health.rows[0]?.gifts);
      } catch (error) {
        console.error('G.M LITE LIVE database health check failed:', error);
      }
    }
    const liveKitConfigured = liveKitReady();
    return send(res, 200, {
      ok: true,
      service: 'gm-lite-live-api',
      status: databaseConnected && liveSchemaReady && liveKitConfigured && Boolean(process.env.WORKOS_CLIENT_ID) ? 'ready' : 'degraded',
      databaseConfigured: Boolean(process.env.DATABASE_URL),
      databaseConnected,
      liveSchemaReady,
      authConfigured: Boolean(process.env.WORKOS_CLIENT_ID),
      liveKitConfigured
    });
  }

  if (req.method === 'GET' && parts.length === 1 && parts[0] === 'rooms') {
    const result = await db().query("SELECT room_name, title, host_identity, host_name, started_at FROM live_sessions WHERE status = 'live' ORDER BY started_at DESC LIMIT 50");
    const rooms = await Promise.all(result.rows.map(async row => {
      let participants = [];
      try { participants = await getRoomService().listParticipants(row.room_name); } catch {}
      return { roomName: row.room_name, title: row.title, hostName: row.host_name, startedAt: row.started_at, viewers: participants.length, live: true };
    }));
    return send(res, 200, { rooms });
  }

  if (req.method === 'POST' && parts[0] === 'token') {
    const role = req.body?.role === 'host' ? 'host' : 'viewer';
    // Public broadcasts can be watched as a guest. Only hosts need an account.
    const user = role === 'host' ? await requireUser(req) : null;
    const identity = user?.id || `guest_${randomUUID()}`;
    const roomName = safeRoom(req.body?.roomName);
    if (!roomName) return send(res, 400, { error: 'A valid room name is required.' });
    const displayName = cleanText(req.body?.displayName || user?.name || 'Guest viewer', 48) || 'Guest viewer';
    if (!liveKitReady()) throw new Error('LIVEKIT_NOT_CONFIGURED');
    const database = db();
    if (role === 'host') {
      const title = cleanText(req.body?.title || `${displayName} is live`, 100) || `${displayName} is live`;
      const existing = await database.query('SELECT host_identity,status FROM live_sessions WHERE room_name=$1', [roomName]);
      if (existing.rows[0] && existing.rows[0].host_identity !== user.id && existing.rows[0].status === 'live') {
        return send(res, 409, { error: 'That live room name is already in use.' });
      }
      await database.query(`INSERT INTO live_sessions(room_name,title,host_identity,host_name,status)
        VALUES($1,$2,$3,$4,'live')
        ON CONFLICT(room_name) DO UPDATE SET title=EXCLUDED.title,host_identity=EXCLUDED.host_identity,host_name=EXCLUDED.host_name,status='live',started_at=NOW(),ended_at=NULL`,
      [roomName, title, user.id, displayName]);
    } else {
      const exists = await database.query("SELECT 1 FROM live_sessions WHERE room_name=$1 AND status='live'", [roomName]);
      if (!exists.rowCount) return send(res, 404, { error: 'This live room is no longer available.' });
    }
    const token = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
      identity,
      name: displayName,
      ttl: '2h'
    });
    token.addGrant({ roomJoin: true, room: roomName, canPublish: role === 'host', canSubscribe: true, canPublishData: role === 'host' });
    return send(res, 200, { serverUrl: process.env.LIVEKIT_URL, token: await token.toJwt(), roomName, identity, role });
  }

  if (req.method === 'POST' && parts[0] === 'end') {
    const user = await requireUser(req);
    const roomName = safeRoom(req.body?.roomName);
    if (!roomName) return send(res, 400, { error: 'Room name is required.' });
    const result = await db().query("UPDATE live_sessions SET status='ended',ended_at=NOW() WHERE room_name=$1 AND host_identity=$2 AND status='live' RETURNING room_name", [roomName, user.id]);
    if (!result.rowCount) return send(res, 403, { error: 'Only the host can end this broadcast.' });
    try { await getRoomService().deleteRoom(roomName); } catch {}
    return send(res, 200, { ok: true });
  }

  if (parts.length === 2 && parts[1] === 'chat' && req.method === 'GET') {
    const roomName = safeRoom(parts[0]);
    const result = await db().query('SELECT sender_name AS name,message,created_at FROM live_chat WHERE room_name=$1 ORDER BY created_at DESC LIMIT 50', [roomName]);
    return send(res, 200, { messages: result.rows.reverse() });
  }

  if (parts.length === 2 && parts[1] === 'chat' && req.method === 'POST') {
    const user = await requireUser(req);
    const roomName = safeRoom(parts[0]);
    const message = cleanText(req.body?.message, 500);
    if (!roomName || !message) return send(res, 400, { error: 'A room and message are required.' });
    const result = await db().query("INSERT INTO live_chat(room_name,sender_identity,sender_name,message) SELECT $1,$2,$3,$4 WHERE EXISTS (SELECT 1 FROM live_sessions WHERE room_name=$1 AND status='live') RETURNING sender_name AS name,message,created_at", [roomName, user.id, user.name, message]);
    if (!result.rowCount) return send(res, 404, { error: 'This live room is no longer available.' });
    return send(res, 201, { message: result.rows[0] });
  }

  if (parts.length === 2 && parts[1] === 'gifts' && req.method === 'POST') {
    const user = await requireUser(req);
    const roomName = safeRoom(parts[0]);
    const gift = cleanText(req.body?.gift || 'heart', 24);
    const allowed = { heart: 1, star: 5, fire: 10, crown: 25 };
    if (!roomName || !Object.hasOwn(allowed, gift)) return send(res, 400, { error: 'Choose a supported free gift.' });
    const result = await db().query("INSERT INTO live_gifts(room_name,sender_identity,sender_name,gift_type,gift_value) SELECT $1,$2,$3,$4,$5 WHERE EXISTS (SELECT 1 FROM live_sessions WHERE room_name=$1 AND status='live') RETURNING gift_type,gift_value,created_at", [roomName, user.id, user.name, gift, allowed[gift]]);
    if (!result.rowCount) return send(res, 404, { error: 'This live room is no longer available.' });
    return send(res, 201, { ok: true, gift: result.rows[0], note: 'Free demo gift. No payment was charged.' });
  }

  if (req.method === 'GET' && parts.length === 1 && parts[0] === 'leaderboard') {
    const result = await db().query(`SELECT sender_identity AS identity,sender_name AS name,SUM(gift_value)::int AS points,COUNT(*)::int AS gifts
      FROM live_gifts WHERE created_at > NOW()-INTERVAL '7 days'
      GROUP BY sender_identity,sender_name ORDER BY points DESC LIMIT 20`);
    return send(res, 200, { leaderboard: result.rows });
  }

  return send(res, 404, { error: 'G.M LITE LIVE endpoint not found.' });
});
