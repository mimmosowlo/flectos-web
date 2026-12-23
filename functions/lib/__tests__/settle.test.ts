// Settle NIP-05: la guardia CAS (FL-02) e la rete degli orfani.
//
// The credit ledger distinguishes repeated webhooks from genuine uncredited
// payments, including while the name is already active.
import { describe, it, expect } from 'vitest'
import { settleByPaymentHash } from '../settle'
import type { NameRow, Tier } from '../db'
import type { IncomingPayment, LightningProvider } from '../lightning'

const NOW = 1_700_000_000
const HASH = 'b'.repeat(64)
const ALTRO_HASH = 'c'.repeat(64)
const NAME = 'alice'
const EXT = `flectos:nip05:${NAME}:1y`

function riga(over: Partial<NameRow> = {}): NameRow {
  return {
    name: NAME,
    pubkey_hex: 'a'.repeat(64),
    status: 'pending',
    tier: '1y' as Tier,
    created_at: NOW - 60,
    updated_at: NOW - 60,
    reserved_until: NOW + 600,
    expires_at: null,
    grace_until: null,
    invoice_id: HASH,
    relays_json: null,
    revoked_reason: null,
    reminded_stage: null,
    ...over,
  }
}

function fakeDb(row: NameRow | null, credited = new Set<string>()) {
  const orphans: unknown[][] = []
  let updateChanges = 1

  const db = {
    prepare(sql: string) {
      const n = sql.replace(/\s+/g, ' ').trim()
      return {
        bind(...args: unknown[]) {
          return {
            first: async () => n.startsWith('SELECT * FROM payment_reconciliation') ? { payment_hash: HASH, service: 'nip05', pubkey_hex: 'a'.repeat(64), name: NAME, tier: '1y', amount_sat: 2500, duration_sec: 365*86400, terms_source: 'created', account_deleted: 0 } : n.startsWith('SELECT * FROM names') ? row :
              n.startsWith('SELECT payment_hash FROM nip05_settled_payments') && credited.has(args[0] as string) ? { payment_hash: args[0] } : null,
            run: async () => {
              if (n.startsWith('UPDATE names')) return { success: true, meta: { changes: updateChanges } }
              if (n.startsWith('INSERT OR IGNORE INTO orphan_payments')) {
                orphans.push(args)
                return { success: true, meta: { changes: 1 } }
              }
              return { success: true, meta: { changes: 0 } }
            },
          }
        },
      }
    },
  } as unknown as D1Database

  return { db, orphans, setUpdateChanges: (n: number) => { updateChanges = n } }
}

function provider(over: Partial<IncomingPayment> = {}): LightningProvider {
  return {
    createInvoice: async () => { throw new Error('createInvoice non atteso qui') },
    getIncomingPayment: async () => ({
      isPaid: true,
      receivedSat: 2500, // prezzo del tier 1y
      externalId: EXT,
      ...over,
    }),
  }
}

describe('settleByPaymentHash, guardie FL-02', () => {
  it('pending con invoice corrispondente -> activated', async () => {
    const { db, orphans } = fakeDb(riga())
    expect(await settleByPaymentHash(db, provider(), HASH, NOW)).toBe('activated')
    expect(orphans).toEqual([])
  })

  it('invoice_id sovrascritto da una reserve -> ignored e orfano registrato', async () => {
    const { db, orphans } = fakeDb(riga({ invoice_id: ALTRO_HASH }))
    expect(await settleByPaymentHash(db, provider(), HASH, NOW)).toBe('ignored')
    expect(orphans).toHaveLength(1)
    expect(orphans[0][0]).toBe(HASH)
    expect(orphans[0][3]).toBe('nip05')
    expect(orphans[0][5]).toBe(NAME)
  })

  it('UPDATE a 0 righe (CAS persa) -> ignored e orfano, non un falso activated', async () => {
    const f = fakeDb(riga())
    f.setUpdateChanges(0)
    expect(await settleByPaymentHash(f.db, provider(), HASH, NOW)).toBe('ignored')
    expect(f.orphans).toHaveLength(1)
  })

  it('webhook ritentato su un nome gia` attivo -> ignored senza orfano', async () => {
    const { db, orphans } = fakeDb(riga({ status: 'active', invoice_id: null, expires_at: NOW + 1000 }), new Set([HASH]))
    expect(await settleByPaymentHash(db, provider(), HASH, NOW)).toBe('ignored')
    expect(orphans).toEqual([])
  })

  it('row assente -> unknown e orfano (il denaro e` entrato)', async () => {
    const { db, orphans } = fakeDb(null)
    expect(await settleByPaymentHash(db, provider(), HASH, NOW)).toBe('unknown')
    expect(orphans).toHaveLength(1)
  })

  it('non pagato -> not_paid, nessun orfano', async () => {
    const { db, orphans } = fakeDb(riga())
    expect(await settleByPaymentHash(db, provider({ isPaid: false }), HASH, NOW)).toBe('not_paid')
    expect(orphans).toEqual([])
  })
})
