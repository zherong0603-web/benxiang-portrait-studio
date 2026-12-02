import { env } from 'cloudflare:workers';
import { notFound, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { isInvitePilot, invitePilotEnabled, pilotSignInPath, readPilotIdentity } from './invite-pilot';
import { getChatGPTUser, chatGPTSignInPath, chatGPTSignOutPath } from '@/app/chatgpt-auth';
import { publicPortraitCatalogue } from '../public-catalogue';
import { styleIds, type V2Style } from './contract';

export async function portraitV2Page(returnTo: string, { designOnly = false } = {}) {
  const bindings = env as Cloudflare.Env & { PORTRAIT_V2_LOCAL_PREVIEW?: string; PORTRAIT_V2_RELEASE?: string };
  const demo = bindings.PORTRAIT_V2_LOCAL_PREVIEW === 'true';
  const pilot = isInvitePilot(bindings);
  const owners = bindings.PORTRAIT_GENERATION_OWNER_IDS?.split(',').map(id => id.trim()).filter(Boolean) ?? [];
  const signInHref = pilot ? pilotSignInPath(returnTo) : chatGPTSignInPath(returnTo);
  // Never let an ambiguous deployment label live spending as a free demo.
  if (demo) {
    if (bindings.PORTRAIT_V2_RELEASE !== undefined || bindings.ARK_API_KEY !== 'offline-hosted-fixture-key-not-real' ||
      bindings.PORTRAIT_GENERATION_OWNER_IDS !== 'hosted-http-fixture-operator' || bindings.COMMERCE_MODE !== 'test' ||
      bindings.COMMERCE_LIVE_ENABLED !== 'false') notFound();
  } else if (designOnly || (pilot ? !invitePilotEnabled(bindings) || !bindings.PORTRAIT_INVITE_ORIGIN :
    bindings.PORTRAIT_V2_RELEASE !== 'restricted' || !owners.length || bindings.COMMERCE_LIVE_ENABLED !== 'false')) notFound();
  const user = pilot ? await readPilotIdentity(bindings, (await headers()).get('cookie')) : await getChatGPTUser();
  if (!demo && !user) redirect(signInHref);
  if (!pilot && user && !owners.includes(user.userId)) notFound();
  const ownerKey = user ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(user.userId))), (x) => x.toString(16).padStart(2, '0')).join('') : null;
  const catalogue = publicPortraitCatalogue();
  const styles = styleIds.flatMap<V2Style>((id) => {
    const style = catalogue.find((item) => item.id === id);
    return style?.audience && style.image ? [{ id, name: style.name, description: style.description, image: style.image, audience: style.audience }] : [];
  });
  return { styles, demo, pilot, signedIn: !!user, ownerKey, signInHref, signOutHref: chatGPTSignOutPath('/experience-v2') };
}
