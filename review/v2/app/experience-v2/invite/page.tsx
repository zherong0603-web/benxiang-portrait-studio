import { env } from 'cloudflare:workers';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import InviteLogin from '@/components/portrait-v2/invite-login';
import { Frame, StageTitle } from '@/components/portrait-v2/presentation';
import { invitePilotEnabled, pilotDestination, readPilotIdentity } from '@/lib/portrait-v2/invite-pilot';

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
  const inWeChat = /MicroMessenger/i.test(request.get('user-agent') ?? '');
  return <Frame theme="studio" design={false} demo={false} guest={!identity} pilot={!!identity} localInvitePreview={!publicPilotInvitation(env.PORTRAIT_INVITE_ORIGIN)}>
    <div className="bx2-access"><StageTitle title={identity ? '你的本相账号' : '受邀体验'}>{identity
      ? '当前账号 ' + identity.displayName
      : '首次试拍请用邀请码注册。已有账号可直接登录。'}</StageTitle>
    {style && <div className="bx2-login-proof">
      <img src={style.image} alt="" width="72" height="96" />
      <div><span>已选风格</span><strong>{style.name}</strong></div>
      <a className="bx2-nav" href="/#new-samples">重新选款</a>
    </div>}
    <InviteLogin initialLogin={mode === "login"} inWeChat={inWeChat} signedIn={!!identity} destination={destination} /></div>
  </Frame>;
}
