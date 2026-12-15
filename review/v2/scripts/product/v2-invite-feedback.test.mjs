import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { pilotAdminOverview } from '../../lib/portrait-v2/invite-admin.ts';
import { getLikeness, saveLikeness, getDelivery, saveDelivery } from '../../lib/portrait-v2/invite-feedback.ts';

const now = Date.parse('2026-12-14T09:00:00+08:00');
const since = now - 7 * 86400000;
const iso = ms => new Date(ms).toISOString();
function fixture(t) {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  for (const name of ['0000_crazy_bloodaxe','0001_commercial_foundation','0002_portrait_creations','0003_pro_generation_recovery','0004_invite_pilot']) {
    raw.exec(readFileSync(new URL('../../drizzle/' + name + '.sql', import.meta.url), 'utf8'));
  }
  raw.exec('PRAGMA foreign_keys=OFF');
  for (const [id, at, admin] of [['alice', since, 0],['bob', since-1, 0],['staff', now-1, 1]]) {
    raw.prepare('INSERT INTO invite_pilot_accounts(id,code_hash,handle,quota_calls,credential_id,credential_key,sign_count,created_at,is_admin) VALUES(?,?,?,3,?,\'key\',0,?,?)')
      .run('pilot-'+id,id,id,id,at,admin);
  }
  raw.prepare('INSERT INTO invite_pilot_sessions VALUES(?,?,?)').run('token','pilot-alice',now+1);
  function result(id,owner,at,style='M02') {
    raw.prepare(`INSERT INTO assets(id,owner_id,object_key,name,mime,size,kind,job_id,qa,source,created_at)
      VALUES(?,?,?,?,'image/jpeg',1,'generation_evidence',?,'not-assessed','provider',?)`).run(id,owner,id,id,id,iso(at));
    raw.prepare(`INSERT INTO generation_slots(id,owner_id,session_id,job_id,style_id,slot_index,prompt,prompt_version,template_json,references_json,created_at)
      VALUES(?,?,'creation',?,?,0,'','','{}','[]',?)`).run(id,owner,id,style,iso(at));
    raw.prepare(`INSERT INTO generation_attempts(id,slot_id,owner_id,ordinal,status,provider,model,created_at,updated_at)
      VALUES(?,?,?,1,'succeeded','fixture','fixture',?,?)`).run(id,id,owner,iso(at),iso(at));
    raw.prepare('INSERT INTO generation_evidence(asset_id,attempt_id,slot_id,owner_id) VALUES(?,?,?,?)').run(id,id,id,owner);
  }
  result('a','pilot-alice',since);
  result('b','pilot-bob',now-1);
  result('old','pilot-alice',since-1,'F04');
  result('admin','pilot-staff',now-1);
  const db = { prepare(query) {
    const statement=raw.prepare(query);
    let args=[];
    return { bind(...values){args=values;return this;},
      async first(){return statement.get(...args) ?? null;},
      async all(){return {results:statement.all(...args)};},
      async run(){return {meta:statement.run(...args)};} };
  }};
  return { raw, db, vote:(overrides={})=>saveLikeness(db,{owner:'pilot-alice',sessionId:'creation',sessionHash:'token',assetId:'a',decision:'unlike',now,...overrides}) };
}

test('one vote per saved portrait survives a fresh read, without changing QA, quota or image',async t=>{
  const {raw,db,vote}=fixture(t);
  assert.equal(await vote(), 'unlike');
  assert.equal(await vote({decision:'like'}), 'unlike');
  assert.equal(await getLikeness(db,'pilot-alice','creation','a'),'unlike');
  assert.equal(await getLikeness(db,'pilot-bob','creation','a'),null);
  assert.equal(raw.prepare('SELECT count(*) n FROM portrait_quality_reviews').get().n,1);
  assert.equal(raw.prepare('SELECT count(*) n FROM invite_pilot_usage').get().n,0);
  assert.equal(raw.prepare("SELECT qa FROM assets WHERE id='a'").get().qa,'not-assessed');
});

test('wrong asset, owner, creation, expired or disabled session, failed attempt and privacy lock cannot vote',async t=>{
  const {raw,vote}=fixture(t);
  for (const change of [{assetId:'b'},{assetId:'missing'},{owner:'pilot-bob'},{sessionId:'other'},{sessionHash:'other'},{now:now+1}])
    assert.equal(await vote(change),null);
  raw.exec("UPDATE invite_pilot_accounts SET enabled=0 WHERE id='pilot-alice'");
  assert.equal(await vote(),null);
  raw.exec("UPDATE invite_pilot_accounts SET enabled=1; UPDATE generation_attempts SET status='failed'");
  assert.equal(await vote(),null);
  raw.exec("UPDATE generation_attempts SET status='succeeded'; INSERT INTO privacy_locks(owner_id,token,created_at) VALUES('pilot-alice','lock','now')");
  assert.equal(await vote(),null);
  assert.equal(raw.prepare('SELECT count(*) n FROM portrait_quality_reviews').get().n,0);
});

test('seven day summary counts each retained portrait once and keeps absent feedback separate',async t=>{
  const {raw,db,vote}=fixture(t);
  raw.exec("INSERT INTO portrait_quality_reviews VALUES('legacy','a','pilot-alice','accepted','', '2026-12-14')");
  const before=await pilotAdminOverview(db,now);
  assert.equal(before.week.newAccounts,1);
  assert.equal(before.week.saved,2);
  assert.equal(before.week.liked+before.week.unliked,0);
  await vote({now:now-1});
  await vote({assetId:'old',decision:'like'});
  const after=await pilotAdminOverview(db,now);
  assert.deepEqual([after.week.saved,after.week.liked,after.week.unliked],[2,0,1]);
  assert.deepEqual(JSON.parse(JSON.stringify(after.week.styles)),[{styleId:'M02',saved:2,reviewers:1,negativeReviewers:1,liked:0,unliked:1}]);
  const account=after.accounts.find(x=>x.handle==='alice');
  assert.deepEqual([account.saved,account.liked,account.unliked],[2,1,1]);
  assert.equal(JSON.stringify(after).includes('legacy'),false);
});

test('the cutoff excludes late votes and distinguishes repeat feedback from different guests',async t=>{
  const {raw,db,vote}=fixture(t);
  raw.prepare('UPDATE assets SET created_at=? WHERE id=?').run(iso(now-2),'old');
  raw.exec("UPDATE generation_slots SET style_id='M02'");
  await vote();
  await vote({assetId:'old',now:now-1});
  const first=(await pilotAdminOverview(db,now)).week.styles[0];
  assert.deepEqual([first.saved,first.unliked,first.negativeReviewers],[3,1,1]);
  const later=(await pilotAdminOverview(db,now+1)).week.styles[0];
  assert.deepEqual([later.saved,later.unliked,later.negativeReviewers],[2,1,1]);
  raw.prepare('UPDATE assets SET created_at=? WHERE id=?').run(iso(now-2),'a');
  const repeat=(await pilotAdminOverview(db,now+1)).week.styles[0];
  assert.deepEqual([repeat.unliked,repeat.reviewers,repeat.negativeReviewers],[2,1,1]);
});

test('delivery is self-reported, editable by the owner only and never counted as a likeness vote', async t => {
  const { db, raw, vote } = fixture(t);
  const data = { owner:'pilot-alice', sessionId:'creation', sessionHash:'token', assetId:'a', now, decision:'missing' };
  const read = () => getDelivery(db,data.owner,data.sessionId,data.assetId);
  const totals = async () => {
    const a = (await pilotAdminOverview(db,now)).accounts.find(x => x.handle === 'alice');
    return [a.saved,a.liked,a.unliked,a.usable,a.unsuitable,a.missing];
  };
  assert.equal(await read(),null);
  assert.deepEqual(await totals(),[2,0,0,0,0,0]);
  for (const change of [{assetId:'b'}, {owner:'pilot-bob'}, {sessionId:'bad'}, {now:now+1}, {decision:'like'}])
    assert.equal(await saveDelivery(db,{...data,...change}),null);
  assert.equal(await saveDelivery(db,data),'missing');
  assert.equal(await read(),'missing');
  assert.equal(await getDelivery(db,'pilot-bob',data.sessionId,data.assetId),null);
  assert.equal(await vote({decision:'like'}),'like');
  assert.deepEqual(await totals(),[2,1,0,0,0,1]);
  for (const decision of ['unsuitable','usable','usable']) assert.equal(await saveDelivery(db,{...data,decision}),decision);
  assert.equal(await read(),'usable');
  assert.deepEqual(await totals(),[2,1,0,1,0,0]);
  assert.equal(raw.prepare('SELECT count(*) n FROM invite_pilot_usage').get().n,0);
  raw.exec("UPDATE invite_pilot_accounts SET enabled=0");
  assert.equal(await saveDelivery(db,data),null);
});
