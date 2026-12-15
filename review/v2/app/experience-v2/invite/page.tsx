import { PilotBoundary } from '@/components/portrait-v2/pilot-boundary';
import { env } from 'cloudflare:workers';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import InviteLogin from '@/components/portrait-v2/invite-login';
import { Frame, StageTitle } from '@/components/portrait-v2/presentation';
import { invitePilotEnabled, pilotDestination, pilotHash, readPilotIdentity } from '@/lib/portrait-v2/invite-pilot';

import { pendingDeletionCount } from '@/lib/privacy';
import { inviteStyles } from '@/lib/portrait-v2/invite-catalogue';
import { publicPilotInvitation } from '@/lib/portrait-v2/invite-sharing';

export const dynamic = 'force-dynamic';
export const metadata = { title: '本相受邀登录' };

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ mode?: string; return_to?: string | string[] }> }) {
  if (!invitePilotEnabled(env) || !env.PORTRAIT_INVITE_ORIGIN) notFound();
  const { mode, return_to: target } = await searchParams;
  const request = await headers();
  const identity = await readPilotIdentity(env, request.get('cookie'));
  const destination = pilotDestination(typeof target === 'string' ? target : null);
  const requested = new URL(destination, 'https://benxiang.invalid').searchParams.get('style');
  const style = requested ? (await inviteStyles(env)).find(item => item.id === requested) : null;
  const account = identity && env.DB ? {
    name: identity.displayName,
    owner: await pilotHash(identity.userId),
    pending: (await pendingDeletionCount(env.DB, identity.userId)) > 0,
    unused: (await env.DB.prepare(`SELECT id, name FROM assets x WHERE x.owner_id=? AND x.kind='reference'
      AND NOT EXISTS (SELECT 1 FROM jobs j, json_each(j.references_json) r
        WHERE j.owner_id=x.owner_id AND json_extract(r.value,'$.id')=x.id)
      ORDER BY x.created_at DESC`).bind(identity.userId).all<{id: string; name: string}>()).results,
  } : null;
  const inWeChat = /MicroMessenger/i.test(request.get('user-agent') ?? '');
  return <PilotBoundary owner={account?.owner}><Frame theme="studio" design={false} demo={false} guest={!identity} pilot={!!identity} localInvitePreview={!publicPilotInvitation(env.PORTRAIT_INVITE_ORIGIN)}>
    <div className="bx2-access"><StageTitle title={identity ? '你的本相账号' : '受邀体验'}>{identity
      ? '当前账号 ' + identity.displayName
      : '首次试拍请用邀请码注册。已有账号可直接登录。'}</StageTitle>
    {style && <div className="bx2-login-proof">
      <img src={style.image} alt="" width="72" height="96" />
      <div><span>已选风格</span><strong>{style.name}</strong></div>
      <a className="bx2-nav" href="/#new-samples">重新选款</a>
    </div>}
    <InviteLogin initialLogin={mode === "login"} inWeChat={inWeChat} account={account} destination={destination} /></div>
  </Frame></PilotBoundary>;
}
