import { env } from 'cloudflare:workers';
import { ApiError, body, json, run } from '@/lib/server';
import { invitePilotEnabled } from '@/lib/portrait-v2/invite-pilot';
import {
  adminLoginConfigured, adminRequestOrigin, adminSessionCookie, consumeAdminLoginAttempt, endAdminSession, startAdminSession,
} from '@/lib/portrait-v2/invite-admin-session';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return run(async () => {
    if (!invitePilotEnabled(env) || !env.DB) throw new ApiError(404, '找不到此页面');
    if (!adminRequestOrigin(env, request)) throw new ApiError(403, '请从本相管理后台操作');
    const input = await body(request);
    const cookies = request.headers.get('cookie');
    if (input.action === 'logout') {
      await endAdminSession(env.DB, cookies);
      const response = json({ ok: true });
      response.headers.set('Set-Cookie', adminSessionCookie(null));
      return response;
    }
    if (!adminLoginConfigured(env)) throw new ApiError(503, '管理员登录尚未启用');
    if (input.action !== 'login') throw new ApiError(400, '未知的登录操作');
    if (!await consumeAdminLoginAttempt(env.DB, request.headers.get('CF-Connecting-IP'))) {
      throw new ApiError(429, '尝试次数过多，请等待一分钟再试');
    }
    const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    if (!/^[a-z0-9][a-z0-9_-]{2,23}$/.test(username) || !password || new TextEncoder().encode(password).length > 256) {
      throw new ApiError(401, '账号或密码错误');
    }
    const token = await startAdminSession(env, username, password, cookies);
    if (!token) throw new ApiError(401, '账号或密码错误');
    const response = json({ ok: true });
    response.headers.set('Set-Cookie', adminSessionCookie(token));
    return response;
  }, request);
}
