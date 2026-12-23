// D1 publishes immutable R2 generations. A delayed delete can only affect a
// retired physical key, never a later upload at the same public SHA-256 URL.
export const STAGING_TTL_SEC = 3600
const GC_LEASE_SEC = 120
const GENERATED_KEY = /^objects\/([a-f0-9]{64})\/[a-f0-9-]{36}$/

export interface BlobUpload {
  key: string
  sha256: string
  pubkey: string
}

export async function beginBlobUpload(db: D1Database, sha256: string, pubkey: string, now: number): Promise<BlobUpload> {
  const key = `objects/${sha256}/${crypto.randomUUID()}`
  // No put may precede this durable intent; expired intents cannot publish.
  await db.prepare(
    "INSERT INTO blob_objects(object_key,sha256,state,staging_pubkey,created_at) VALUES (?,?,'staging',?,?)",
  ).bind(key, sha256, pubkey, now).run()
  return { key, sha256, pubkey }
}

export async function abandonBlobUpload(db: D1Database, upload: BlobUpload): Promise<void> {
  await db.prepare(
    "UPDATE blob_objects SET state='retired',staging_pubkey=NULL,next_attempt_at=0 WHERE object_key=? AND state='staging'",
  ).bind(upload.key).run()
}

/** put has completed and verified SHA-256; publish all metadata atomically. */
export async function publishBlobUpload(
  db: D1Database,
  upload: BlobUpload,
  args: {
    size: number
    type: string | null
    now: number
    isFree: boolean
    repairKey?: string
    /** W-SEC-8: se valorizzati, quota per-utente e cap globale free vengono
     *  riverificati atomicamente nella stessa transazione di pubblicazione. */
    quotaBytes?: number
    freeCapBytes?: number
  },
): Promise<boolean> {
  const quotaLim = args.quotaBytes ?? null
  const freeLim = args.isFree && args.freeCapBytes !== undefined ? args.freeCapBytes : null
  const budgetGuard =
    `(? IS NULL OR EXISTS(SELECT 1 FROM blobs WHERE sha256=? AND pubkey_hex=?)
       OR COALESCE((SELECT SUM(size) FROM blobs WHERE pubkey_hex=?), 0) + ? <= ?)
     AND (? IS NULL OR EXISTS(SELECT 1 FROM blobs WHERE sha256=?)
       OR COALESCE((SELECT v FROM blossom_meta WHERE k='free_bytes'), 0) + ? <= ?)`
  const budgetArgs = [
    quotaLim, upload.sha256, upload.pubkey, upload.pubkey, args.size, quotaLim ?? 0,
    freeLim, upload.sha256, args.size, freeLim ?? 0,
  ]
  const result = await db.batch([
    db.prepare(
      `INSERT INTO blob_heads(sha256,object_key)
       SELECT sha256,object_key FROM blob_objects
       WHERE object_key=? AND state='staging' AND staging_pubkey=?
         AND NOT EXISTS(SELECT 1 FROM blob_heads WHERE sha256=?)
         AND ${budgetGuard}`,
    ).bind(upload.key, upload.pubkey, upload.sha256, ...budgetArgs),
    // A verified re-upload must also repair an R2 object lost out-of-band.
    // Fence the replacement against the exact missing generation we observed.
    db.prepare(
      `UPDATE blob_heads SET object_key=? WHERE sha256=? AND object_key=?
       AND EXISTS(SELECT 1 FROM blob_objects WHERE object_key=? AND state='staging' AND staging_pubkey=?)`,
    ).bind(upload.key, upload.sha256, args.repairKey ?? null, upload.key, upload.pubkey),
    db.prepare(
      `INSERT INTO blobs(sha256,pubkey_hex,size,type,created_at)
       SELECT ?,?,?,?,? FROM blob_objects o WHERE o.object_key=? AND o.staging_pubkey=?
         AND o.state IN ('staging','live')
         AND EXISTS(SELECT 1 FROM blob_heads h JOIN blob_objects live ON live.object_key=h.object_key
                    WHERE h.sha256=? AND live.state='live')
         AND ${budgetGuard}
       ON CONFLICT(sha256,pubkey_hex) DO NOTHING`,
    ).bind(upload.sha256, upload.pubkey, args.size, args.type, args.now, upload.key, upload.pubkey, upload.sha256, ...budgetArgs),
    // Concurrent upload winner already has a head (or quota rejected this upload);
    // the unused staging candidate is retired for GC.
    db.prepare(
      "UPDATE blob_objects SET state='retired',staging_pubkey=NULL,next_attempt_at=0 WHERE object_key=? AND state='staging'",
    ).bind(upload.key),
    db.prepare("UPDATE blob_objects SET staging_pubkey=NULL WHERE object_key=? AND state='live'").bind(upload.key),
    db.prepare(
      `INSERT OR IGNORE INTO blob_billing(sha256,is_free,size)
       SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM blobs WHERE sha256=? AND pubkey_hex=?)`,
    ).bind(upload.sha256, args.isFree ? 1 : 0, args.size, upload.sha256, upload.pubkey),
    db.prepare('SELECT 1 AS owned FROM blobs WHERE sha256=? AND pubkey_hex=?').bind(upload.sha256, upload.pubkey),
  ])
  return (result[result.length - 1].results?.length ?? 0) > 0
}

export async function publishStoredBlobUpload(
  db: D1Database, bucket: R2Bucket, upload: BlobUpload,
  args: { size: number; type: string | null; now: number; isFree: boolean; quotaBytes?: number; freeCapBytes?: number },
): Promise<boolean> {
  const current = await blobObjectKey(db, upload.sha256)
  const repairKey = current && !(await bucket.head(current)) ? current : undefined
  return publishBlobUpload(db, upload, { ...args, repairKey })
}

export async function blobObjectKey(db: D1Database, sha256: string): Promise<string | null> {
  const row = await db.prepare(
    "SELECT h.object_key FROM blob_heads h JOIN blob_objects o ON o.object_key=h.object_key WHERE h.sha256=? AND o.state='live'",
  ).bind(sha256).first<{ object_key: string }>()
  // No generic raw-hash fallback: all owned legacy objects are backfilled.
  return row?.object_key ?? null
}

/** Shared ceilings. Reserve the worst-case statements before starting an item.
 * Counts are conservative reservations, including failure/finalization; trigger
 * statements run in D1 and are bounded by the number of ownerships removed.
 * A deadline stops NEW work; it cannot cancel an in-flight R2 request.
 */
export class BlobWorkBudget {
  d1Reserved = 0
  r2Reserved = 0
  private readonly deadline: number
  constructor(
    readonly maxD1 = 500,
    readonly maxR2 = 50,
    deadlineMs = 15_000,
    private readonly clock: () => number = Date.now,
  ) { this.deadline = clock() + deadlineMs }
  reserve(d1: number, r2 = 0): boolean {
    if (this.clock() >= this.deadline || this.d1Reserved + d1 > this.maxD1 || this.r2Reserved + r2 > this.maxR2) return false
    this.d1Reserved += d1
    this.r2Reserved += r2
    return true
  }
}

export interface BlobGcSummary {
  objects_gc: number
  gc_failed: number
  staging_retired: number
  scan_keys: number
}

interface GcRow { object_key: string; sha256: string; attempts: number }
function bounded(n: number, max = 1000): number {
  return Number.isFinite(n) ? Math.min(max, Math.max(0, Math.floor(n))) : 0
}

/** Recover late writes too: a staging put may finish AFTER its first GC delete.
 * A persistent bounded listing eventually rediscovers its never-reused key.
 * Only the generated prefix is swept; unknown legacy raw keys need inventory.
 */
async function scanGeneratedOrphans(
  db: D1Database, bucket: R2Bucket, now: number, maxKeys: number, budget: BlobWorkBudget,
): Promise<number> {
  const limit = bounded(maxKeys)
  if (!limit || !budget.reserve(2 + limit, 1)) return 0
  const old = await db.prepare("SELECT v FROM blob_gc_meta WHERE k='scan_cursor'").first<{ v: string }>()
  const cursor = old?.v ?? ''
  const page = await bucket.list({ prefix: 'objects/', limit, ...(cursor ? { cursor } : {}) })
  for (const obj of page.objects.slice(0, limit)) {
    const match = GENERATED_KEY.exec(obj.key)
    if (!match) continue
    // Existing live/staging records are untouched. A stale publisher cannot
    // recreate a deleted intent, so claiming an unregistered UUID is safe.
    await db.prepare(
      "INSERT OR IGNORE INTO blob_objects(object_key,sha256,state,created_at,next_attempt_at) VALUES (?,?,'retired',?,?)",
    ).bind(obj.key, match[1], now, now).run()
  }
  const next = page.truncated ? page.cursor : ''
  // Invalid page must not falsely reset the cursor and starve following pages.
  if (next === undefined) throw new Error('R2 listing did not return a continuation cursor')
  await db.prepare("UPDATE blob_gc_meta SET v=? WHERE k='scan_cursor' AND v=?").bind(next, cursor).run()
  return Math.min(page.objects.length, limit)
}

export async function runBlobGc(
  db: D1Database, bucket: R2Bucket, now: number,
  options: { limit?: number; scanKeys?: number; stagingLimit?: number; onlyKey?: string; budget?: BlobWorkBudget } = {},
): Promise<BlobGcSummary> {
  const limit = bounded(options.limit ?? 25)
  const budget = options.budget ?? new BlobWorkBudget()
  const summary: BlobGcSummary = { objects_gc: 0, gc_failed: 0, staging_retired: 0, scan_keys: 0 }
  const stagingLimit = bounded(options.stagingLimit ?? limit)
  if (stagingLimit && budget.reserve(1)) {
    const retired = await db.prepare(
      `UPDATE blob_objects SET state='retired',staging_pubkey=NULL,next_attempt_at=?
       WHERE object_key IN (SELECT object_key FROM blob_objects WHERE state='staging' AND created_at<=?
                            ORDER BY created_at,object_key LIMIT ?)`,
    ).bind(now, now - STAGING_TTL_SEC, stagingLimit).run()
    summary.staging_retired = retired.meta.changes ?? 0
  }
  // Listing failure must not prevent ordinary durable jobs from making progress.
  try { summary.scan_keys = await scanGeneratedOrphans(db, bucket, now, options.scanKeys ?? 25, budget) }
  catch { summary.gc_failed++ }
  if (!limit || !budget.reserve(1)) return summary
  const rows = await db.prepare(
    `SELECT object_key,sha256,attempts FROM blob_objects WHERE state='retired'
      AND next_attempt_at<=? AND lease_until<=? AND (? IS NULL OR object_key=?)
      ORDER BY next_attempt_at,object_key LIMIT ?`,
  ).bind(now, now, options.onlyKey ?? null, options.onlyKey ?? null, limit).all<GcRow>()
  for (const row of rows.results ?? []) {
    // claim + validation + two finalization statements OR one failure update.
    if (!budget.reserve(5, 1)) break
    const token = crypto.randomUUID()
    const claim = await db.prepare(
      `UPDATE blob_objects SET lease_token=?,lease_until=?,attempts=attempts+1
       WHERE object_key=? AND state='retired' AND next_attempt_at<=? AND lease_until<=?`,
    ).bind(token, now + GC_LEASE_SEC, row.object_key, now, now).run()
    if (!(claim.meta.changes ?? 0)) continue
    try {
      const safe = await db.prepare(
        `SELECT 1 AS safe FROM blob_objects o WHERE o.object_key=? AND o.state='retired' AND o.lease_token=?
         AND NOT EXISTS(SELECT 1 FROM blob_heads h WHERE h.object_key=o.object_key)`,
      ).bind(row.object_key, token).first()
      if (!safe) continue
      // Physical keys are never reused. Another GC may retry after our lease
      // expires; neither delete can affect a new generation of this SHA.
      await bucket.delete(row.object_key)
      const completed = await db.batch([
        db.prepare("DELETE FROM blob_objects WHERE object_key=? AND state='retired' AND lease_token=?").bind(row.object_key, token),
        db.prepare(
          `DELETE FROM blob_billing WHERE sha256=?
           AND NOT EXISTS(SELECT 1 FROM blobs WHERE sha256=?)
           AND NOT EXISTS(SELECT 1 FROM blob_objects WHERE sha256=? AND was_published=1)`,
        ).bind(row.sha256, row.sha256, row.sha256),
      ])
      summary.objects_gc += completed[0].meta.changes ?? 0
    } catch {
      summary.gc_failed++
      const delay = Math.min(3600, 30 * 2 ** Math.min(row.attempts, 7))
      await db.prepare(
        "UPDATE blob_objects SET next_attempt_at=?,lease_until=0,lease_token=NULL WHERE object_key=? AND lease_token=?",
      ).bind(now + delay, row.object_key, token).run()
    }
  }
  return summary
}
