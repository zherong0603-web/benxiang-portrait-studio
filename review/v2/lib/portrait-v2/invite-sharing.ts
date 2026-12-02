export const pilotInvitePath = '/experience-v2/invite';

export function publicPilotInvitation(origin: string | undefined): string | null {
  if (!origin) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin ||
        !/\.[a-z]{2,}$/i.test(url.hostname) || /\.(?:local|localhost|internal|test|invalid|home\.arpa)$/i.test(url.hostname)) return null;
    return new URL(pilotInvitePath, url).href;
  } catch {
    return null;
  }
}
