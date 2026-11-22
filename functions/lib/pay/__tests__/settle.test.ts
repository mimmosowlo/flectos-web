// La money-path: dato lo stato della riga + l'importo ricevuto, cosa scriviamo.
// Blocca le invarianti, underpaid/mismatch ignorati (idempotenza), attivazione
// da now, rinnovo che estende dalla scadenza o riparte da now. Funzione pura.
//
// In coda: la RETE DEGLI ORFANI (FL-02). Un pagamento reale che il settle scarta
// deve lasciare una riga in `orphan_payments`; una ripetizione idempotente no.
// Lì serve un fake di D1 e un provider finto: sono i due confini che non si
// possono traversare in un test puro.
import { describe, it, expect } from 'vitest'
import { planEntitlementSettlement, settleGenericOutcome } from '../settle'
import { getTierDef } from '../services'
import type { EntitlementRow } from '../entitlement'
import type { IncomingPayment, LightningProvider } from '../../lightning'

const NOW = 1_700_000_000
const YEAR = 365 * 24 * 60 * 60
const HASH = 'b'.repeat(64)
const TIER = '2gb_1y'
const DEF = getTierDef('blossom', TIER)! // 10000 sats, 1 anno

function row(over: Partial<EntitlementRow>): EntitlementRow {
  return {
    pubkey_hex: 'a'.repeat(64),
    service: 'blossom',
    tier: TIER,
    status: 'pending',
    paid_until: null,
    grace_until: null,
    invoice_id: HASH,
    bolt11: 'lnbc1stub',
    payment_ref: null,
    reserved_until: NOW + 900,
    reminded_stage: null,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  }
}

describe('planEntitlementSettlement, scarti', () => {
  it('tier fuori registry -> unknown', () => {
    expect(planEntitlementSettlement(row({}), null, TIER, 20000, HASH, NOW).result).toBe('unknown')
  })
  it('riga assente -> unknown', () => {
    expect(planEntitlementSettlement(null, DEF, TIER, 20000, HASH, NOW).result).toBe('unknown')
  })
  it('invoice diversa da quella attesa -> ignored (idempotenza)', () => {
    const r = planEntitlementSettlement(row({ invoice_id: 'c'.repeat(64) }), DEF, TIER, 20000, HASH, NOW)
    expect(r.result).toBe('ignored')
    expect(r.apply).toBeUndefined()
  })
  it('pagamento insufficiente -> ignored', () => {
    expect(planEntitlementSettlement(row({}), DEF, TIER, 19999, HASH, NOW).result).toBe('ignored')
  })
  it('riga expired con invoice residua -> ignored', () => {
    expect(planEntitlementSettlement(row({ status: 'expired' }), DEF, TIER, 20000, HASH, NOW).result).toBe('ignored')
  })
})

describe('planEntitlementSettlement, attivazione', () => {
  it('pending pagato esatto -> activated, paid_until = now + durata', () => {
    const r = planEntitlementSettlement(row({}), DEF, TIER, 20000, HASH, NOW)
    expect(r.result).toBe('activated')
    expect(r.apply).toEqual({ tier: TIER, paid_until: NOW + YEAR, payment_ref: HASH })
  })
  it('overpayment accettato', () => {
    expect(planEntitlementSettlement(row({}), DEF, TIER, 22000, HASH, NOW).result).toBe('activated')
  })
})

describe('planEntitlementSettlement, rinnovo', () => {
  it('active non scaduto: estende DALLA scadenza attuale (no tempo perso)', () => {
    const future = NOW + 100 * 24 * 60 * 60
    const r = planEntitlementSettlement(row({ status: 'active', paid_until: future }), DEF, TIER, 20000, HASH, NOW)
    expect(r.result).toBe('renewed')
    expect(r.apply?.paid_until).toBe(future + YEAR)
  })
  it('grace / scaduto: riparte da now', () => {
    const r = planEntitlementSettlement(row({ status: 'grace', paid_until: NOW - 1000 }), DEF, TIER, 20000, HASH, NOW)
    expect(r.result).toBe('renewed')
    expect(r.apply?.paid_until).toBe(NOW + YEAR)
  })
})

// ── Rete degli orfani (FL-02) ────────────────────────────────────────────────
// Il fake di D1 riconosce le poche query del settle: SELECT della riga, UPDATE
// con guardia, INSERT dell'orfano. `updateChanges` simula la CAS persa (0 righe
// toccate) senza dover orchestrare due richieste concorrenti.

const EXT = `flectos:blossom:${'a'.repeat(64)}:${TIER}`

function fakeDb(riga: EntitlementRow | null) {
  const orphans: unknown[][] = []
  let updateChanges = 1
  const updates: string[] = []

  const db = {
    prepare(sql: string) {
      const n = sql.replace(/\s+/g, ' ').trim()
      return {
        bind(...args: unknown[]) {
          return {
            first: async () => n.startsWith('SELECT * FROM payment_reconciliation') ? { payment_hash: HASH, service: 'blossom', pubkey_hex: 'a'.repeat(64), name: null, tier: TIER, amount_sat: 20000, duration_sec: YEAR, terms_source: 'created', account_deleted: 0 } : (n.startsWith('SELECT * FROM entitlements') ? riga : null),
            run: async () => {
              if (n.startsWith('UPDATE entitlements')) {
                updates.push(n)
                return { success: true, meta: { changes: updateChanges } }
              }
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

  return { db, orphans, updates, setUpdateChanges: (n: number) => { updateChanges = n } }
}

function provider(over: Partial<IncomingPayment>): LightningProvider {
  return {
    createInvoice: async () => { throw new Error('createInvoice non atteso qui') },
    getIncomingPayment: async () => ({
      isPaid: true,
      receivedSat: 20000,
      externalId: EXT,
      ...over,
    }),
  }
}

describe('settleGenericOutcome, orfani', () => {
  it('invoice_id non corrispondente -> ignored, nessuna attivazione, orfano registrato', async () => {
    const { db, orphans, updates } = fakeDb(row({ invoice_id: 'c'.repeat(64) }))
    const out = await settleGenericOutcome(db, provider({}), HASH, NOW)
    expect(out.result).toBe('ignored')
    expect(out.paid).toBe(true)
    expect(updates).toEqual([])
    expect(orphans).toHaveLength(1)
    // L'orfano porta le coordinate per chi lo chiuderà a mano.
    expect(orphans[0][0]).toBe(HASH)
    expect(orphans[0][1]).toBe(20000)
    expect(orphans[0][2]).toBe(EXT)
    expect(orphans[0][7]).toBe('ignored')
  })

  it('externalId non interpretabile -> unknown e orfano (il denaro è entrato)', async () => {
    const { db, orphans } = fakeDb(row({}))
    const out = await settleGenericOutcome(db, provider({ externalId: 'non-flectos' }), HASH, NOW)
    expect(out).toEqual({ result: 'unknown', paid: true })
    expect(orphans).toHaveLength(1)
  })

  it('CAS a 0 righe (la riga è cambiata sotto) -> ignored e orfano, non un falso renewed', async () => {
    const f = fakeDb(row({ status: 'active', paid_until: NOW + YEAR, payment_ref: null }))
    f.setUpdateChanges(0)
    const out = await settleGenericOutcome(f.db, provider({}), HASH, NOW)
    expect(out.result).toBe('ignored')
    expect(f.orphans).toHaveLength(1)
  })

  it('webhook ritentato dopo un settle riuscito -> ignored ma NESSUN orfano', async () => {
    // Riga già saldata: invoice_id NULL, payment_ref = hash.
    const { db, orphans } = fakeDb(row({ invoice_id: null, payment_ref: HASH }))
    const out = await settleGenericOutcome(db, provider({}), HASH, NOW)
    expect(out.result).toBe('ignored')
    expect(orphans).toEqual([])
  })

  it('non pagato -> not_paid, nessun orfano e nessun accesso alla riga', async () => {
    const { db, orphans } = fakeDb(null)
    const out = await settleGenericOutcome(db, provider({ isPaid: false }), HASH, NOW)
    expect(out).toEqual({ result: 'not_paid', paid: false })
    expect(orphans).toEqual([])
  })
})
