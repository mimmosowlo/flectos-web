// Il gating decide chi accede: questi test bloccano le invarianti critiche - 
// pending/expired non passano, il grace è time-based (indipendente dal cron) e
// rispetta graceSec=0, il lifetime resta attivo. Sulla funzione pura, no DB.
import { describe, it, expect } from 'vitest'
import { evaluateEntitlement, type EntitlementRow } from '../entitlement'
import { LIFETIME_SENTINEL } from '../services'

const NOW = 1_700_000_000
const DAY = 24 * 60 * 60

function row(over: Partial<EntitlementRow>): EntitlementRow {
  return {
    pubkey_hex: 'a'.repeat(64),
    service: 'blossom',
    tier: '2gb_1y',
    status: 'active',
    paid_until: NOW + 30 * DAY,
    grace_until: null,
    invoice_id: null,
    bolt11: null,
    payment_ref: 'ref',
    reserved_until: null,
    reminded_stage: null,
    created_at: NOW - DAY,
    updated_at: NOW - DAY,
    ...over,
  }
}

describe('evaluateEntitlement, accesso negato', () => {
  it('riga assente', () => {
    expect(evaluateEntitlement(null, 'blossom', NOW).active).toBe(false)
  })
  it('pending (invoice non saldata)', () => {
    expect(evaluateEntitlement(row({ status: 'pending', paid_until: null }), 'blossom', NOW).active).toBe(false)
  })
  it('expired', () => {
    expect(evaluateEntitlement(row({ status: 'expired' }), 'blossom', NOW).active).toBe(false)
  })
  it('paid_until nullo su riga non-pending', () => {
    expect(evaluateEntitlement(row({ paid_until: null }), 'blossom', NOW).active).toBe(false)
  })
})

describe('evaluateEntitlement, attivo', () => {
  it('paid_until futuro: attivo, non in grace, quota parametrica dai GB', () => {
    const r = evaluateEntitlement(row({ tier: '2gb_1y' }), 'blossom', NOW)
    expect(r.active).toBe(true)
    expect(r.inGrace).toBe(false)
    expect(r.tier).toBe('2gb_1y')
    expect(r.paid_until).toBe(NOW + 30 * DAY)
    expect(r.quota?.bytes).toBe(2 * 1024 * 1024 * 1024)
  })
  it('paid_until = sentinel resta attivo lontano nel tempo', () => {
    const r = evaluateEntitlement(row({ tier: '10gb_1y', paid_until: LIFETIME_SENTINEL }), 'blossom', NOW + 50 * 365 * DAY)
    expect(r.active).toBe(true)
  })
})

describe('evaluateEntitlement, grace (time-based, indipendente dal cron)', () => {
  it('blossom: appena oltre paid_until ma entro 7gg -> attivo + inGrace', () => {
    // status ancora 'active' (cron non ha girato): il grace si calcola comunque.
    const r = evaluateEntitlement(row({ paid_until: NOW - DAY }), 'blossom', NOW)
    expect(r.active).toBe(true)
    expect(r.inGrace).toBe(true)
  })
  it('blossom: oltre paid_until + 7gg -> negato (riporta tier/paid_until)', () => {
    const r = evaluateEntitlement(row({ paid_until: NOW - 8 * DAY }), 'blossom', NOW)
    expect(r.active).toBe(false)
    expect(r.tier).toBe('2gb_1y')
    expect(r.paid_until).toBe(NOW - 8 * DAY)
  })
  it('inbox (graceSec=0): 1s oltre paid_until -> subito negato, nessun grace', () => {
    const r = evaluateEntitlement(row({ service: 'inbox', tier: 'base_1y', paid_until: NOW - 1 }), 'inbox', NOW)
    expect(r.active).toBe(false)
  })
  it('inbox esattamente a paid_until -> ancora attivo (confine incluso)', () => {
    const r = evaluateEntitlement(row({ service: 'inbox', tier: 'base_1y', paid_until: NOW }), 'inbox', NOW)
    expect(r.active).toBe(true)
    expect(r.inGrace).toBe(false)
  })
})
