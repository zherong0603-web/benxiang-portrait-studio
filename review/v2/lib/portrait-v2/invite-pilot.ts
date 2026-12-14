export const pilotCookie = '__Host-benxiang-pilot';
export const pilotOwner = (id: string) => /^pilot-[0-9a-f-]{36}$/.test(id);
export const isInvitePilot = (env: Cloudflare.Env) => env.PORTRAIT_V2_RELEASE === 'invite';
export const invitePilotEnabled = (env: Cloudflare.Env) => isInvitePilot(env) && env.COMMERCE_MODE === 'disabled' && env.COMMERCE_LIVE_ENABLED === 'false';

export function pilotToken(bytes = 32) {
  return toBase64URL(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function toBase64URL(bytes: Uint8Array) {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64URL(text: string) {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
}

export async function pilotHash(text: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

const sessionSeconds = 7 * 24 * 60 * 60;
const sessionToken = /^[A-Za-z0-9_-]{43}$/;

export function pilotSessionToken(cookies: string | null) {
  const values = cookies?.split(';').map(value => value.trim()).filter(value => value.startsWith(pilotCookie + '=')) ?? [];
  const token = values.length === 1 ? values[0].slice(pilotCookie.length + 1) : '';
  return sessionToken.test(token) ? token : null;
}

export async function readPilotIdentity(env: Cloudflare.Env, cookies: string | null) {
  const token = pilotSessionToken(cookies);
  if (!token || !invitePilotEnabled(env) || !env.DB) return null;
  return env.DB.prepare(`SELECT a.id userId, a.handle displayName, a.is_admin admin, s.hash sessionHash
    FROM invite_pilot_sessions s JOIN invite_pilot_accounts a ON a.id = s.account_id
    WHERE s.hash = ? AND s.expires_at > ? AND a.enabled = 1`)
    .bind(await pilotHash(token), Date.now()).first<{ userId: string; displayName: string; admin: number; sessionHash: string }>();
}

export async function startPilotSession(db: D1Database, userId: string) {
  const token = pilotToken(), now = Date.now();
  const saved = await db.batch([
    db.prepare('DELETE FROM invite_pilot_sessions WHERE expires_at <= ?').bind(now),
    db.prepare(`INSERT INTO invite_pilot_sessions(hash, account_id, expires_at)
      SELECT ?, id, ? FROM invite_pilot_accounts WHERE id=? AND enabled=1`).bind(await pilotHash(token), now + sessionSeconds * 1000, userId),
    db.prepare('UPDATE invite_pilot_accounts SET last_login_at=? WHERE id=? AND enabled=1').bind(now, userId),
  ]);
  return saved[1].meta.changes === 1 ? token : null;
}

export function pilotSetCookie(token: string | null) {
  return pilotCookie + '=' + (token ?? '') + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + (token ? sessionSeconds : 0);
}

export async function endPilotSession(db: D1Database, cookies: string | null) {
  const token = pilotSessionToken(cookies);
  if (token) await db.prepare('DELETE FROM invite_pilot_sessions WHERE hash=?').bind(await pilotHash(token)).run();
}

export function pilotUsage(db: D1Database, owner: string) {
  return db.prepare(`SELECT a.quota_calls quota, a.enabled enabled,
    (SELECT COUNT(*) FROM invite_pilot_usage WHERE account_id=a.id) used
    FROM invite_pilot_accounts a WHERE a.id=?`).bind(owner)
    .first<{ quota: number; enabled: number; used: number }>();
}

export const pilotSignInPath = (returnTo = '/experience-v2') => '/experience-v2/invite?return_to=' + encodeURIComponent(returnTo);

export function pilotDestination(value: string | null) {
  if (!value || !value.startsWith('/experience-v2') || value.startsWith('//')) return '/experience-v2';
  const url = new URL(value, 'https://benxiang.invalid');
  return url.origin === 'https://benxiang.invalid' && ['/experience-v2', '/experience-v2/works', '/experience-v2/admin'].includes(url.pathname)
    ? url.pathname + url.search : '/experience-v2';
}

export async function hiddenPilotStyles(db: D1Database): Promise<string[]> {
  const result = await db.prepare('SELECT style_id FROM invite_pilot_hidden_styles').all<{style_id:string}>();
  return result.results.map(row => row.style_id);
}
