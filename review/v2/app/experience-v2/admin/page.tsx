import { env } from 'cloudflare:workers';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import InviteAdmin from '@/components/portrait-v2/invite-admin';
import { InviteAdminAuth } from '@/components/portrait-v2/invite-admin-auth';
import { Frame, StageTitle } from '@/components/portrait-v2/presentation';
import { publicPortraitCatalogue } from '@/lib/public-catalogue';
import { generationBudgetSummary } from '@/lib/generation-budget';
import { inviteStyles } from '@/lib/portrait-v2/invite-catalogue';
import { pilotAdminOverview, pilotAdminStyles } from '@/lib/portrait-v2/invite-admin';
import { adminLoginConfigured, readAdminSession } from '@/lib/portrait-v2/invite-admin-session';
import { invitePilotEnabled } from '@/lib/portrait-v2/invite-pilot';

import { publicPilotInvitation } from '@/lib/portrait-v2/invite-sharing';

export const dynamic = 'force-dynamic';
export const metadata = { title: '本相试用管理' };

export default async function PilotAdminPage() {
  if (!invitePilotEnabled(env) || !env.DB) notFound();
  const shareUrl = publicPilotInvitation(env.PORTRAIT_INVITE_ORIGIN);
  const signedIn = await readAdminSession(env, (await headers()).get('cookie'));
  if (!signedIn) return <Frame theme="studio" design={false} demo={false} admin localInvitePreview={!shareUrl}>
    <section className="bx2-admin-entry">
      <StageTitle title="管理员登录" />
      <InviteAdminAuth signedIn={false} configured={adminLoginConfigured(env)} />
    </section>
  </Frame>;

  const [overview, budget, styles] = await Promise.all([
    pilotAdminOverview(env.DB), generationBudgetSummary(env.DB, env), pilotAdminStyles(env.DB, await inviteStyles(env, true)),
  ]);
  return <Frame theme="studio" design={false} demo={false} admin localInvitePreview={!shareUrl}>
    <div className="bx2-admin-heading">
      <StageTitle title="试用管理" />
      <InviteAdminAuth signedIn />
    </div>
    <InviteAdmin shareUrl={shareUrl} styleNames={Object.fromEntries(publicPortraitCatalogue().map(style => [style.id, style.name]))} initial={{ ...overview, budget, styles }} />
  </Frame>;
}
