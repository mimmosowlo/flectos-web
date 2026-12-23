// W-SEC-8 (audit 2026-12-05): controllo atomico di quota per-utente, cap globale
// free e rate-limit upload su SQLite reale con tutte le migrazioni e i trigger.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import { beginBlobUpload, publishBlobUpload } from '../lib/blossom/objects'
import { checkAndRecordUploadRate, getFreeBytesTotal } from '../lib/blossom/limits'

const NOW = 1_700_000_000
const PK_A = 'a'.repeat(64)
const PK_B = 'b'.repeat(64)
const H1 = '1'.repeat(64)
const H2 = '2'.repeat(64)

function setup() {
  const h = sqliteD1()
  const dir = new URL('../../migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    h.sqlite.exec(readFileSync(new URL(f, dir), 'utf8'))
  }
  return h
}

describe('W-SEC-8: atomicity su quota Blossom, cap free e rate-limit upload', () => {
  it('due upload concorrenti oltre quotaBytes: il secondo è rifiutato senza orfani e viene ritirato per GC', async () => {
    const h = setup()
    try {
      const u1 = await beginBlobUpload(h.db, H1, PK_A, NOW)
      const u2 = await beginBlobUpload(h.db, H2, PK_A, NOW)

      expect(await publishBlobUpload(h.db, u1, { size: 60, type: null, now: NOW, isFree: true, quotaBytes: 100 })).toBe(true)
      expect(await publishBlobUpload(h.db, u2, { size: 60, type: null, now: NOW, isFree: true, quotaBytes: 100 })).toBe(false)

      const owned = h.sqlite.prepare('SELECT sha256, size FROM blobs WHERE pubkey_hex = ?').all(PK_A)
      expect(owned).toEqual([{ sha256: H1, size: 60 }])
      // Nessuna blob_heads orfana per H2; il suo oggetto staging è retired per GC.
      expect(h.sqlite.prepare('SELECT * FROM blob_heads WHERE sha256 = ?').get(H2)).toBeUndefined()
      expect(h.sqlite.prepare('SELECT state FROM blob_objects WHERE object_key = ?').get(u2.key)).toEqual({ state: 'retired' })
    } finally {
      h.sqlite.close()
    }
  })

  it('il re-upload / repair di un blob già posseduto riesce anche al 100% della quota', async () => {
    const h = setup()
    try {
      const u1 = await beginBlobUpload(h.db, H1, PK_A, NOW)
      expect(await publishBlobUpload(h.db, u1, { size: 100, type: null, now: NOW, isFree: true, quotaBytes: 100 })).toBe(true)

      const uRepair = await beginBlobUpload(h.db, H1, PK_A, NOW + 1)
      expect(
        await publishBlobUpload(h.db, uRepair, { size: 100, type: null, now: NOW + 1, isFree: true, quotaBytes: 100, repairKey: u1.key }),
      ).toBe(true)
      expect(h.sqlite.prepare('SELECT object_key FROM blob_heads WHERE sha256 = ?').get(H1)).toEqual({ object_key: uRepair.key })
    } finally {
      h.sqlite.close()
    }
  })

  it('cap globale free (freeCapBytes) applicato atomicamente senza sforare blossom_meta.free_bytes', async () => {
    const h = setup()
    try {
      const u1 = await beginBlobUpload(h.db, H1, PK_A, NOW)
      const u2 = await beginBlobUpload(h.db, H2, PK_B, NOW)

      expect(await publishBlobUpload(h.db, u1, { size: 70, type: null, now: NOW, isFree: true, quotaBytes: 1000, freeCapBytes: 100 })).toBe(true)
      expect(await publishBlobUpload(h.db, u2, { size: 50, type: null, now: NOW, isFree: true, quotaBytes: 1000, freeCapBytes: 100 })).toBe(false)

      expect(await getFreeBytesTotal(h.db)).toBe(70)
      expect(h.sqlite.prepare('SELECT * FROM blob_heads WHERE sha256 = ?').get(H2)).toBeUndefined()
      expect(h.sqlite.prepare('SELECT state FROM blob_objects WHERE object_key = ?').get(u2.key)).toEqual({ state: 'retired' })
    } finally {
      h.sqlite.close()
    }
  })

  it('checkAndRecordUploadRate su SQLite reale applica max atomicamente e calcola retryAfterSec', async () => {
    const h = setup()
    try {
      expect(await checkAndRecordUploadRate(h.db, PK_A, NOW, 2, 600)).toEqual({ ok: true })
      expect(await checkAndRecordUploadRate(h.db, PK_A, NOW + 10, 2, 600)).toEqual({ ok: true })
      expect(await checkAndRecordUploadRate(h.db, PK_A, NOW + 20, 2, 600)).toEqual({ ok: false, retryAfterSec: 580 })
      const count = (h.sqlite.prepare('SELECT COUNT(*) AS n FROM blossom_upload_log WHERE pubkey_hex = ?').get(PK_A) as { n: number }).n
      expect(count).toBe(2)
    } finally {
      h.sqlite.close()
    }
  })
})
