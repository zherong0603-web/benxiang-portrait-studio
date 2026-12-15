import { generationBudgetConfig } from '../generation-budget';
import { pilotAdminOverview } from './invite-admin';
import { inviteCodeClockSql } from './invite-password';

export type PilotCapacity = {
  configured: boolean;
  remainingCalls: number;
  accountCalls: number;
  codeCalls: number;
  availableCalls: number;
  shortfallCalls: number;
};

// Migration 0004 accepts one CNY per call and keeps usage after a job is deleted.
// Registration transfers the code's unused calls to the account. Disabling login
// retains those calls so reactivation never requires an extra allocation.
const callMicro = 1_000_000;
const capacitySql = `SELECT *, CAST(MAX(0, ? - reservedMicro) / ${callMicro} AS INTEGER) remainingCalls
  FROM (SELECT
    (SELECT COALESCE(SUM(reserved_micro),0) FROM generation_cost_reservations WHERE currency=?) reservedMicro,
    (SELECT COALESCE(SUM(MAX(0, a.quota_calls -
      (SELECT COUNT(*) FROM invite_pilot_usage WHERE account_id=a.id))),0)
      FROM invite_pilot_accounts a WHERE a.is_admin=0) accountCalls,
    (SELECT COALESCE(SUM(c.quota_calls),0) FROM invite_pilot_codes c
      WHERE c.is_admin=0 AND c.revoked_at IS NULL AND c.expires_at>${inviteCodeClockSql}
      AND NOT EXISTS (SELECT 1 FROM invite_pilot_accounts WHERE code_hash=c.hash)) codeCalls)`;

function policy(env: Cloudflare.Env) {
  const config = generationBudgetConfig(env);
  const configured = config?.currency === 'CNY' && config.perCallMicro === callMicro;
  return { config, configured, params: [configured ? config.limitMicro : 0, config?.currency ?? 'CNY'] };
}

// Embed the balance in the write so competing requests cannot spend a stale read.
export function pilotAvailableCalls(env: Cloudflare.Env) {
  const { params } = policy(env);
  return { sql: `(SELECT MAX(0, remainingCalls-accountCalls-codeCalls) FROM (${capacitySql}))`, params };
}

export async function pilotAdminSummary(db: D1Database, env: Cloudflare.Env) {
  const { config, configured, params } = policy(env);
  const row = await db.prepare(`SELECT *, ${inviteCodeClockSql} checkedAt FROM (${capacitySql})`).bind(...params).first<{
    checkedAt: number; reservedMicro: number; remainingCalls: number; accountCalls: number; codeCalls: number;
  }>();
  if (!row) throw new Error('Missing pilot capacity summary');
  const overview = await pilotAdminOverview(db, row.checkedAt);
  const { reservedMicro, remainingCalls, accountCalls, codeCalls } = row;
  const balance = remainingCalls - accountCalls - codeCalls;
  const capacity: PilotCapacity = {
    configured, remainingCalls, accountCalls, codeCalls,
    availableCalls: Math.max(0, balance), shortfallCalls: Math.max(0, -balance),
  };
  const budget = config ? { ...config, reservedMicro, remainingMicro: Math.max(0, config.limitMicro - reservedMicro) } : undefined;
  return { ...overview, budget, capacity };
}
