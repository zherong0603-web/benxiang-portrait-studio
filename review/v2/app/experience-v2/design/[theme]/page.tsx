import { notFound } from 'next/navigation';
import PortraitV2 from '@/components/portrait-v2/experience';
import { portraitV2Page } from '@/lib/portrait-v2/server';

export const dynamic = 'force-dynamic';
export default async function DesignPreview({ params }: { params: Promise<{ theme: string }> }) {
  const { theme } = await params;
  if (theme !== 'studio' && theme !== 'lookbook') notFound();
  const page = await portraitV2Page('/experience-v2/design/' + theme, { designOnly: true });
  return <PortraitV2 {...page} theme={theme} design />;
}
