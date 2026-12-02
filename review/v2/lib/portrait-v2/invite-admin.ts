export type PilotAccountSummary = {
  id: string; handle: string; quota: number; used: number; saved: number; enabled: number;
  createdAt: number; lastLoginAt: number | null;
};

export type PilotCodeSummary = {
  id: string; quota: number; expiresAt: number; revokedAt: number | null; account: string | null;
};

export async function pilotAdminOverview(db: D1Database) {
  const [accounts, codes] = await Promise.all([
    db.prepare(`SELECT a.id, a.handle, a.quota_calls quota, a.enabled, a.created_at createdAt, a.last_login_at lastLoginAt,
      (SELECT COUNT(*) FROM invite_pilot_usage WHERE account_id=a.id) used,
      (SELECT COUNT(*) FROM generation_evidence WHERE owner_id=a.id) saved
      FROM invite_pilot_accounts a WHERE a.is_admin=0 ORDER BY a.created_at DESC`).all<PilotAccountSummary>(),
    db.prepare(`SELECT c.hash id, c.quota_calls quota, c.expires_at expiresAt, c.revoked_at revokedAt, a.handle account
      FROM invite_pilot_codes c LEFT JOIN invite_pilot_accounts a ON a.code_hash=c.hash
      WHERE c.is_admin=0 ORDER BY c.created_at DESC`).all<PilotCodeSummary>(),
  ]);
  return { accounts: accounts.results, codes: codes.results };
}
