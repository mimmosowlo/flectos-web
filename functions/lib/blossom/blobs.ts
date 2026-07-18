// Accesso D1 alla tabella `blobs` (proprietà/quota) + risoluzione della quota
// Blossom di una pubkey. I byte stanno su R2; qui c'è solo l'accounting.
// Spec: design interno Fase 1 (Blossom server) §3, §5.

import {
  getEntitlement,
  evaluateEntitlement,
  grantFreeEntitlement,
} from '../pay/entitlement'
import { getTierDef, tierToPaidUntil } from '../pay/services'

export interface BlobRow {
  sha256: string
  pubkey_hex: string
  size: number
  type: string | null
  created_at: number
}

/** Byte totali posseduti da una pubkey (per il conteggio quota). */
export async function getBlobUsage(db: D1Database, pubkey: string): Promise<number> {
  const row = await db
    .prepare('SELECT COALESCE(SUM(size), 0) AS used FROM blobs WHERE pubkey_hex = ?')
    .bind(pubkey)
    .first<{ used: number }>()
  return row?.used ?? 0
}

/** La pubkey possiede già questo blob? (upload idempotente, niente doppio conteggio). */
export async function ownsBlob(db: D1Database, sha256: string, pubkey: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS x FROM blobs WHERE sha256 = ? AND pubkey_hex = ?')
    .bind(sha256, pubkey)
    .first<{ x: number }>()
  return row !== null
}

/** Registra la proprietà di un blob (idempotente: stesso owner+hash = no-op). */
export async function insertBlobOwnership(
  db: D1Database,
  args: { sha256: string; pubkey: string; size: number; type: string | null; now: number },
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO blobs (sha256, pubkey_hex, size, type, created_at) VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(sha256, pubkey_hex) DO NOTHING',
    )
    .bind(args.sha256, args.pubkey, args.size, args.type, args.now)
    .run()
}

/** Lista dei blob posseduti da una pubkey (BUD-02 /list). */
export async function listBlobs(db: D1Database, pubkey: string): Promise<BlobRow[]> {
  const res = await db
    .prepare('SELECT sha256, pubkey_hex, size, type, created_at FROM blobs WHERE pubkey_hex = ? ORDER BY created_at DESC')
    .bind(pubkey)
    .all<BlobRow>()
  return res.results ?? []
}

/** Rimuove la proprietà di un blob per una pubkey. Ritorna true se esisteva. */
export async function deleteBlobOwnership(db: D1Database, sha256: string, pubkey: string): Promise<boolean> {
  const res = await db
    .prepare('DELETE FROM blobs WHERE sha256 = ? AND pubkey_hex = ?')
    .bind(sha256, pubkey)
    .run()
  return (res.meta.changes ?? 0) > 0
}

/** Quanti owner restano per un blob (GC: 0 => l'oggetto R2 è orfano). */
export async function countOwners(db: D1Database, sha256: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM blobs WHERE sha256 = ?')
    .bind(sha256)
    .first<{ n: number }>()
  return row?.n ?? 0
}

/**
 * Quota Blossom (byte) valida ADESSO per la pubkey. Se ha un entitlement attivo
 * (pagante o free già creato) usa la sua quota. Altrimenti applica il FREE tier
 * come pavimento, creando lazy una riga free — ma NON sovrascrive un tier a
 * pagamento scaduto (preserva lo storico per il rinnovo).
 */
export async function resolveBlossomQuota(
  db: D1Database,
  pubkey: string,
  now: number,
): Promise<{ quotaBytes: number; tier: string }> {
  const row = await getEntitlement(db, pubkey, 'blossom')
  const check = evaluateEntitlement(row, 'blossom', now)
  if (check.active && check.quota?.bytes != null) {
    return { quotaBytes: check.quota.bytes, tier: check.tier ?? 'unknown' }
  }

  const freeBytes = getTierDef('blossom', 'free')?.quota?.bytes ?? 0
  // Lazy-free solo se non c'è riga o è già free (non tocca un pagante scaduto).
  if (!row || row.tier === 'free') {
    const paidUntil = tierToPaidUntil('blossom', 'free', now)
    if (paidUntil != null) {
      await grantFreeEntitlement(db, { pubkey, service: 'blossom', tier: 'free', paidUntil, now })
    }
  }
  return { quotaBytes: freeBytes, tier: 'free' }
}
