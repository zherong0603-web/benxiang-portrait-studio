import type { V2Style } from './contract';

export type PilotAccountSummary = {
  id: string; handle: string; quota: number; used: number; saved: number; enabled: number;
  uploaded: number; created: number; usable: number; unsuitable: number; missing: number; liked: number; unliked: number;
  createdAt: number; lastLoginAt: number | null;
};

export type PilotCodeSummary = {
  id: string; quota: number; createdAt: number; expiresAt: number; revokedAt: number | null; account: string | null;
};

type StyleSummary = { styleId: string; reviewers: number; negativeReviewers: number; saved: number; liked: number; unliked: number };
export type PilotWeek = {
  since: number; until: number; newAccounts: number; saved: number;
  liked: number; unliked: number; styles: StyleSummary[];
};

export type AdminStyle = V2Style & { visible: boolean };

export async function pilotAdminStyles(db: D1Database, catalogue: V2Style[]): Promise<AdminStyle[]> {
  const rows = await db.prepare('SELECT style_id FROM invite_pilot_hidden_styles').all<{style_id: string}>();
  const hidden = new Set(rows.results.map(row => row.style_id));
  return catalogue.map(style => ({ ...style, visible: !hidden.has(style.id) }));
}

export async function pilotAdminOverview(db: D1Database, until = Date.now()) {
  const since = until - 7 * 86400000;
  const [accounts, codes, styles] = await Promise.all([
    db.prepare(`SELECT a.id, a.handle, a.quota_calls quota, a.enabled, a.created_at createdAt, a.last_login_at lastLoginAt,
      (SELECT COUNT(*) FROM invite_pilot_usage WHERE account_id=a.id) used,
      EXISTS(SELECT 1 FROM assets WHERE owner_id=a.id AND kind='reference') uploaded,
      EXISTS(SELECT 1 FROM portrait_sessions WHERE owner_id=a.id) created,
      COALESCE(v.usable,0) usable, COALESCE(v.unsuitable,0) unsuitable, COALESCE(v.missing,0) missing,
      COALESCE(v.saved,0) saved, COALESCE(v.liked,0) liked, COALESCE(v.unliked,0) unliked
      FROM invite_pilot_accounts a LEFT JOIN (
        SELECT e.owner_id, COUNT(*) saved,
          COUNT(CASE WHEN d.decision='usable' THEN 1 END) usable,
          COUNT(CASE WHEN d.decision='unsuitable' THEN 1 END) unsuitable,
          COUNT(CASE WHEN d.decision='missing' THEN 1 END) missing,
          COUNT(CASE WHEN r.decision='like' THEN 1 END) liked,
          COUNT(CASE WHEN r.decision='unlike' THEN 1 END) unliked
        FROM generation_evidence e LEFT JOIN portrait_quality_reviews r
          ON r.id='pilot-likeness:' || e.asset_id AND r.owner_id=e.owner_id AND r.asset_id=e.asset_id
        LEFT JOIN portrait_quality_reviews d
          ON d.id='pilot-delivery:' || e.asset_id AND d.owner_id=e.owner_id AND d.asset_id=e.asset_id
        GROUP BY e.owner_id
      ) v ON v.owner_id=a.id WHERE a.is_admin=0 ORDER BY a.created_at DESC`).all<PilotAccountSummary>(),
    db.prepare(`SELECT c.hash id, c.quota_calls quota, c.created_at createdAt, c.expires_at expiresAt, c.revoked_at revokedAt, a.handle account
      FROM invite_pilot_codes c LEFT JOIN invite_pilot_accounts a ON a.code_hash=c.hash
      WHERE c.is_admin=0 ORDER BY c.created_at DESC`).all<PilotCodeSummary>(),
    // Same cohort for the numerator and denominator. Older portraits rated today
    // remain visible on their account, outside the seven-day saved-photo count.
    db.prepare(`SELECT g.style_id styleId, COUNT(*) saved,
      COUNT(DISTINCT CASE WHEN r.decision IN ('like','unlike') THEN e.owner_id END) reviewers,
      COUNT(DISTINCT CASE WHEN r.decision='unlike' THEN e.owner_id END) negativeReviewers,
      COUNT(CASE WHEN r.decision='like' THEN 1 END) liked,
      COUNT(CASE WHEN r.decision='unlike' THEN 1 END) unliked
      FROM generation_evidence e
      JOIN assets x ON x.id=e.asset_id AND x.owner_id=e.owner_id
      JOIN generation_slots g ON g.id=e.slot_id AND g.owner_id=e.owner_id
      JOIN invite_pilot_accounts a ON a.id=e.owner_id AND a.is_admin=0
      LEFT JOIN portrait_quality_reviews r
        ON r.id='pilot-likeness:' || e.asset_id AND r.owner_id=e.owner_id AND r.asset_id=e.asset_id
        AND r.created_at<?
      WHERE x.created_at>=? AND x.created_at<? GROUP BY g.style_id ORDER BY unliked DESC, g.style_id`)
      .bind(new Date(until).toISOString(), new Date(since).toISOString(), new Date(until).toISOString()).all<StyleSummary>(),
  ]);
  const week: PilotWeek = {
    since, until, styles: styles.results,
    newAccounts: accounts.results.filter(a => a.createdAt >= since && a.createdAt < until).length,
    saved: 0, liked: 0, unliked: 0,
  };
  for (const style of week.styles) {
    week.saved += style.saved;
    week.liked += style.liked;
    week.unliked += style.unliked;
  }
  return { accounts: accounts.results, codes: codes.results, week };
}
