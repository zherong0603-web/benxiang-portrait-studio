import type { V2Creation, V2Result } from './contract';

type LibraryRow = {
  id: string; createdAt: string; updatedAt: string; status: string; styleId: string;
  slotId: string | null; slotStatus: string | null; attemptId: string | null;
  assetId: string | null; qa: string; archive: number;
};

type ArchiveJob = { id: string; style_id: string; created_at: string; results: V2Result[] };

// The route supplies the authenticated owner. Read all session jobs in one
// snapshot, including withdrawn styles, without fetching references or recipes.
export async function readPilotLibrary(db: D1Database, owner: string) {
  const stamp = new Date().toISOString();
  const rows = await db.prepare(`WITH allowed_jobs AS (
    SELECT j.id, j.owner_id, j.style_id, j.created_at, j.updated_at
    FROM jobs j JOIN invite_pilot_accounts p ON p.id=j.owner_id AND p.enabled=1 AND p.is_admin=0
    WHERE j.owner_id=? AND j.deletion_token IS NULL AND NOT EXISTS (SELECT 1 FROM privacy_locks WHERE owner_id=j.owner_id)
      AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.job_id=j.id AND o.payment_status!='cancelled'
        AND (o.owner_id!=j.owner_id OR o.payment_status!='paid' OR o.fulfillment_status!='delivered'))
  ), permitted AS (
    SELECT s.id, s.owner_id, s.created_at createdAt, s.status, MAX(s.updated_at,j.updated_at) updatedAt,
      j.id jobId, sj.position, j.style_id styleId
    FROM allowed_jobs j
    JOIN portrait_session_jobs sj ON sj.job_id=j.id AND sj.owner_id=j.owner_id
    JOIN portrait_sessions s ON s.id=sj.session_id AND s.owner_id=j.owner_id
  )
  SELECT p.id AS id, p.createdAt, MAX(p.updatedAt,COALESCE(t.updated_at,'')) updatedAt, p.status, p.styleId,
    g.id slotId, CASE WHEN t.lease_expires_at<=? AND t.status='dispatched' THEN 'needs_reconciliation'
      WHEN t.lease_expires_at<=? AND t.status='leased' THEN 'failed'
      ELSE COALESCE(t.status,'ready') END slotStatus, t.id attemptId,
    NULL assetId, NULL qa, p.position, g.slot_index slotIndex, 0 archive
  FROM permitted p
  LEFT JOIN generation_slots g ON g.session_id=p.id AND g.job_id=p.jobId AND g.owner_id=p.owner_id
  LEFT JOIN generation_attempts t ON t.id=(SELECT a.id FROM generation_attempts a
    WHERE a.slot_id=g.id AND a.owner_id=p.owner_id ORDER BY a.ordinal DESC LIMIT 1)
  UNION ALL
  SELECT p.id, p.createdAt, MAX(p.updatedAt,x.created_at) updatedAt, p.status, p.styleId,
    e.slot_id, NULL, NULL, x.id, x.qa, p.position, NULL, 0
  FROM permitted p
  JOIN assets x ON x.job_id=p.jobId AND x.owner_id=p.owner_id AND x.kind IN ('result','generation_evidence')
  LEFT JOIN generation_evidence e ON e.asset_id=x.id
  WHERE (x.kind='result' AND e.asset_id IS NULL) OR (e.owner_id=p.owner_id AND EXISTS (
    SELECT 1 FROM generation_slots g JOIN generation_attempts t ON t.slot_id=g.id AND t.owner_id=g.owner_id
    WHERE g.id=e.slot_id AND g.session_id=p.id AND g.job_id=p.jobId AND g.owner_id=p.owner_id
      AND t.id=e.attempt_id AND t.status='succeeded'))
  UNION ALL
  SELECT j.id, j.created_at, j.updated_at, NULL, j.style_id, NULL, NULL, NULL, x.id, x.qa, NULL, NULL, 1
  FROM allowed_jobs j JOIN assets x ON x.job_id=j.id AND x.owner_id=j.owner_id AND x.kind='result'
  WHERE NOT EXISTS (SELECT 1 FROM portrait_session_jobs WHERE job_id=j.id)
    AND NOT EXISTS (SELECT 1 FROM generation_evidence WHERE asset_id=x.id)
  ORDER BY createdAt DESC, id, position, slotIndex, assetId`).bind(owner, stamp, stamp).all<LibraryRow>();

  const sessions = new Map<string, V2Creation>();
  const jobs = new Map<string, ArchiveJob>();
  for (const item of rows.results) {
    const result = item.assetId
      ? { id: item.assetId, url: '/api/assets/' + item.assetId, slotId: item.slotId, qa: item.qa } : null;
    if (item.archive && result) {
      let job = jobs.get(item.id);
      if (!job) {
        job = { id: item.id, style_id: item.styleId, created_at: item.createdAt, results: [] };
        jobs.set(item.id, job);
      }
      job.results.push(result);
      continue;
    }
    let session = sessions.get(item.id);
    if (!session) {
      session = { id: item.id, createdAt: item.createdAt, updatedAt: item.updatedAt, status: item.status,
        styleIds: [], slots: [], results: [], costs: [] };
      sessions.set(item.id, session);
    }
    if (item.updatedAt > session.updatedAt) session.updatedAt = item.updatedAt;
    if (!session.styleIds.includes(item.styleId)) session.styleIds.push(item.styleId);
    if (result) {
      session.results.push(result);
    } else if (item.slotId && item.slotStatus) {
      session.slots.push({ id: item.slotId, styleId: item.styleId, status: item.slotStatus, attemptId: item.attemptId });
    }
  }
  for (const session of sessions.values()) {
    if (session.status === 'cancelled') continue;
    const statuses = session.slots.map(slot => slot.status);
    if (statuses.includes('dispatched') || statuses.includes('leased')) session.status = 'running';
    else if (statuses.includes('queued')) session.status = 'queued';
    else if (statuses.includes('needs_reconciliation')) session.status = 'needs_reconciliation';
    else if (session.results.length) session.status = 'awaiting_review';
    else if (statuses.includes('failed')) session.status = 'failed';
  }
  return { sessions: [...sessions.values()], jobs: [...jobs.values()] };
}
