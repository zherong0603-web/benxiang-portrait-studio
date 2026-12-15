import { env } from 'cloudflare:workers';
import { ApiError, body, json, run } from '@/lib/server';
import { isCreationId } from '@/lib/portrait-v2/contract';
import { getLikeness, saveLikeness, getDelivery, saveDelivery, isDelivery } from '@/lib/portrait-v2/invite-feedback';
import { invitePilotEnabled, readPilotIdentity } from '@/lib/portrait-v2/invite-pilot';

export const dynamic = 'force-dynamic';

async function guest(request: Request) {
  if (!env.DB || !invitePilotEnabled(env)) throw new ApiError(404, '找不到此页面');
  const identity = await readPilotIdentity(env, request.headers.get('cookie'));
  if (!identity || identity.admin) throw new ApiError(401, '请先登录试用账号');
  return { db: env.DB, owner: identity.userId, sessionHash: identity.sessionHash };
}

export async function GET(request: Request) {
  return run(async () => {
    const { db, owner } = await guest(request);
    const params = new URL(request.url).searchParams;
    const sessionId = params.get('session'), assetId = params.get('asset');
    if (!isCreationId(sessionId) || !isCreationId(assetId)) throw new ApiError(400, '作品信息不完整');
    const [decision, delivery] = await Promise.all([
      getLikeness(db, owner, sessionId, assetId), getDelivery(db, owner, sessionId, assetId),
    ]);
    return json({ decision, delivery });
  }, request);
}

export async function POST(request: Request) {
  return run(async () => {
    const { db, owner, sessionHash } = await guest(request);
    const origin = env.PORTRAIT_INVITE_ORIGIN;
    if (!origin || origin !== new URL(request.url).origin || request.headers.get('origin') !== origin ||
        request.headers.get('sec-fetch-site') === 'cross-site') throw new ApiError(403, '请从本相作品页提交');
    const { sessionId, assetId, decision, delivery } = await body(request);
    if (delivery !== undefined) {
      if (!isCreationId(sessionId) || !isCreationId(assetId) || !isDelivery(delivery) || decision !== undefined) {
        throw new ApiError(400, '请选择取图情况');
      }
      const saved = await saveDelivery(db, { owner, sessionHash, sessionId, assetId, decision: delivery, now: Date.now() });
      if (!saved) throw new ApiError(404, '找不到可评价的作品');
      return json({ delivery: saved });
    }
    if (!isCreationId(sessionId) || !isCreationId(assetId) || (decision !== 'like' && decision !== 'unlike')) {
      throw new ApiError(400, '请选择这张作品是否像你');
    }
    const saved = await saveLikeness(db, { owner, sessionHash, sessionId, assetId, decision, now: Date.now() });
    if (!saved) throw new ApiError(404, '找不到可评价的作品');
    return json({ decision: saved });
  }, request);
}
