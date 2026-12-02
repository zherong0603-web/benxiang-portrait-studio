import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

const migrations = ['0000_crazy_bloodaxe', '0001_commercial_foundation', '0002_portrait_creations', '0003_pro_generation_recovery', '0004_invite_pilot'];
const files = await Promise.all(migrations.map(name => readFile(new URL('../../drizzle/' + name + '.sql', import.meta.url), 'utf8')));

function fixture() {
  const db = new DatabaseSync(':memory:');
  files.forEach(sql => db.exec(sql));
  db.exec('PRAGMA foreign_keys=OFF');
  const at = Date.now();
  const invite = db.prepare('INSERT INTO invite_pilot_codes(hash,quota_calls,expires_at,created_at) VALUES(?,?,?,?)');
  const account = db.prepare("INSERT INTO invite_pilot_accounts(id,code_hash,handle,quota_calls,credential_id,credential_key,sign_count,created_at) VALUES(?,?,?,1,?,'key',0,?)");
  const attempt = db.prepare("INSERT INTO generation_attempts(id,slot_id,owner_id,ordinal,status,provider,model,created_at,updated_at) VALUES(?,?,?,1,'leased','ark','model','now','now')");
  return {db, at, invite, account, attempt};
}

test('a code cannot be attached to two distinct accounts', () => {
  const {db, at, invite, account} = fixture();
  invite.run('first', 1, at+1000, at);
  account.run('pilot-a', 'first', 'alice', 'credential-a', at);
  assert.throws(() => account.run('pilot-b', 'first', 'bob', 'credential-b', at), /UNIQUE/);
  assert.equal(db.prepare('SELECT count(*) n FROM invite_pilot_accounts').get().n, 1);
});

test('quota stays consumed after an attempt disappears and disabled guests cannot reserve', () => {
  const {db, at, invite, account, attempt} = fixture();
  invite.run('first', 1, at+1000, at);
  account.run('pilot-a', 'first', 'alice', 'credential-a', at);
  attempt.run('a1', 'slot-1', 'pilot-a');
  attempt.run('a2', 'slot-2', 'pilot-a');
  attempt.run('a3', 'slot-3', 'pilot-a');
  const reserve = db.prepare("INSERT OR IGNORE INTO generation_cost_reservations(attempt_id,reserved_micro,currency,created_at) VALUES(?,1000000,'CNY','now')");
  assert.equal(reserve.run('a1').changes, 1);
  assert.equal(reserve.run('a2').changes, 0);
  db.exec("DELETE FROM generation_attempts WHERE id='a1'");
  assert.equal(reserve.run('a2').changes, 0);
  db.exec("UPDATE invite_pilot_accounts SET quota_calls=2 WHERE id='pilot-a'");
  assert.equal(reserve.run('a2').changes, 1);
  db.exec("UPDATE invite_pilot_accounts SET enabled=0, quota_calls=9 WHERE id='pilot-a'");
  assert.equal(reserve.run('a3').changes, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM invite_pilot_usage').get().n, 2);
});

test('legacy reservations are unaffected and a fabricated pilot ID has no quota', () => {
  const {db, attempt} = fixture();
  attempt.run('old', 'slot-1', 'legacy-user');
  attempt.run('bad', 'slot-2', 'pilot-unknown');
  const reserve = db.prepare("INSERT OR IGNORE INTO generation_cost_reservations(attempt_id,reserved_micro,currency,created_at) VALUES(?,1000000,'CNY','now')");
  assert.equal(reserve.run('old').changes, 1);
  assert.equal(reserve.run('bad').changes, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM invite_pilot_usage').get().n, 0);
});
