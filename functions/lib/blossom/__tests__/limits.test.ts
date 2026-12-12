// #21: parsing delle soglie anti-abuso Blossom da env (con default) e meccanica
// del freno anti-churn. La soglia per dimensione è la correzione del 429 sui file
// grandi: il Drive carica in chunk da 32 MiB, quindi contarli tutti faceva
// fallire a metà un file da 1,55 GB (≈50 richieste contro un tetto di 30).
import { describe, it, expect } from 'vitest'
import {
  globalFreeCapBytes, uploadRateMax, uploadRateWindowSec, largeUploadRateMax,
  checkAndRecordUploadRate, LARGE_BLOB_MIN_BYTES,
} from '../limits'

const GB = 1024 * 1024 * 1024
const MB = 1024 * 1024

interface Riga { pubkey_hex: string; ts: number }

/**
 * Fake di D1 per le sole query di `checkAndRecordUploadRate`. Non è un motore
 * SQL: riconosce le tre query emesse e tiene la tabella in memoria. Basta a
 * verificare le invarianti che contano — potatura, conteggio, `retryAfterSec`.
 */
function fakeDb(righe: Riga[] = []) {
  const log = [...righe]

  function esegui(sql: string, args: unknown[]) {
    const norm = sql.replace(/\s+/g, ' ').trim()
    if (norm.startsWith('DELETE FROM blossom_upload_log')) {
      const [pubkey, since] = args as [string, number]
      for (let i = log.length - 1; i >= 0; i--) {
        if (log[i].pubkey_hex === pubkey && log[i].ts < since) log.splice(i, 1)
      }
      return { changes: 1 }
    }
    if (norm.startsWith('SELECT MIN(ts) AS oldest')) {
      const [pubkey, since] = args as [string, number]
      const dentro = log.filter((r) => r.pubkey_hex === pubkey && r.ts >= since)
      return { oldest: dentro.length ? Math.min(...dentro.map((r) => r.ts)) : null }
    }
    if (norm.startsWith('INSERT INTO blossom_upload_log')) {
      const [pubkey, ts, checkPubkey, since, max] = args as [string, number, string, number, number]
      const count = log.filter((r) => r.pubkey_hex === checkPubkey && r.ts >= since).length
      if (count >= max) return { changes: 0 }
      log.push({ pubkey_hex: pubkey, ts })
      return { changes: 1 }
    }
    throw new Error(`query non prevista dal fake: ${norm}`)
  }

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const r = esegui(sql, args)
          return {
            first: async () => ('oldest' in r ? r : null),
            run: async () => ({ meta: { changes: (r as { changes?: number }).changes ?? 0 } }),
          }
        },
      }
    },
  } as unknown as D1Database

  return { db, log }
}

const PUBKEY = 'a'.repeat(64)
const ALTRA = 'b'.repeat(64)

describe('soglie limits da env (#21)', () => {
  it('default sensati quando le env sono assenti', () => {
    expect(globalFreeCapBytes({})).toBe(50 * GB)
    // 300, non 30: il tetto ora copre solo i blob PICCOLI (vedi la soglia sotto).
    expect(uploadRateMax({})).toBe(300)
    expect(uploadRateWindowSec({})).toBe(3600)
  })

  it('valori validi da env sovrascrivono i default', () => {
    expect(globalFreeCapBytes({ BLOSSOM_FREE_CAP_BYTES: String(10 * GB) })).toBe(10 * GB)
    expect(uploadRateMax({ BLOSSOM_RATE_MAX: '12' })).toBe(12)
    expect(uploadRateWindowSec({ BLOSSOM_RATE_WINDOW_SEC: '600' })).toBe(600)
  })

  it('valori non validi (0, negativi, NaN) ricadono sul default', () => {
    expect(globalFreeCapBytes({ BLOSSOM_FREE_CAP_BYTES: '0' })).toBe(50 * GB)
    expect(uploadRateMax({ BLOSSOM_RATE_MAX: '-5' })).toBe(300)
    expect(uploadRateWindowSec({ BLOSSOM_RATE_WINDOW_SEC: 'abc' })).toBe(3600)
  })
})

describe('soglia blob grande: i chunk del Drive non sono churn', () => {
  it('la soglia sta sotto il chunk del Drive (32 MiB) e sopra i media da chat', () => {
    // Un chunk del Drive (32 MiB) deve stare SOPRA: se la soglia lo superasse,
    // il 429 tornerebbe sui file grandi.
    expect(LARGE_BLOB_MIN_BYTES).toBeLessThan(32 * MB)
    // Una foto o un allegato da chat deve stare SOTTO: è lì che il churn si fa.
    expect(LARGE_BLOB_MIN_BYTES).toBeGreaterThan(1 * MB)
  })
})

/**
 * I blob grandi non passano dal freno anti-churn, ma un tetto ce l'hanno.
 *
 * «Non contarli come churn» e «non avere alcun tetto» non sono la stessa cosa,
 * e la prima versione faceva la seconda: dopo l'esenzione, un ciclo
 * upload/delete di blob da 4 MiB non incontrava piu' nulla, e le chiavi sono
 * gratis. Il costo per chi abusa restava solo la sua banda, mentre PRIMA
 * qualunque chiave era ferma a 30 upload/ora.
 */
describe('tetto dei blob grandi', () => {
  it('il default non lo tocca nessun uso reale', () => {
    // Il piano piu' grande (100 GB) fa ~3200 chunk da 32 MiB in TUTTO, non
    // all'ora; un file da 1,55 GB ne fa 50. Il tetto deve stare comodamente
    // sopra il secondo e non essere un ostacolo per il primo.
    const max = largeUploadRateMax({})
    expect(max).toBeGreaterThan(50 * 10)
    expect(max).toBe(2000)
  })

  it('e’ comunque FINITO: e’ il punto di averlo', () => {
    expect(Number.isFinite(largeUploadRateMax({}))).toBe(true)
  })

  it('si puo’ tarare da env senza redeploy, come gli altri', () => {
    expect(largeUploadRateMax({ BLOSSOM_LARGE_RATE_MAX: '500' })).toBe(500)
    // Un valore assurdo non deve spegnere il tetto: ricade sul default.
    expect(largeUploadRateMax({ BLOSSOM_LARGE_RATE_MAX: '0' })).toBe(2000)
    expect(largeUploadRateMax({ BLOSSOM_LARGE_RATE_MAX: '-1' })).toBe(2000)
    expect(largeUploadRateMax({ BLOSSOM_LARGE_RATE_MAX: 'molti' })).toBe(2000)
  })
})

describe('checkAndRecordUploadRate', () => {
  const NOW = 1_000_000

  it('consente finché è sotto il tetto', async () => {
    const { db, log } = fakeDb()
    const v = await checkAndRecordUploadRate(db, PUBKEY, NOW, 3, 3600)
    expect(v).toEqual({ ok: true })
    expect(log).toHaveLength(1)
  })

  it('al tetto nega e dice fra quanto si libera uno slot', async () => {
    // Tre righe: la più vecchia ha 600s, quindi esce dalla finestra fra 3000s.
    const { db } = fakeDb([
      { pubkey_hex: PUBKEY, ts: NOW - 600 },
      { pubkey_hex: PUBKEY, ts: NOW - 300 },
      { pubkey_hex: PUBKEY, ts: NOW - 100 },
    ])
    const v = await checkAndRecordUploadRate(db, PUBKEY, NOW, 3, 3600)
    expect(v).toEqual({ ok: false, retryAfterSec: 3000 })
  })

  it('non conta gli upload di un\'altra pubkey', async () => {
    const { db } = fakeDb([
      { pubkey_hex: ALTRA, ts: NOW - 10 },
      { pubkey_hex: ALTRA, ts: NOW - 20 },
      { pubkey_hex: ALTRA, ts: NOW - 30 },
    ])
    expect(await checkAndRecordUploadRate(db, PUBKEY, NOW, 3, 3600)).toEqual({ ok: true })
  })

  it('pota le righe fuori finestra prima di contare', async () => {
    const { db, log } = fakeDb([
      { pubkey_hex: PUBKEY, ts: NOW - 4000 },
      { pubkey_hex: PUBKEY, ts: NOW - 3900 },
      { pubkey_hex: PUBKEY, ts: NOW - 3800 },
    ])
    expect(await checkAndRecordUploadRate(db, PUBKEY, NOW, 3, 3600)).toEqual({ ok: true })
    expect(log.every((r) => r.ts >= NOW - 3600)).toBe(true)
  })

  it('retryAfterSec non è mai 0: aspettare zero significa riprovare subito', async () => {
    const { db } = fakeDb([{ pubkey_hex: PUBKEY, ts: NOW - 3599 }])
    const v = await checkAndRecordUploadRate(db, PUBKEY, NOW, 1, 3600)
    expect(v).toEqual({ ok: false, retryAfterSec: 1 })
  })
})
