import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { pilotHash, pilotToken } from '../../lib/portrait-v2/invite-pilot.ts';
import { registerPilotPassword } from '../../lib/portrait-v2/invite-password.ts';

const bundle = await build({
  stdin: { resolveDir: fileURLToPath(new URL('../../', import.meta.url)), contents: `
    export { GET, POST } from './app/api/invite-pilot/admin/route.ts';
    export { POST as authPost } from './app/api/invite-pilot/auth/route.ts';
  ` },
  platform: 'node', format: 'esm', bundle: true, write: false,
  plugins: [{ name: 'bindings', setup(b) {
    // Exercise the registration route's real SQL after a synthetic credential check.
    b.onResolve({ filter: /^@simplewebauthn\/server$/ }, args => ({ path: args.path, namespace: 'credential' }));
    b.onLoad({ filter: /.*/, namespace: 'credential' }, () => ({ contents: `
      export const generateAuthenticationOptions = () => {}, verifyAuthenticationResponse = () => {};
      export const generateRegistrationOptions = () => ({ challenge: 'fixture' });
      export const verifyRegistrationResponse = () => ({
        verified: true, registrationInfo: { credential: { id: 'fixture', publicKey: new Uint8Array([1]), counter: 0 } }
      });
    ` }));
    b.onResolve({ filter: /^(cloudflare:workers|@\/app\/chatgpt-auth)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'cloudflare:workers'
      ? 'export const env = globalThis.__pilotCapacityEnv; export const waitUntil = p => p.catch(() => {})'
      : 'export async function getChatGPTUser() { return null }' }));
  }}],
});
const env = globalThis.__pilotCapacityEnv = {};
const { GET, POST, authPost } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
delete globalThis.__pilotCapacityEnv;

const migrations = ['0000_crazy_bloodaxe', '0001_commercial_foundation', '0002_portrait_creations',
  '0003_pro_generation_recovery', '0004_invite_pilot', '0005_invite_admin_sessions', '0006_invite_styles']
  .map(name => readFileSync(new URL('../../drizzle/' + name + '.sql', import.meta.url), 'utf8'));

async function fixture(t) {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  for (const sql of migrations) raw.exec(sql);
  let beforeClaim;
  const db = {
    prepare(query) {
      const statement = raw.prepare(query);
      const wrap = (...args) => ({
        bind: wrap,
        async first() { return statement.get(...args) ?? null; },
        async all() { return { results: statement.all(...args) }; },
        async run() {
          if (beforeClaim && query.includes('INSERT OR IGNORE INTO invite_pilot_accounts')) await beforeClaim();
          return { meta: statement.run(...args) };
        },
      });
      return wrap();
    },
    batch: statements => Promise.all(statements.map(s => s.run())),
  };
  const origin = 'https://invite.test', url = origin + '/api/invite-pilot/admin';
  const token = pilotToken(), credential = ['fixture', '0'.repeat(32), '0'.repeat(64)].join('$');
  Object.assign(env, { DB: db, PORTRAIT_V2_RELEASE: 'invite', COMMERCE_MODE: 'disabled', COMMERCE_LIVE_ENABLED: 'false',
    PORTRAIT_INVITE_ORIGIN: origin, PORTRAIT_PILOT_ADMIN_CREDENTIAL: credential,
    PORTRAIT_BUDGET_CURRENCY: 'CNY', PORTRAIT_BUDGET_MICRO_CNY: '3000000', PORTRAIT_CALL_MAX_MICRO_CNY: '1000000' });
  raw.prepare('INSERT INTO invite_pilot_admin_sessions VALUES(?,?,?)')
    .run(await pilotHash(token), await pilotHash(credential), Date.now() + 60000);
  const headers = { Cookie: '__Host-benxiang-admin=' + token, Origin: origin, 'Content-Type': 'application/json' };
  const post = (data, overrides = {}) => POST(new Request(url, {
    method: 'POST', headers: { ...headers, ...overrides }, body: JSON.stringify(data),
  }));
  const read = async () => {
    const response = await GET(new Request(url, { headers }));
    assert.equal(response.status, 200);
    return response.json();
  };
  const issue = async quota => {
    const response = await post({ action: 'create', quota });
    assert.equal(response.status, 201);
    return response.json();
  };
  function reserve(owner) {
    const id = crypto.randomUUID();
    raw.prepare(`INSERT INTO portrait_sessions(id,owner_id,idempotency_key,fingerprint,variant,style_ids_json,references_json,created_at,updated_at)
      VALUES(?,?,?,'fixture','A','["M02"]','[]','now','now')`).run(id, owner, id);
    raw.prepare(`INSERT INTO jobs(id,owner_id,idempotency_key,title,style_id,count,status,prompt,references_json,notes,created_at,updated_at)
      VALUES(?,?,?,'fixture','M02',1,'ready','','[]','','now','now')`).run(id, owner, id);
    raw.prepare(`INSERT INTO generation_slots(id,session_id,job_id,owner_id,slot_index,style_id,prompt,prompt_version,template_json,references_json,created_at)
      VALUES(?,?,?,?,0,'M02','','','{}','[]','now')`).run(id, id, id, owner);
    raw.prepare(`INSERT INTO generation_attempts(id,slot_id,owner_id,ordinal,status,provider,model,created_at,updated_at)
      VALUES(?,?,?,1,'leased','fixture','fixture','now','now')`).run(id, id, owner);
    assert.equal(raw.prepare(`INSERT INTO generation_cost_reservations VALUES(?,1000000,'now','CNY')`).run(id).changes, 1);
    return id;
  }
  const auth = data => authPost(new Request(origin + '/api/invite-pilot/auth', {
    method: 'POST', headers, body: JSON.stringify(data),
  }));
  return { raw, read, issue, post, reserve, auth, onClaim: hook => { beforeClaim = hook; },
    register: code => registerPilotPassword(db, 'alice', code.id, crypto.randomUUID()) };
}

function databaseClock(raw, start) {
  let now = start;
  raw.function('strftime', (format, value) => {
    assert.equal(value, 'now');
    if (format === '%s') return String(Math.floor(now / 1000));
    assert.equal(format, '%f');
    return new Date(now).toISOString().slice(17, 23);
  });
  return ms => { now = ms; };
}

test('registration transfers one promise from a valid code to the account, and a reservation consumes it once', async t => {
  const { raw, read, issue, post, register, reserve } = await fixture(t);
  raw.exec(`INSERT INTO generation_cost_reservations VALUES('legacy',500000,'now','CNY'),('other',10000000,'now','USD');
    INSERT INTO invite_pilot_codes(hash,quota_calls,created_at,expires_at,is_admin)
      VALUES('expired',30,0,1,0),('admin',50,0,9999999999999,1)`);
  const code = await issue(2);
  assert.deepEqual((await read()).capacity, { configured: true, remainingCalls: 2, accountCalls: 0,
    codeCalls: 2, availableCalls: 0, shortfallCalls: 0 });
  assert.equal((await post({ action: 'create', quota: 1 })).status, 409);
  const owner = await register(code);
  assert.ok(owner);
  assert.deepEqual((await read()).capacity, { configured: true, remainingCalls: 2, accountCalls: 2,
    codeCalls: 0, availableCalls: 0, shortfallCalls: 0 });
  assert.equal((await post({ action: 'revoke', id: code.id })).status, 409);
  const attempt = reserve(owner);
  raw.prepare('DELETE FROM jobs WHERE id=?').run(attempt);
  assert.equal(raw.prepare('SELECT COUNT(*) n FROM generation_attempts').get().n, 0);
  const after = await read();
  assert.equal(after.budget.reservedMicro, 1500000);
  assert.deepEqual(after.capacity, { configured: true, remainingCalls: 1, accountCalls: 1,
    codeCalls: 0, availableCalls: 0, shortfallCalls: 0 });
  assert.equal((await post({ action: 'quota', id: owner, quota: 0 })).status, 200);
  assert.equal((await read()).capacity.availableCalls, 1);
  const last = await issue(1);
  assert.equal((await post({ action: 'quota', id: owner, quota: 1 })).status, 200);
  assert.equal((await post({ action: 'quota', id: owner, quota: 2 })).status, 409);
  assert.equal((await post({ action: 'revoke', id: last.id })).status, 200);
  assert.equal((await post({ action: 'quota', id: owner, quota: 2 })).status, 200);
});

test('competing code issues and quota raises cannot each promise the last call', async t => {
  const { read, issue, post, register } = await fixture(t);
  const id = await register(await issue(1));
  const codes = await Promise.all(Array.from({ length: 4 }, () => post({ action: 'create', quota: 2 })));
  assert.deepEqual(codes.map(r => r.status).sort(), [201, 409, 409, 409]);
  const code = await codes.find(r => r.status === 201).json();
  assert.equal((await post({ action: 'revoke', id: code.id })).status, 200);
  await issue(1);
  const results = await Promise.all([post({ action: 'create', quota: 1 }), post({ action: 'quota', id, quota: 2 })]);
  assert.equal(results.filter(r => r.ok).length, 1);
  assert.equal(results.filter(r => r.status === 409).length, 1);
  const { capacity } = await read();
  assert.deepEqual([capacity.availableCalls, capacity.shortfallCalls, capacity.accountCalls + capacity.codeCalls], [0, 0, 3]);
});

test('disabled accounts retain their unused calls and cannot receive unbacked increases', async t => {
  const { raw, read, issue, post, register } = await fixture(t);
  const id = await register(await issue(2));
  raw.prepare("INSERT INTO invite_pilot_sessions VALUES('session',?,9999999999999)").run(id);
  const enabled = enabled => post({ action: 'enabled', id, enabled });
  assert.equal((await enabled(false)).status, 200);
  assert.equal(raw.prepare('SELECT COUNT(*) n FROM invite_pilot_sessions').get().n, 0);
  assert.equal((await read()).capacity.accountCalls, 2);
  assert.equal((await post({ action: 'create', quota: 2 })).status, 409);
  await issue(1);
  assert.equal((await post({ action: 'quota', id, quota: 3 })).status, 409);
  assert.equal((await enabled(true)).status, 200);
  assert.equal((await read()).capacity.shortfallCalls, 0);
});

test('a pre-existing deficit blocks new promises but allows revocation, reductions and status changes', async t => {
  const { read, issue, post, register } = await fixture(t);
  const id = await register(await issue(2)), pending = await issue(1);
  env.PORTRAIT_BUDGET_MICRO_CNY = '1000000';
  assert.deepEqual((await read()).capacity, { configured: true, remainingCalls: 1, accountCalls: 2,
    codeCalls: 1, availableCalls: 0, shortfallCalls: 2 });
  for (const enabled of [false, true]) assert.equal((await post({ action: 'enabled', id, enabled })).status, 200);
  assert.equal((await post({ action: 'quota', id, quota: 3 })).status, 409);
  assert.equal((await post({ action: 'create', quota: 1 })).status, 409);
  assert.equal((await post({ action: 'quota', id, quota: 1 })).status, 200);
  assert.equal((await read()).capacity.shortfallCalls, 1);
  assert.equal((await post({ action: 'revoke', id: pending.id })).status, 200);
  assert.equal((await read()).capacity.shortfallCalls, 0);
});

test('incompatible budgets fail closed and route guards remain in force', async t => {
  const { read, issue, post, register } = await fixture(t);
  const id = await register(await issue(2));
  const action = { action: 'create', quota: 1 };
  assert.equal((await post(action, { Cookie: '' })).status, 404);
  assert.equal((await post(action, { Origin: 'https://other.test' })).status, 403);
  assert.equal((await post({ action: 'quota', id: 'pilot-' + crypto.randomUUID(), quota: 1 })).status, 404);
  const original = { ...env };
  for (const changes of [{ PORTRAIT_CALL_MAX_MICRO_CNY: '500000' }, { PORTRAIT_BUDGET_MICRO_CNY: undefined },
    { PORTRAIT_BUDGET_CURRENCY: 'USD', PORTRAIT_BUDGET_MICRO_USD: '5000000', PORTRAIT_CALL_MAX_MICRO_USD: '1000000' }]) {
    Object.assign(env, original, changes);
    assert.equal((await read()).capacity.configured, false);
    assert.equal((await post(action)).status, 409);
    assert.equal((await post({ action: 'quota', id, quota: 3 })).status, 409);
  }
  assert.equal((await post({ action: 'quota', id, quota: 1 })).status, 200);
});

test('unused codes release calls at expiry and a redeemed code never frees the account balance', async t => {
  const { raw, read, issue, register } = await fixture(t);
  const setClock = databaseClock(raw, Date.now());
  const first = await issue(1), second = await issue(2);
  assert.ok(await register(first));
  assert.equal((await read()).capacity.availableCalls, 0);
  setClock(second.expiresAt - 1);
  assert.equal((await read()).capacity.availableCalls, 0);
  setClock(second.expiresAt);
  const { capacity } = await read();
  assert.deepEqual([capacity.accountCalls, capacity.codeCalls, capacity.availableCalls], [1, 0, 2]);
  await issue(2);
  assert.equal((await read()).capacity.availableCalls, 0);
});

test('the original 500-code limit still applies when expired codes no longer reserve calls', async t => {
  const { raw, read, post } = await fixture(t);
  const insert = raw.prepare('INSERT INTO invite_pilot_codes(hash,quota_calls,created_at,expires_at) VALUES(?,1,0,1)');
  for (let i = 0; i < 500; i++) insert.run(String(i));
  assert.equal((await read()).capacity.availableCalls, 3);
  const response = await post({ action: 'create', quota: 1 });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /500/);
  assert.equal(raw.prepare('SELECT COUNT(*) n FROM invite_pilot_codes').get().n, 500);
});

for (const method of ['password', 'passkey']) {
  test(method + ' cannot claim an old code when its bound write arrives after reallocation', async t => {
    const { raw, read, issue, auth, onClaim } = await fixture(t);
    const start = Date.now();
    const setClock = databaseClock(raw, start);
    t.mock.method(Date, 'now', () => start);
    env.PORTRAIT_BUDGET_MICRO_CNY = '1000000';
    const old = await issue(1);
    raw.prepare('UPDATE invite_pilot_codes SET expires_at=? WHERE hash=?').run(start + 1, old.id);
    async function claim({ code }) {
      const signup = { handle: 'alice', code };
      if (method === 'password') return auth({ ...signup, action: 'password-register', password: crypto.randomUUID() });
      const response = await auth({ ...signup, action: 'begin-register' });
      assert.equal(response.status, 200);
      return auth({ action: 'finish-register', ticket: (await response.json()).ticket, response: {} });
    }
    let replacement;
    onClaim(async () => {
      // The delayed registration has already bound its parameters. Another request
      // reaches the database at the exact expiry time and takes the last call.
      setClock(start + 1);
      Date.now.mock.mockImplementation(() => start + 1);
      replacement = await issue(1);
    });
    const result = await claim(old);
    assert.ok(replacement);
    assert.equal(result.status, 409);
    assert.equal(result.headers.get('set-cookie'), null);
    const { accounts, capacity } = await read();
    assert.equal(accounts.length, 0);
    assert.deepEqual([capacity.remainingCalls, capacity.accountCalls, capacity.codeCalls, capacity.shortfallCalls], [1, 0, 1, 0]);
    onClaim(null);
    assert.equal((await claim(replacement)).status, 200);
    const after = (await read()).capacity;
    assert.deepEqual([after.accountCalls, after.codeCalls, after.shortfallCalls], [1, 0, 0]);
  });
}
