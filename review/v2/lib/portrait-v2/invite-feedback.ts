import type { V2Decision } from './contract';

export type Delivery = 'usable' | 'unsuitable' | 'missing';
export const isDelivery = (value: unknown): value is Delivery =>
  value === 'usable' || value === 'unsuitable' || value === 'missing';

type Vote = {
  owner: string; sessionId: string; sessionHash: string;
  assetId: string; decision: V2Decision; now: number;
};

// A likeness vote is separate from the formal accepted/rejected review. It never
// changes asset.qa, a generation attempt, download rights or the quota ledger.
export async function saveLikeness(db: D1Database, vote: Vote) {
  if (vote.decision !== 'like' && vote.decision !== 'unlike') return null;
  return saveReview(db, vote, 'pilot-likeness:');
}

export function saveDelivery(db: D1Database, vote: Omit<Vote, 'decision'> & { decision: Delivery }) {
  if (!isDelivery(vote.decision)) return null;
  return saveReview(db, vote, 'pilot-delivery:');
}

// A user may correct a delivery report, for example after a successful second download.
async function saveReview<T extends V2Decision | Delivery>(
  db: D1Database, vote: Omit<Vote, 'decision'> & { decision: T }, prefix: 'pilot-likeness:' | 'pilot-delivery:',
) {
  const row = await db.prepare(`INSERT INTO portrait_quality_reviews(id,asset_id,owner_id,decision,note,created_at)
    SELECT ? || e.asset_id, e.asset_id, e.owner_id, ?, '', ?
    FROM generation_evidence e
    JOIN assets x ON x.id=e.asset_id AND x.owner_id=e.owner_id
    JOIN generation_slots g ON g.id=e.slot_id AND g.owner_id=e.owner_id AND g.job_id=x.job_id
    JOIN generation_attempts t ON t.id=e.attempt_id AND t.slot_id=g.id AND t.owner_id=e.owner_id
    JOIN invite_pilot_accounts a ON a.id=e.owner_id
    JOIN invite_pilot_sessions s ON s.account_id=a.id
    WHERE e.owner_id=? AND e.asset_id=? AND g.session_id=? AND t.status='succeeded'
      AND x.kind IN ('generation_evidence','result') AND a.enabled=1 AND a.is_admin=0
      AND s.hash=? AND s.expires_at>?
      AND NOT EXISTS(SELECT 1 FROM privacy_locks WHERE owner_id=e.owner_id)
    ON CONFLICT(id) DO UPDATE SET
      decision=CASE WHEN ? THEN excluded.decision ELSE portrait_quality_reviews.decision END,
      created_at=CASE WHEN ? THEN excluded.created_at ELSE portrait_quality_reviews.created_at END
      WHERE portrait_quality_reviews.owner_id=excluded.owner_id AND portrait_quality_reviews.asset_id=excluded.asset_id
    RETURNING decision`)
    .bind(prefix, vote.decision, new Date(vote.now).toISOString(), vote.owner, vote.assetId, vote.sessionId,
      vote.sessionHash, vote.now, Number(prefix === 'pilot-delivery:'), Number(prefix === 'pilot-delivery:')).first<{decision: T}>();
  return row?.decision ?? null;
}

export async function getLikeness(db: D1Database, owner: string, sessionId: string, assetId: string) {
  const row = await db.prepare(`SELECT r.decision FROM generation_slots g
    JOIN generation_evidence e ON g.id=e.slot_id AND g.owner_id=e.owner_id
    JOIN portrait_quality_reviews r ON r.id='pilot-likeness:' || e.asset_id AND r.owner_id=e.owner_id AND r.asset_id=e.asset_id
    WHERE e.asset_id=? AND g.session_id=? AND g.owner_id=? AND r.decision IN ('like','unlike')`)
    .bind(assetId, sessionId, owner).first<{decision: V2Decision}>();
  return row?.decision ?? null;
}

export async function getDelivery(db: D1Database, owner: string, sessionId: string, assetId: string) {
  const row = await db.prepare(`SELECT r.decision FROM generation_slots g
    JOIN generation_evidence e ON g.id=e.slot_id AND g.owner_id=e.owner_id
    JOIN portrait_quality_reviews r ON r.id='pilot-delivery:' || e.asset_id AND r.owner_id=e.owner_id AND r.asset_id=e.asset_id
    WHERE e.asset_id=? AND g.session_id=? AND g.owner_id=?`)
    .bind(assetId, sessionId, owner).first<{decision: string}>();
  return isDelivery(row?.decision) ? row.decision : null;
}
