// Retention/GC dei blob Blossom, eseguita dal cron. È l'UNICO punto che cancella
// dati utente in automatico: lo fa solo quando l'entitlement blossom dell'owner è
// passato a `expired` (per blossom = 7gg oltre paid_until, quindi il free tier ha
// 30+7gg). I blob restano finché l'entitlement è active o in grace.
// GC dell'oggetto R2 solo quando sparisce l'ultimo owner (blob condivisi salvi).
// Spec: design interno Fase 1 (Blossom server) §7, §9 (commit 7).

import { countOwners } from './blobs'

export interface BlobRetentionSummary {
  blobs_deleted: number
  objects_gc: number
}

export async function runBlobRetention(
  db: D1Database,
  bucket: R2Bucket,
  limit = 100,
): Promise<BlobRetentionSummary> {
  // Owner con entitlement blossom `expired` che possiedono ANCORA blob (join):
  // una volta ripuliti escono dalla query, quindi niente riprocessing infinito.
  const owners = await db
    .prepare(
      "SELECT DISTINCT b.pubkey_hex AS pk FROM blobs b " +
        "JOIN entitlements e ON e.pubkey_hex = b.pubkey_hex AND e.service = 'blossom' " +
        "WHERE e.status = 'expired' LIMIT ?",
    )
    .bind(limit)
    .all<{ pk: string }>()

  let blobsDeleted = 0
  let objectsGc = 0

  for (const { pk } of owners.results ?? []) {
    const rows = await db.prepare('SELECT sha256 FROM blobs WHERE pubkey_hex = ?').bind(pk).all<{ sha256: string }>()
    const hashes = (rows.results ?? []).map((r) => r.sha256)
    if (hashes.length === 0) continue

    // Rimuove tutta la proprietà di questa pubkey in un colpo.
    await db.prepare('DELETE FROM blobs WHERE pubkey_hex = ?').bind(pk).run()
    blobsDeleted += hashes.length

    // GC R2: cancella l'oggetto solo se non resta nessun altro owner.
    for (const sha256 of hashes) {
      if ((await countOwners(db, sha256)) === 0) {
        await bucket.delete(sha256)
        objectsGc++
      }
    }
  }

  return { blobs_deleted: blobsDeleted, objects_gc: objectsGc }
}
