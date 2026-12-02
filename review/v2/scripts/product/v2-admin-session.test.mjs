import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['lib/portrait-v2/invite-admin-session.ts'], bundle: true, write: false,
  platform: 'node', format: 'esm',
});
const auth = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const schema = await readFile(new URL('../../drizzle/0005_invite_admin_sessions.sql', import.meta.url), 'utf8');

function setup(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(schema);
  sqlite.exec('CREATE TABLE invite_pilot_rate(key TEXT, window_start INTEGER, hits INTEGER, PRIMARY KEY(key,window_start))');
  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...values).changes } }),
            first: async () => sqlite.prepare(sql).get(...values) ?? null,
          };
        },
      };
    },
    batch: statements => Promise.all(statements.map(statement => statement.run())),
  };
  return { db, sqlite };
}

function credential(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 });
  return ['fixture-admin', salt.toString('hex'), hash.toString('hex')].join('$');
}

test('admin sessions are server-revoked on logout and checked against expiry and current credential', async t => {
  const {db,sqlite} = setup(t), password = 'synthetic-admin-password';
  const env = { DB:db, PORTRAIT_V2_RELEASE:'invite', COMMERCE_MODE:'disabled', COMMERCE_LIVE_ENABLED:'false',
    PORTRAIT_PILOT_ADMIN_CREDENTIAL:credential(password) };
  const cookie = token => '__Host-benxiang-admin=' + token;
  const token = await auth.startAdminSession(env,'fixture-admin',password,null);
  assert.ok(token);
  assert.equal(await auth.readAdminSession(env,cookie(token)),true);
  assert.equal(await auth.readAdminSession(env,'__Host-benxiang-pilot='+token),false);
  assert.equal(await auth.readAdminSession(env,cookie(token)+'; '+cookie(token)),false);
  const rotatedPassword = 'new-synthetic-admin-password';
  const rotated = { ...env, PORTRAIT_PILOT_ADMIN_CREDENTIAL:credential(rotatedPassword) };
  assert.equal(await auth.readAdminSession(rotated,cookie(token)),false);
  assert.equal(await auth.startAdminSession(rotated,'fixture-admin',password,null),null);
  const newToken = await auth.startAdminSession(rotated,'fixture-admin',rotatedPassword,null);
  assert.ok(newToken);
  assert.equal(await auth.readAdminSession(rotated,cookie(newToken)),true);
  await auth.endAdminSession(db,cookie(newToken));
  assert.equal(await auth.readAdminSession(rotated,cookie(newToken)),false);
  sqlite.exec('UPDATE invite_pilot_admin_sessions SET expires_at=0');
  assert.equal(await auth.readAdminSession(env,cookie(token)),false);
});

test('a denied IP cannot consume global login capacity', async t => {
  const {db,sqlite} = setup(t);
  t.mock.method(Date,'now',()=>1800000000000);
  for(let hit=0;hit<5;hit++) assert.equal(await auth.consumeAdminLoginAttempt(db,'192.0.2.1'),true);
  for(let hit=0;hit<30;hit++) assert.equal(await auth.consumeAdminLoginAttempt(db,'192.0.2.1'),false);
  assert.equal(sqlite.prepare("SELECT hits FROM invite_pilot_rate WHERE key='admin-global'").get().hits,5);
  assert.equal(await auth.consumeAdminLoginAttempt(db,'192.0.2.2'),true);
});
