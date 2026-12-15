import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicPilotInvitation } from '../../lib/portrait-v2/invite-sharing.ts';

test('invite links open the sample gallery, use the configured public HTTPS origin and never include a code', () => {
  const origin = 'https://portrait.example.com';
  const inviteUrl = origin + '/';
  assert.equal(publicPilotInvitation(origin), inviteUrl);
});

test('preview origins and malformed configuration do not produce shareable links', () => {
  for (const origin of [
    undefined, '', 'http://localhost:5216', 'https://localhost:5216', 'https://dev.localhost',
    'https://portrait.local', 'https://portrait.test', 'https://portrait.invalid',
    'https://portrait.internal', 'https://portrait.home.arpa', 'https://127.0.0.1', 'https://[::1]', 'http://portrait.example.com',
    'https://portrait.example.com/', 'https://portrait.example.com/preview', 'https://portrait.example.com/?code=fixture',
    'https://user@portrait.example.com', 'https://portrait.example.com/#preview', 'invalid',
  ]) assert.equal(publicPilotInvitation(origin), null, origin);
});
