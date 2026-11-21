// Retention removes a bounded number of OWNERSHIP rows, with eligibility
// rechecked at the delete. Last-owner triggers preserve immutable GC jobs.
import { getService } from '../pay/services'
import { BlobWorkBudget, runBlobGc, type BlobGcSummary } from './objects'

export interface BlobRetentionSummary {
  blobs_deleted: number
  objects_gc: number
  gc_failed?: number
  staging_retired?: number
  scan_keys?: number
  d1_reserved?: number
  r2_reserved?: number
}

export async function runBlobRetention(
  db: D1Database, bucket: R2Bucket, limit = 100, now = Math.floor(Date.now() / 1000),
  budget = new BlobWorkBudget(),
): Promise<BlobRetentionSummary> {
  const max = Number.isFinite(limit) ? Math.max(0, Math.min(1000, Math.floor(limit))) : 0
  const grace = getService('blossom').graceSec
  let blobsDeleted = 0
  if (max && budget.reserve(1)) {
    const rows = await db.prepare(
      `SELECT b.sha256,b.pubkey_hex FROM blobs b
       JOIN entitlements e ON e.pubkey_hex=b.pubkey_hex AND e.service='blossom'
       WHERE e.status='expired' AND e.paid_until IS NOT NULL AND e.paid_until+?<=?
       ORDER BY b.pubkey_hex,b.sha256 LIMIT ?`,
    ).bind(grace, now, max).all<{ sha256: string; pubkey_hex: string }>()
    for (const row of rows.results ?? []) {
      if (!budget.reserve(1)) break
      const removed = await db.prepare(
        `DELETE FROM blobs WHERE sha256=? AND pubkey_hex=? AND EXISTS(
          SELECT 1 FROM entitlements e WHERE e.pubkey_hex=blobs.pubkey_hex AND e.service='blossom'
          AND e.status='expired' AND e.paid_until IS NOT NULL AND e.paid_until+?<=?)`,
      ).bind(row.sha256, row.pubkey_hex, grace, now).run()
      blobsDeleted += removed.meta.changes ?? 0
    }
  }
  const gc: BlobGcSummary = await runBlobGc(db, bucket, now, { budget, limit: 25, scanKeys: 25, stagingLimit: 25 })
  return { blobs_deleted: blobsDeleted, ...gc, d1_reserved: budget.d1Reserved, r2_reserved: budget.r2Reserved }
}
