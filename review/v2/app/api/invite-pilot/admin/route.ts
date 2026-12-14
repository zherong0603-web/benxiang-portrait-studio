import { env } from 'cloudflare:workers';
import { ApiError, body, json, run } from '@/lib/server';
import { inviteStyles } from '@/lib/portrait-v2/invite-catalogue';
import { pilotAdminOverview, pilotAdminStyles } from '@/lib/portrait-v2/invite-admin';
import { pilotHash, pilotOwner, pilotToken } from '@/lib/portrait-v2/invite-pilot';
import { generationBudgetSummary } from '@/lib/generation-budget';
import { adminRequestOrigin, readAdminSession } from '@/lib/portrait-v2/invite-admin-session';

export const dynamic = 'force-dynamic';

async function adminDatabase(request: Request) {
  if (!await readAdminSession(env, request.headers.get('cookie')) || !env.DB) throw new ApiError(404, '找不到此页面');
  return env.DB;
}

export async function GET(request: Request) {
  return run(async () => {
    const db = await adminDatabase(request);
    const [overview, budget, styles] = await Promise.all([
      pilotAdminOverview(db), generationBudgetSummary(db, env), pilotAdminStyles(db, await inviteStyles(env, true)),
    ]);
    return json({ ...overview, budget, styles });
  });
}

export async function POST(request: Request) {
  return run(async () => {
    const db = await adminDatabase(request);
    if (!adminRequestOrigin(env, request)) throw new ApiError(403, '请从管理后台操作');
    const input = await body(request);
    if (input.action === 'visibility') {
      const { styleId, visible } = input;
      if (typeof visible !== 'boolean' || typeof styleId !== 'string' ||
          !(await inviteStyles(env, true)).some(style => style.id === styleId)) {
        throw new ApiError(400, '款式不可用，请刷新后核对。');
      }
      if (visible) {
        await db.prepare('DELETE FROM invite_pilot_hidden_styles WHERE style_id=?').bind(styleId).run();
      } else {
        await db.prepare('INSERT INTO invite_pilot_hidden_styles(style_id,hidden_at) VALUES(?,?) ON CONFLICT(style_id) DO NOTHING')
          .bind(styleId, Date.now()).run();
      }
      return json({ ok: true });
    }
    if (input.action === 'create') {
      const quota = input.quota;
      if (!Number.isInteger(quota) || quota < 1 || quota > 100) throw new ApiError(400, '新邀请码的额度须为 1 到 100 次');
      const code = pilotToken(18), now = Date.now(), expiresAt = now + 7 * 24 * 60 * 60 * 1000;
      const id = await pilotHash(code);
      const created = await db.prepare(`INSERT INTO invite_pilot_codes(hash,quota_calls,expires_at,created_at)
        SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM invite_pilot_codes) < 500`)
        .bind(id, quota, expiresAt, now).run();
      if (!created.meta.changes) throw new ApiError(409, '本试用站的邀请码已达 500 个');
      return json({ id, code, expiresAt }, 201);
    }
    if (input.action === 'revoke') {
      if (typeof input.id !== 'string' || !/^[0-9a-f]{64}$/.test(input.id)) throw new ApiError(400, '邀请码无效');
      const now = Date.now();
      const revoked = await db.prepare(`UPDATE invite_pilot_codes SET revoked_at=? WHERE hash=? AND revoked_at IS NULL AND expires_at>? AND is_admin=0
        AND NOT EXISTS (SELECT 1 FROM invite_pilot_accounts WHERE code_hash=?)`)
        .bind(now, input.id, now, input.id).run();
      if (!revoked.meta.changes) throw new ApiError(409, '邀请码已过期、已撤销或已被使用');
      return json({ ok: true });
    }
    const id = input.id;
    if (typeof id !== 'string' || !pilotOwner(id)) throw new ApiError(400, '账号无效');
    if (input.action === 'quota') {
      const quota = input.quota;
      if (!Number.isInteger(quota) || quota < 0 || quota > 100) throw new ApiError(400, '账号额度须为 0 到 100 次');
      const updated = await db.prepare('UPDATE invite_pilot_accounts SET quota_calls=? WHERE id=? AND is_admin=0').bind(quota, id).run();
      if (!updated.meta.changes) throw new ApiError(404, '找不到账号');
      return json({ ok: true });
    }
    if (input.action === 'enabled' && typeof input.enabled === 'boolean') {
      const updated = await db.batch([
        db.prepare('UPDATE invite_pilot_accounts SET enabled=? WHERE id=? AND is_admin=0').bind(Number(input.enabled), id),
        db.prepare('DELETE FROM invite_pilot_sessions WHERE account_id=? AND ?=0 AND EXISTS(SELECT 1 FROM invite_pilot_accounts WHERE id=account_id AND is_admin=0)').bind(id, Number(input.enabled)),
      ]);
      if (!updated[0].meta.changes) throw new ApiError(404, '找不到账号');
      return json({ ok: true });
    }
    throw new ApiError(400, '未知的管理操作');
  }, request);
}
