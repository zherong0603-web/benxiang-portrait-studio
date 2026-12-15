import { env } from 'cloudflare:workers';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { ApiError, body, json, run } from '@/lib/server';
import { inviteCodeClockSql, registerPilotPassword, reservePasswordAttempt, validPilotPassword, verifyPilotPassword } from '@/lib/portrait-v2/invite-password';
import { generationCapability } from '@/lib/generation';
import { isV2Style } from '@/lib/portrait-v2/contract';
import {
  endPilotSession, fromBase64URL, invitePilotEnabled, pilotHash, pilotSetCookie, pilotToken, pilotUsage, readPilotIdentity, startPilotSession, toBase64URL,
} from '@/lib/portrait-v2/invite-pilot';

export const dynamic = 'force-dynamic';
const challengeLife = 5 * 60 * 1000;
const allowedKey = /^[A-Za-z0-9_-]{43}$/;
const credentialsError = '验证未通过，请重新开始';
type Flow = 'register' | 'login';
type Challenge = { challenge: string; account_id: string | null; handle: string | null; code_hash: string | null };

async function gateRate(db: D1Database, request: Request, now: number) {
  const window = Math.floor(now / 60_000);
  const key = await pilotHash(request.headers.get('CF-Connecting-IP') ?? 'shared');
  const changes = await db.batch([
    db.prepare('DELETE FROM invite_pilot_rate WHERE window_start < ?').bind(window - 1),
    db.prepare(`INSERT INTO invite_pilot_rate(key,window_start,hits) VALUES(?,?,1)
      ON CONFLICT(key,window_start) DO UPDATE SET hits=hits+1 WHERE hits<20`).bind(key, window),
  ]);
  if (!changes[1].meta.changes) throw new ApiError(429, '操作过于频繁，请稍等一分钟');
}

async function challengeTicket(db: D1Database, flow: Flow, challenge: string, now: number,
  fields: { accountId?: string; handle?: string; codeHash?: string } = {}) {
  const ticket = pilotToken(), hash = await pilotHash(ticket);
  const changes = await db.batch([
    db.prepare('DELETE FROM invite_pilot_challenges WHERE expires_at <= ?').bind(now),
    db.prepare(`INSERT INTO invite_pilot_challenges(hash,flow,challenge,account_id,handle,code_hash,expires_at)
      SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM invite_pilot_challenges) < 1000`)
      .bind(hash, flow, challenge, fields.accountId ?? null, fields.handle ?? null, fields.codeHash ?? null, now + challengeLife),
  ]);
  if (!changes[1].meta.changes) throw new ApiError(429, '当前登录请求较多，请稍后再试');
  return ticket;
}

async function takeTicket(db: D1Database, flow: Flow, ticket: unknown, now: number) {
  if (typeof ticket !== 'string' || !allowedKey.test(ticket)) throw new ApiError(400, credentialsError);
  const result = await db.prepare(`DELETE FROM invite_pilot_challenges
    WHERE hash=? AND flow=? AND expires_at>? RETURNING challenge,account_id,handle,code_hash`)
    .bind(await pilotHash(ticket), flow, now).first<Challenge>();
  if (!result) throw new ApiError(400, credentialsError);
  return result;
}

async function authenticated(db: D1Database, userId: string) {
  const token = await startPilotSession(db, userId);
  if (!token) throw new ApiError(403, '账号已停用');
  const response = json({ ok: true });
  response.headers.set('Set-Cookie', pilotSetCookie(token));
  return response;
}

export async function GET(request: Request) {
  return run(async () => {
    if (!invitePilotEnabled(env) || !env.DB) throw new ApiError(404, '找不到此页面');
    const params = new URL(request.url).searchParams;
    const identity = await readPilotIdentity(env, request.headers.get('cookie'));
    if (!identity) throw new ApiError(401, '请先登录');
    const pageOwner = request.headers.get('X-Portrait-Owner');
    const checking = params.get('check') === 'owner';
    if ((checking || pageOwner !== null) && pageOwner !== await pilotHash(identity.userId)) {
      throw new ApiError(401, '账号已切换，请核对当前账号。');
    }
    if (checking) return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } });
    const style = params.get('style');
    if (!isV2Style(style)) throw new ApiError(400, '请选择一个摄影风格');
    const [capability, usage] = await Promise.all([
      generationCapability(env.DB, env, identity.userId), pilotUsage(env.DB, identity.userId),
    ]);
    const remaining = usage?.enabled ? Math.max(0, usage.quota - usage.used) : 0;
    return json({ available: remaining > 0 && capability.configured && capability.eligibleStyleIds?.includes(style) === true, remaining });
  });
}

export async function POST(request: Request) {
  return run(async () => {
    if (!invitePilotEnabled(env) || !env.DB) throw new ApiError(404, '试用入口尚未开放');
    const url = new URL(request.url);
    const origin = env.PORTRAIT_INVITE_ORIGIN;
    if (!origin || origin !== url.origin || request.headers.get('origin') !== origin) throw new ApiError(403, '请从本相登录页发起操作');
    const rpID = url.hostname;
    const now = Date.now();
    const db = env.DB;
    const bootstrapHash = env.PORTRAIT_INVITE_ADMIN_BOOTSTRAP_SHA256 ?? '';
    const input = await body(request);
    if (input.action === 'logout') {
      const current = await readPilotIdentity(env, request.headers.get('cookie'));
      if (!current || input.pageOwner !== await pilotHash(current.userId)) {
        throw new ApiError(401, '账号已切换或已退出，请刷新页面确认。');
      }
      await endPilotSession(db, request.headers.get('cookie'));
      const response = json({ ok: true });
      response.headers.set('Set-Cookie', pilotSetCookie(null));
      return response;
    }
    await gateRate(db, request, now);

    const passwordLogin = input.action === 'password-login';
    const passwordRegister = input.action === 'password-register';
    if (input.action === 'begin-register' || passwordRegister || passwordLogin) {
      const handle = typeof input.handle === 'string' ? input.handle.trim().toLowerCase() : '';
      if (!/^[a-z0-9][a-z0-9_-]{2,23}$/.test(handle)) throw new ApiError(400, '账号名须为 3 到 24 位字母、数字、短横线或下划线');
      if (passwordLogin || passwordRegister) {
        if (!validPilotPassword(input.password)) throw new ApiError(400, '密码请填 12 到 128 个字符，不能全是空格');
        if (passwordLogin) {
          if (!await reservePasswordAttempt(db, await pilotHash(handle), now)) throw new ApiError(429, '操作过于频繁，请稍等一分钟');
          const id = await verifyPilotPassword(db, handle, input.password);
          if (!id) throw new ApiError(401, '账号或密码错误');
          return authenticated(db, id);
        }
      }
      const code = typeof input.code === 'string' ? input.code.trim() : '';
      if (!/^[A-Za-z0-9_-]{24}$/.test(code)) throw new ApiError(400, '邀请码无效或已到期');
      const codeHash = await pilotHash(code);
      if (bootstrapHash === codeHash && !passwordRegister) {
        await db.prepare(`INSERT OR IGNORE INTO invite_pilot_codes(hash,quota_calls,expires_at,created_at,is_admin)
          SELECT ?,1,?,?,1 WHERE NOT EXISTS(SELECT 1 FROM invite_pilot_accounts WHERE is_admin=1)
          ON CONFLICT(hash) DO UPDATE SET expires_at=excluded.expires_at WHERE is_admin=1 AND revoked_at IS NULL`)
          .bind(codeHash, now + challengeLife, now).run();
      }
      const eligible = await db.prepare(`SELECT 1 FROM invite_pilot_codes c
        WHERE c.hash=? AND c.revoked_at IS NULL AND c.expires_at>${inviteCodeClockSql} AND (c.is_admin=0 OR c.hash=?)
        AND NOT EXISTS (SELECT 1 FROM invite_pilot_accounts WHERE code_hash=c.hash)`)
        .bind(codeHash, passwordRegister ? '' : bootstrapHash).first();
      if (!eligible) throw new ApiError(400, '邀请码无效或已到期');
      if (await db.prepare('SELECT 1 FROM invite_pilot_accounts WHERE handle=?').bind(handle).first()) {
        throw new ApiError(409, '账号名已被占用，请换一个。邀请码可以继续用。');
      }
      if (passwordRegister) {
        if (!await reservePasswordAttempt(db, await pilotHash(handle), now)) throw new ApiError(429, '操作过于频繁，请稍等一分钟');
        const id = await registerPilotPassword(db, handle, codeHash, input.password);
        if (!id) throw new ApiError(409, '邀请码已失效或账号名已被占用');
        return authenticated(db, id);
      }
      const accountId = 'pilot-' + crypto.randomUUID();
      const options = await generateRegistrationOptions({
        rpName: '本相肖像工作室', rpID, userName: handle, userID: new TextEncoder().encode(accountId),
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      const ticket = await challengeTicket(db, 'register', options.challenge, now, { accountId, handle, codeHash });
      return json({ ticket, options });
    }
    if (input.action === 'finish-register') {
      const pending = await takeTicket(db, 'register', input.ticket, now);
      let verification;
      try {
        verification = await verifyRegistrationResponse({ response: input.response, expectedOrigin: origin,
          expectedRPID: rpID, expectedChallenge: pending.challenge, requireUserVerification: true });
      } catch { throw new ApiError(400, credentialsError); }
      if (!verification.verified || !verification.registrationInfo || !pending.account_id) throw new ApiError(400, credentialsError);
      const { credential } = verification.registrationInfo;
      const result = await db.prepare(`INSERT OR IGNORE INTO invite_pilot_accounts(
        id,code_hash,handle,quota_calls,credential_id,credential_key,sign_count,created_at,is_admin
        ) SELECT ?, hash, ?, CASE WHEN is_admin=1 THEN 0 ELSE quota_calls END, ?, ?, ?, ?, is_admin FROM invite_pilot_codes
        WHERE hash=? AND expires_at>${inviteCodeClockSql} AND revoked_at IS NULL AND (is_admin=0 OR hash=?)`)
        .bind(pending.account_id, pending.handle, credential.id, toBase64URL(credential.publicKey), credential.counter,
          now, pending.code_hash, bootstrapHash).run();
      if (result.meta.changes !== 1) throw new ApiError(409, '邀请码已使用或账号名已被占用');
      return authenticated(db, pending.account_id);
    }
    if (input.action === 'begin-login') {
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
      return json({ ticket: await challengeTicket(db, 'login', options.challenge, now), options });
    }
    if (input.action === 'finish-login') {
      const pending = await takeTicket(db, 'login', input.ticket, now);
      const credentialId = input.response?.id;
      if (typeof credentialId !== 'string' || !/^[A-Za-z0-9_-]{1,2048}$/.test(credentialId)) throw new ApiError(400, credentialsError);
      const account = await db.prepare(`SELECT id,credential_key,sign_count FROM invite_pilot_accounts
        WHERE credential_id=? AND enabled=1`).bind(credentialId).first<{id:string; credential_key:string; sign_count:number}>();
      if (!account) throw new ApiError(400, credentialsError);
      let verification;
      try {
        verification = await verifyAuthenticationResponse({ response: input.response, expectedOrigin: origin,
          expectedRPID: rpID, expectedChallenge: pending.challenge, requireUserVerification: true,
          credential: { id: credentialId, publicKey: fromBase64URL(account.credential_key), counter: account.sign_count } });
      } catch { throw new ApiError(400, credentialsError); }
      if (!verification.verified) throw new ApiError(400, credentialsError);
      const saved = await db.prepare('UPDATE invite_pilot_accounts SET sign_count=? WHERE id=? AND enabled=1 AND sign_count=?')
        .bind(verification.authenticationInfo.newCounter, account.id, account.sign_count).run();
      if (!saved.meta.changes) throw new ApiError(400, credentialsError);
      return authenticated(db, account.id);
    }
    throw new ApiError(400, '未知的登录操作');
  }, request);
}
