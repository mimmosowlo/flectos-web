// La money-path: dato lo stato della riga + l'importo ricevuto, cosa scriviamo.
// Blocca le invarianti — underpaid/mismatch ignorati (idempotenza), attivazione
// da now, rinnovo che estende dalla scadenza o riparte da now. Funzione pura.
import { describe, it, expect } from 'vitest'
import { planEntitlementSettlement } from '../settle'
import { getTierDef } from '../services'
import type { EntitlementRow } from '../entitlement'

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
    payment_ref: null,
    reserved_until: NOW + 900,
    reminded_stage: null,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  }
}

describe('planEntitlementSettlement — scarti', () => {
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

describe('planEntitlementSettlement — attivazione', () => {
  it('pending pagato esatto -> activated, paid_until = now + durata', () => {
    const r = planEntitlementSettlement(row({}), DEF, TIER, 20000, HASH, NOW)
    expect(r.result).toBe('activated')
    expect(r.apply).toEqual({ tier: TIER, paid_until: NOW + YEAR, payment_ref: HASH })
  })
  it('overpayment accettato', () => {
    expect(planEntitlementSettlement(row({}), DEF, TIER, 22000, HASH, NOW).result).toBe('activated')
  })
})

describe('planEntitlementSettlement — rinnovo', () => {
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
