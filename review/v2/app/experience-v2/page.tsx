import { PilotBoundary } from '@/components/portrait-v2/pilot-boundary';
import PortraitV2 from '@/components/portrait-v2/experience';
import { isCreationId, isV2Style } from '@/lib/portrait-v2/contract';
import { portraitV2Page } from '@/lib/portrait-v2/server';

export const dynamic = 'force-dynamic';
export default async function ExperienceV2({ searchParams }: { searchParams: Promise<{ session?: string | string[]; asset?: string | string[]; style?: string | string[] }> }) {
  const { session, asset, style } = await searchParams;
  const id = isCreationId(session) ? session : undefined;
  const resultId = id && isCreationId(asset) ? asset : undefined;
  const styleId = !id && isV2Style(style) ? style : undefined;
  const page = await portraitV2Page('/experience-v2' + (id ? '?session=' + id + (resultId ? '&asset=' + resultId : '') : styleId ? '?style=' + styleId : ''));
  return <PilotBoundary owner={page.pilot ? page.ownerKey : null}><PortraitV2 {...page} startSessionId={id} startAssetId={resultId} startStyleId={page.styles.some(item => item.id === styleId) ? styleId : undefined} /></PilotBoundary>;
}
