// La decisione PURA di reserve (FL-02). Nessun DB, nessuna rete: dato lo stato
// della riga e l'esito della verifica sull'invoice pendente, cosa si fa.
//
// Le invarianti che questi test bloccano sono tre, e sono tutte di denaro o di
// usabilità:
//  - pending con invoice viva e non pagata -> STESSA invoice (idempotenza);
//  - pending con invoice pagata -> mai sovrascritta (i sats sono incassati);
//  - il conio avviene solo quando la verifica ha detto che la vecchia invoice
//    non è pagata.
import { describe, it, expect } from 'vitest'
import { planEntitlementReserve } from '../entitlement'
import type { EntitlementRow } from '../entitlement'

const NOW = 1_700_000_000
const HASH = 'b'.repeat(64)
const BOLT11 = 'lnbc1vecchia'

function row(over: Partial<EntitlementRow>): EntitlementRow {
  return {
    pubkey_hex: 'a'.repeat(64),
    service: 'blossom',
    tier: '2gb_1y',
    status: 'pending',
    paid_until: null,
    grace_until: null,
    invoice_id: HASH,
    bolt11: BOLT11,
    payment_ref: null,
    reserved_until: NOW + 600,
    reminded_stage: null,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  }
}

const NON_PAGATA = { settled: false, paid: false }

describe('planEntitlementReserve, riuso (idempotenza)', () => {
  it('pending con invoice viva e non pagata -> riusa la STESSA invoice', () => {
    const r = planEntitlementReserve(row({}), NOW, NON_PAGATA)
    expect(r).toEqual({ kind: 'reuse', invoiceId: HASH, bolt11: BOLT11, reservedUntil: NOW + 600 })
  })

  it('riuso anche a un secondo dalla scadenza (basta che sia nel futuro)', () => {
    const r = planEntitlementReserve(row({ reserved_until: NOW + 1 }), NOW, NON_PAGATA)
    expect(r.kind).toBe('reuse')
  })

  it('senza bolt11 da ri-mostrare non si riusa: il client non avrebbe il QR', () => {
    expect(planEntitlementReserve(row({ bolt11: null }), NOW, NON_PAGATA).kind).toBe('mint')
  })
})

describe('planEntitlementReserve, invoice pagata', () => {
  it('pending pagata ma non accreditata -> paid_uncredited, nessun conio', () => {
    const r = planEntitlementReserve(row({}), NOW, { settled: false, paid: true })
    expect(r).toEqual({ kind: 'paid_uncredited', invoiceId: HASH })
  })

  it('pending appena attivata dal settle -> already_active', () => {
    expect(planEntitlementReserve(row({}), NOW, { settled: true, paid: true }).kind).toBe('already_active')
  })

  it('ancora pagata_uncredited anche con TTL scaduto: non si sovrascrive mai', () => {
    const r = planEntitlementReserve(row({ reserved_until: NOW - 1 }), NOW, { settled: false, paid: true })
    expect(r.kind).toBe('paid_uncredited')
  })
})

describe('planEntitlementReserve, conio', () => {
  it('nessuna riga -> mint', () => {
    expect(planEntitlementReserve(null, NOW, NON_PAGATA).kind).toBe('mint')
  })

  it('pending con TTL scaduto e non pagata -> mint (la vecchia invoice è scaduta)', () => {
    expect(planEntitlementReserve(row({ reserved_until: NOW - 1 }), NOW, NON_PAGATA).kind).toBe('mint')
  })

  it('pending senza invoice_id -> mint', () => {
    expect(planEntitlementReserve(row({ invoice_id: null }), NOW, NON_PAGATA).kind).toBe('mint')
  })

  it('expired -> mint', () => {
    expect(planEntitlementReserve(row({ status: 'expired', invoice_id: null }), NOW, NON_PAGATA).kind).toBe('mint')
  })

  it('active/grace -> already_active (difensivo, l\'endpoint risponde 409 prima)', () => {
    expect(planEntitlementReserve(row({ status: 'active' }), NOW, NON_PAGATA).kind).toBe('already_active')
    expect(planEntitlementReserve(row({ status: 'grace' }), NOW, NON_PAGATA).kind).toBe('already_active')
  })
})
