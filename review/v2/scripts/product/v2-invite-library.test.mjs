import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { build } from 'esbuild';
import { readPilotLibrary } from '../../lib/portrait-v2/invite-library.ts';

const bundle = await build({ entryPoints: ['lib/portrait-v2/gateway.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { makePortraitGateway } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const files = ['0000_crazy_bloodaxe','0001_commercial_foundation','0002_portrait_creations','0003_pro_generation_recovery',
  '0004_invite_pilot','0005_invite_admin_sessions','0006_invite_styles']
  .map(name => readFileSync(new URL('../../drizzle/' + name + '.sql', import.meta.url), 'utf8'));
const uuid = () => crypto.randomUUID();
const alice = 'pilot-' + uuid(), bob = 'pilot-' + uuid();

function fixture(t) {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  files.forEach(sql => raw.exec(sql));
  for (const owner of [alice, bob]) {
    raw.prepare('INSERT INTO invite_pilot_codes(hash,quota_calls,created_at,expires_at) VALUES(?,1,0,1)').run(owner);
    raw.prepare(`INSERT INTO invite_pilot_accounts(id,code_hash,handle,quota_calls,credential_id,credential_key,sign_count,created_at)
      VALUES(?,?,?,1,?,'private-key',0,1)`).run(owner, owner, owner, owner);
  }
  let queries = 0, index = 0;
  const db = { prepare(sql) {
    queries++;
    const stmt = raw.prepare(sql);
    return { bind: (...args) => ({ all: async () => ({ results: stmt.all(...args) }) }) };
  }};
  function create(owner, style = 'M01') {
    const id = uuid(), job = uuid(), slot = uuid(), time = new Date(1730000000000 + index++).toISOString();
    raw.prepare(`INSERT INTO portrait_sessions(id,owner_id,idempotency_key,fingerprint,variant,style_ids_json,references_json,created_at,updated_at)
      VALUES(?,?,?,'private-fingerprint','A',?,'["private-reference"]',?,?)`).run(id, owner, id, JSON.stringify([style]), time, time);
    raw.prepare(`INSERT INTO jobs(id,owner_id,idempotency_key,title,style_id,count,status,prompt,references_json,notes,created_at,updated_at)
      VALUES(?,?,?,'private-title',?,1,'ready','private-prompt','[]','private-notes',?,?)`).run(job, owner, job, style, time, time);
    raw.prepare('INSERT INTO portrait_session_jobs VALUES(?,?,?,0)').run(id, job, owner);
    raw.prepare(`INSERT INTO generation_slots(id,session_id,job_id,owner_id,slot_index,style_id,prompt,prompt_version,template_json,references_json,created_at)
      VALUES(?,?,?,?,0,?,'private-prompt','private-version','{}','[]',?)`).run(slot, id, job, owner, style, time);
    return { id, owner, slot, job, time };
  }
  function attempt(item, status, lease = null, ordinal = 1) {
    const id = uuid();
    raw.prepare(`INSERT INTO generation_attempts(id,slot_id,owner_id,ordinal,status,provider,model,lease_expires_at,created_at,updated_at)
      VALUES(?,?,?,?,?,'private-provider','private-model',?,?,?)`).run(id, item.slot, item.owner, ordinal, status, lease, item.time, item.time);
    return id;
  }
  function asset(item, kind, generated = false) {
    const id = uuid();
    raw.prepare(`INSERT INTO assets(id,owner_id,object_key,name,mime,size,kind,job_id,qa,source,created_at)
      VALUES(?,?,'private-path','private-name','image/jpeg',1,?,?,'not-assessed','fixture',?)`).run(id, item.owner, kind, item.job, item.time);
    if (generated) raw.prepare('INSERT INTO generation_evidence(asset_id,attempt_id,slot_id,owner_id) VALUES(?,?,?,?)')
      .run(id, attempt(item, 'succeeded'), item.slot, item.owner);
    return id;
  }
  return { raw, create, attempt, asset, queries: () => queries, read: owner => readPilotLibrary(db, owner) };
}

test('a withdrawn style saved before 100 newer empty sessions remains downloadable in one library read', async t => {
  const { raw, create, asset, read, queries } = fixture(t);
  const old = create(alice, 'M03'), saved = asset(old, 'generation_evidence', true);
  raw.exec("INSERT INTO invite_pilot_hidden_styles VALUES('M03',1)");
  const empty = Array.from({ length: 100 }, () => create(alice));
  const other = create(bob), foreign = asset(other, 'result');
  const gateway = makePortraitGateway([], { pilotOwner: 'a'.repeat(64), send: async url => {
    assert.equal(url, '/api/creations?readonly=1&library=1');
    const payload = await read(alice);
    assert.equal(payload.sessions.length, 101);
    assert.equal(JSON.stringify(payload).includes(foreign), false);
    assert.doesNotMatch(JSON.stringify(payload), /private-|owner_id|references|prompt|object_key|credential/);
    return Response.json(payload);
  }});
  const { works, pending } = await gateway.listWorks();
  assert.equal(queries(), 1);
  assert.deepEqual(works.map(w => [w.id, w.sessionId, w.slotId]), [[saved, old.id, old.slot]]);
  assert.equal(gateway.downloadAsset(works[0]), '/api/assets/' + saved + '?download=1');
  assert.deepEqual(pending.map(item => item.id), empty.reverse().map(item => item.id));
  assert.deepEqual((await read(bob)).sessions.map(item => item.id), [other.id]);
});

test('only the owner’s saved assets survive mismatched joins, account changes, deletion and privacy locks', async t => {
  const { raw, create, asset, read } = fixture(t);
  const item = create(alice), valid = asset(item, 'result'), other = create(bob);
  asset(item, 'reference');
  asset({ ...item, owner: bob }, 'result');
  asset(item, 'generation_evidence');
  const mismatch = asset(item, 'generation_evidence', true);
  raw.prepare('UPDATE generation_evidence SET owner_id=? WHERE asset_id=?').run(bob, mismatch);
  const wrongJob = asset(other, 'generation_evidence', true);
  raw.prepare('UPDATE assets SET owner_id=?,job_id=? WHERE id=?').run(alice, item.job, wrongJob);
  const library = await read(alice);
  assert.deepEqual(library.sessions.flatMap(s => s.results.map(r => r.id)), [valid]);
  assert.equal(JSON.stringify(library).includes(other.slot), false);
  raw.prepare("INSERT INTO privacy_locks VALUES(?,'lock','now')").run(alice);
  assert.deepEqual(await read(alice), { sessions: [], jobs: [] });
  raw.exec('DELETE FROM privacy_locks');
  raw.prepare("UPDATE jobs SET deletion_token='deleting' WHERE id=?").run(item.job);
  assert.deepEqual(await read(alice), { sessions: [], jobs: [] });
  raw.exec('UPDATE jobs SET deletion_token=NULL');
  raw.prepare('UPDATE invite_pilot_accounts SET enabled=0 WHERE id=?').run(alice);
  assert.deepEqual(await read(alice), { sessions: [], jobs: [] });
});

test('latest attempts and expired leases produce read-only list states without changing stored attempts', async t => {
  const { raw, create, attempt, read } = fixture(t);
  const states = [
    ['leased', '2000-01-01T00:00:00.000Z', 'failed', 'failed'],
    ['dispatched', '2000-01-01T00:00:00.000Z', 'needs_reconciliation', 'needs_reconciliation'],
    ['leased', '2999-01-01T00:00:00.000Z', 'leased', 'running'],
    ['queued', null, 'queued', 'queued'],
  ];
  const expected = states.map(([status, lease, projected, summary]) => {
    const item = create(alice);
    attempt(item, 'failed');
    return [item.id, attempt(item, status, lease, 2), projected, summary];
  });
  const snapshot = () => raw.prepare('SELECT id,status,lease_expires_at FROM generation_attempts ORDER BY id').all();
  const before = snapshot();
  const { sessions } = await read(alice);
  assert.deepEqual(sessions.map(s => [s.id, s.slots[0].attemptId, s.slots[0].status, s.status]), expected.reverse());
  assert.deepEqual(snapshot(), before);
});

test('standalone manual results preserve the old archive and enforce account, order and deletion rules', async t => {
  const { raw, create, asset, read, queries } = fixture(t);
  function standalone(owner) {
    const item = create(owner, 'M03');
    raw.prepare('DELETE FROM portrait_sessions WHERE id=?').run(item.id);
    const id = asset(item, 'result');
    raw.prepare("UPDATE assets SET source='manual' WHERE id=?").run(id);
    asset(item, 'reference');
    return { ...item, asset: id };
  }
  const own = standalone(alice), foreign = standalone(bob), held = standalone(alice), deleting = standalone(alice);
  raw.prepare("UPDATE jobs SET deletion_token='deleting' WHERE id=?").run(deleting.job);
  raw.prepare(`INSERT INTO orders(id,owner_id,job_id,idempotency_key,package_id,package_snapshot,amount_minor,currency,
    mode,payment_status,fulfillment_status,terms_version,created_at,updated_at)
    VALUES('held',?,?,'key','package','{}',1,'CNY','test','unpaid','awaiting_payment','fixture','now','now')`).run(alice, held.job);
  const library = await read(alice);
  assert.equal(queries(), 1);
  assert.deepEqual(library, { sessions: [], jobs: [{ id: own.job, style_id: 'M03', created_at: own.time,
    results: [{ id: own.asset, url: '/api/assets/' + own.asset, slotId: null, qa: 'not-assessed' }] }] });
  const gateway = makePortraitGateway([], { pilotOwner: 'a'.repeat(64), send: async () => Response.json(library) });
  const gallery = await gateway.listWorks();
  assert.deepEqual(gallery.works.map(work => [work.id, work.sessionId]), [[own.asset, null]]);
  assert.equal(gateway.downloadAsset(gallery.works[0]), '/api/assets/' + own.asset + '?download=1');
  assert.deepEqual((await read(bob)).jobs.map(j => j.id), [foreign.job]);
  raw.exec("UPDATE orders SET payment_status='paid',fulfillment_status='queued'");
  assert.equal((await read(alice)).jobs.length, 1);
  raw.exec("UPDATE orders SET fulfillment_status='delivered'");
  assert.deepEqual((await read(alice)).jobs.map(j => j.id), [held.job, own.job]);
});
