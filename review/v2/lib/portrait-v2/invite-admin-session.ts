import { scrypt, timingSafeEqual } from 'node:crypto';
import { invitePilotEnabled, pilotHash, pilotToken } from './invite-pilot';

const cookieName = '__Host-benxiang-admin';
const ttl = 8 * 60 * 60;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const credentialPattern = /^([a-z0-9][a-z0-9_-]{2,23})\$([a-f0-9]{32})\$([a-f0-9]{64})$/;
const scryptOptions = { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 };

function credentials(env: Cloudflare.Env) {
  const raw = env.PORTRAIT_PILOT_ADMIN_CREDENTIAL ?? '';
  const match = credentialPattern.exec(raw);
  return match ? { raw, username: match[1], salt: Buffer.from(match[2], 'hex'), verifier: Buffer.from(match[3], 'hex') } : null;
}

export function adminLoginConfigured(env: Cloudflare.Env) {
  return Boolean(credentials(env) && env.PORTRAIT_INVITE_ORIGIN);
}

export function adminRequestOrigin(env: Cloudflare.Env, request: Request) {
  const origin = env.PORTRAIT_INVITE_ORIGIN;
  return Boolean(origin && new URL(request.url).origin === origin && request.headers.get('origin') === origin);
}

function sessionToken(cookies: string | null) {
  const values = cookies?.split(';').map(cookie => cookie.trim()).filter(cookie => cookie.startsWith(cookieName + '=')) ?? [];
  const token = values.length === 1 ? values[0].slice(cookieName.length + 1) : '';
  return tokenPattern.test(token) ? token : null;
}

export function adminSessionCookie(token: string | null) {
  return cookieName + '=' + (token ?? '') + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + (token ? ttl : 0);
}

export async function readAdminSession(env: Cloudflare.Env, cookies: string | null) {
  const token = sessionToken(cookies), config = credentials(env);
  if (!invitePilotEnabled(env) || !env.DB || !config || !token) return false;
  const row = await env.DB.prepare('SELECT 1 FROM invite_pilot_admin_sessions WHERE hash=? AND credential_version=? AND expires_at>?')
    .bind(await pilotHash(token), await pilotHash(config.raw), Date.now()).first();
  return row !== null;
}

export async function endAdminSession(db: D1Database, cookies: string | null) {
  const token = sessionToken(cookies);
  if (token) await db.prepare('DELETE FROM invite_pilot_admin_sessions WHERE hash=?').bind(await pilotHash(token)).run();
}

export async function consumeAdminLoginAttempt(db: D1Database, ip: string | null) {
  const window = Math.floor(Date.now() / 60_000);
  const ipKey = await pilotHash('admin-ip:' + (ip ?? 'unknown'));
  const reserve = (key: string, max: number) => db.prepare(`INSERT INTO invite_pilot_rate(key,window_start,hits)
    VALUES(?,?,1) ON CONFLICT(key,window_start) DO UPDATE SET hits=hits+1 WHERE hits<?`).bind(key, window, max);
  const [, client] = await db.batch([
    db.prepare('DELETE FROM invite_pilot_rate WHERE window_start < ?').bind(window - 1),
    reserve(ipKey, 5),
  ]);
  if (client.meta.changes !== 1) return false;
  const global = await reserve('admin-global', 30).run();
  return global.meta.changes === 1;
}

export async function startAdminSession(env: Cloudflare.Env, username: string, password: string, cookies: string | null) {
  const config = credentials(env);
  if (!config || !env.DB) return null;
  const candidate = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, config.salt, 32, scryptOptions, (error, result) => error ? reject(error) : resolve(result));
  });
  if (!timingSafeEqual(candidate, config.verifier) || username !== config.username) return null;

  const token = pilotToken(), now = Date.now(), version = await pilotHash(config.raw);
  const previous = sessionToken(cookies);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM invite_pilot_admin_sessions WHERE expires_at<=? OR hash=?')
      .bind(now, previous ? await pilotHash(previous) : ''),
    env.DB.prepare('INSERT INTO invite_pilot_admin_sessions(hash,credential_version,expires_at) VALUES(?,?,?)')
      .bind(await pilotHash(token), version, now + ttl * 1000),
  ]);
  return token;
}
