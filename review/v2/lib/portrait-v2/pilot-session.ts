// A storage event only reaches other tabs. The current page must check too.
export const pilotRecheck = 'bx-pilot-recheck';

export function recheckPilotOwner() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(pilotRecheck));
}
