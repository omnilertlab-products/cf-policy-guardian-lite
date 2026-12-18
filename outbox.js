// Minimal durable D1 outbox: enqueue approved actions, claim them
// with a compare-and-swap lease, complete holder-only. Retries back
// off exponentially; exhausted jobs dead-letter instead of looping.
// MIT licensed; see README.md.

export const OUTBOX_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS outbox_events (
     id TEXT PRIMARY KEY,
     job_type TEXT NOT NULL,
     payload_json TEXT NOT NULL,
     idempotency_key TEXT UNIQUE,
     status TEXT NOT NULL DEFAULT 'pending',
     attempts INTEGER NOT NULL DEFAULT 0,
     lease_owner TEXT,
     lease_expires_at TEXT,
     next_attempt_at TEXT,
     result_json TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_outbox_due
     ON outbox_events(status, next_attempt_at)`,
];

export async function ensureOutboxSchema(db) {
  if (typeof db.batch === 'function') {
    await db.batch(OUTBOX_SCHEMA.map((sql) => db.prepare(sql)));
  } else {
    for (const sql of OUTBOX_SCHEMA) await db.prepare(sql).run();
  }
}

// Idempotent enqueue: the same idempotency_key never creates two jobs.
export async function enqueueJob(db, { jobType, payload, idempotencyKey = null }) {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const res = await db.prepare(
    `INSERT OR IGNORE INTO outbox_events
       (id, job_type, payload_json, idempotency_key, status, attempts,
        next_attempt_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?)`)
    .bind(id, jobType, JSON.stringify(payload ?? {}), idempotencyKey, now, now, now)
    .run();
  return { id, inserted: Number(res?.meta?.changes ?? 0) > 0 };
}

// Claim due jobs. The UPDATE ... WHERE status/attempts match is the
// CAS: two runners racing the same row, exactly one wins the lease.
export async function claimJobs(db, { owner, limit = 10, leaseSeconds = 120 } = {}) {
  const now = new Date();
  const nowIso = now.toISOString();
  const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
  const due = (await db.prepare(
    `SELECT * FROM outbox_events
      WHERE (status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?))
         OR (status = 'leased' AND lease_expires_at <= ?)
      ORDER BY created_at ASC LIMIT ?`)
    .bind(nowIso, nowIso, limit).all()).results || [];
  const claimed = [];
  for (const job of due) {
    const res = await db.prepare(
      `UPDATE outbox_events
          SET status = 'leased', lease_owner = ?, lease_expires_at = ?,
              attempts = attempts + 1, updated_at = ?
        WHERE id = ? AND attempts = ? AND status = ?`)
      .bind(owner, leaseUntil, nowIso, job.id, job.attempts, job.status).run();
    if (Number(res?.meta?.changes ?? 0) === 1) {
      claimed.push({ ...job, attempts: job.attempts + 1, lease_owner: owner,
        payload: JSON.parse(job.payload_json || '{}') });
    }
  }
  return claimed;
}

// Holder-only completion: a runner that lost its lease cannot
// overwrite the winner's result. Failures back off (2^attempts
// minutes, capped) and dead-letter after maxAttempts.
export async function completeJob(db, { id, owner, ok, result = null, maxAttempts = 5 }) {
  const now = new Date();
  const nowIso = now.toISOString();
  const row = await db.prepare(`SELECT * FROM outbox_events WHERE id = ?`)
    .bind(id).first();
  if (!row || row.lease_owner !== owner || row.status !== 'leased') {
    return { updated: false, reason: 'not_lease_holder' };
  }
  if (ok) {
    await db.prepare(
      `UPDATE outbox_events SET status = 'done', result_json = ?,
              lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
        WHERE id = ? AND lease_owner = ?`)
      .bind(JSON.stringify(result ?? {}), nowIso, id, owner).run();
    return { updated: true, status: 'done' };
  }
  const dead = row.attempts >= maxAttempts;
  const backoffMs = Math.min(2 ** row.attempts, 60) * 60_000;
  await db.prepare(
    `UPDATE outbox_events SET status = ?, next_attempt_at = ?,
            lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
      WHERE id = ? AND lease_owner = ?`)
    .bind(dead ? 'dead' : 'pending',
      new Date(now.getTime() + backoffMs).toISOString(), nowIso, id, owner).run();
  return { updated: true, status: dead ? 'dead' : 'pending' };
}
