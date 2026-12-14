'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// Avoid accepting a click or a native form POST before React owns the controls.
export function useInteractive() {
  return useSyncExternalStore(subscribe, client, server);
}
