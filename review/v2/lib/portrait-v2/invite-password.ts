import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// Issuance, capacity and both registration paths must compare expiry against
// the database clock at execution. A pre-bound worker timestamp can arrive late.
// SQLite fixes 'now' for the statement. Combine epoch seconds and milliseconds.
export const inviteCodeClockSql = "CAST(strftime('%s','now') || substr(strftime('%f','now'),4) AS INTEGER)";

// The colon excludes these IDs from the base64url WebAuthn credential namespace.
// v1 uses the same scrypt parameters as the separate admin login.
const prefix = 'scrypt-v1:';
const options = { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 };

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, options, (error, result) => error ? reject(error) : resolve(result));
  });
}

export function validPilotPassword(password: unknown): password is string {
  return typeof password === 'string' && password.length <= 128 && Array.from(password).length >= 12 && !!password.trim();
}

export async function reservePasswordAttempt(db: D1Database, handleHash: string, now: number) {
  const window = Math.floor(now / 60_000);
  const reserve = (key: string, limit: number) => db.prepare(`INSERT INTO invite_pilot_rate(key,window_start,hits)
    VALUES(?,?,1) ON CONFLICT(key,window_start) DO UPDATE SET hits=hits+1 WHERE hits<?`).bind(key, window, limit);
  if (!(await reserve('password:' + handleHash, 5).run()).meta.changes) return false;
  return (await reserve('password-global', 60).run()).meta.changes === 1;
}

export async function registerPilotPassword(db: D1Database, handle: string, codeHash: string, password: string) {
  const salt = randomBytes(16);
  const verifier = await derive(password, salt);
  const id = 'pilot-' + crypto.randomUUID(), now = Date.now();
  // Both uniqueness checks and invitation validity are enforced in the same write.
  const result = await db.prepare(`INSERT OR IGNORE INTO invite_pilot_accounts(
    id,code_hash,handle,quota_calls,credential_id,credential_key,sign_count,created_at,is_admin)
    SELECT ?,hash,?,quota_calls,?,?,0,?,0 FROM invite_pilot_codes
    WHERE hash=? AND expires_at>${inviteCodeClockSql} AND revoked_at IS NULL AND is_admin=0`)
    .bind(id, handle, prefix + salt.toString('hex'), verifier.toString('hex'), now, codeHash).run();
  return result.meta.changes === 1 ? id : null;
}

export async function verifyPilotPassword(db: D1Database, handle: string, password: string) {
  const account = await db.prepare(`SELECT id,credential_id,credential_key FROM invite_pilot_accounts
    WHERE handle=? AND enabled=1 AND is_admin=0`).bind(handle)
    .first<{ id: string; credential_id: string; credential_key: string }>();
  const salt = account?.credential_id.match(/^scrypt-v1:([a-f0-9]{32})$/)?.[1];
  const verifier = salt && account && /^[a-f0-9]{64}$/.test(account.credential_key) ? account.credential_key : null;
  // Keep unknown, disabled and passkey-only accounts on the same expensive path.
  const candidate = await derive(password, salt ? Buffer.from(salt, 'hex') : Buffer.alloc(16));
  const match = timingSafeEqual(candidate, verifier ? Buffer.from(verifier, 'hex') : Buffer.alloc(32));
  return match && verifier && account ? account.id : null;
}
