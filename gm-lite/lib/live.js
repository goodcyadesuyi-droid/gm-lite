import { Pool } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';

let pool;
let workosConfigPromise;
let jwks;

export function getDb() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_NOT_CONFIGURED');
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  return pool;
}

export function cleanText(value, max = 100) {
  return String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
}

export function safeRoom(value) {
  return cleanText(value, 64).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

export async function requireUser(req) {
  const clientId = process.env.WORKOS_CLIENT_ID;
  if (!clientId) throw new Error('AUTH_NOT_CONFIGURED');
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error('UNAUTHORIZED');

  if (!workosConfigPromise) {
    workosConfigPromise = fetch(`https://api.workos.com/user_management/${encodeURIComponent(clientId)}/.well-known/openid-configuration`)
      .then(async response => {
        if (!response.ok) throw new Error('WORKOS_DISCOVERY_FAILED');
        return response.json();
      });
  }
  const config = await workosConfigPromise;
  if (!jwks) jwks = createRemoteJWKSet(new URL(config.jwks_uri));
  const { payload } = await jwtVerify(match[1], jwks, { issuer: config.issuer });
  if (payload.client_id !== clientId || typeof payload.sub !== 'string' || !payload.sub) {
    throw new Error('UNAUTHORIZED');
  }
  return {
    id: payload.sub,
    name: cleanText(payload.name || payload.email || 'G.M LITE Member', 48) || 'G.M LITE Member'
  };
}

export function liveKitReady() {
  return Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET);
}

export function liveKitHost() {
  return String(process.env.LIVEKIT_URL || '').replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
}
