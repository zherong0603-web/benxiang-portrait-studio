import { PilotBoundary } from '@/components/portrait-v2/pilot-boundary';
import V2Works from '@/components/portrait-v2/works';
import { portraitV2Page } from '@/lib/portrait-v2/server';

export const dynamic = 'force-dynamic';
export default async function WorksPage() {
  const page = await portraitV2Page('/experience-v2/works');
  return <PilotBoundary owner={page.pilot ? page.ownerKey : null}><V2Works {...page} /></PilotBoundary>;
}
