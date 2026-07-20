// Il registry è la fonte di verità di prezzi/durate: questi test bloccano le
// invarianti (lifetime -> sentinel, durata coerente, tier sconosciuto -> null)
// così una modifica ai numeri non rompe silenziosamente il calcolo di paid_until.
import { describe, it, expect } from 'vitest'
import {
  LIFETIME_SENTINEL, isService, getTierDef, priceForTier, tierToPaidUntil, listTiers,
} from '../services'

describe('isService', () => {
  it('riconosce solo i service pubkey-scoped', () => {
    expect(isService('blossom')).toBe(true)
    expect(isService('inbox')).toBe(true)
    expect(isService('push')).toBe(true)
    expect(isService('nip05')).toBe(false) // NIP-05 vive sulla sua tabella
    expect(isService('backup')).toBe(false) // dentro blossom
    expect(isService(42)).toBe(false)
  })
})

describe('priceForTier', () => {
  it('ritorna il prezzo dei tier noti', () => {
    expect(priceForTier('blossom', 'base')).toBe(5000)
    expect(priceForTier('inbox', 'base_1m')).toBe(1500)
    expect(priceForTier('push', 'standalone')).toBe(3000)
  })
  it('free = 0', () => {
    expect(priceForTier('blossom', 'free')).toBe(0)
  })
  it('tier sconosciuto -> null', () => {
    expect(priceForTier('blossom', 'nope')).toBeNull()
    expect(priceForTier('push', 'base')).toBeNull() // tier di un altro servizio
  })
})

describe('tierToPaidUntil', () => {
  const NOW = 1_700_000_000

  it('tier a durata: fromSec + durationSec', () => {
    const YEAR = 365 * 24 * 60 * 60
    expect(tierToPaidUntil('blossom', 'base', NOW)).toBe(NOW + YEAR)
  })
  it('mensile', () => {
    const MONTH = 30 * 24 * 60 * 60
    expect(tierToPaidUntil('inbox', 'base_1m', NOW)).toBe(NOW + MONTH)
  })
  it('lifetime -> sentinel, indipendente da fromSec', () => {
    expect(tierToPaidUntil('blossom', 'lifetime', NOW)).toBe(LIFETIME_SENTINEL)
    expect(tierToPaidUntil('blossom', 'lifetime', NOW + 999)).toBe(LIFETIME_SENTINEL)
  })
  it('tier sconosciuto -> null', () => {
    expect(tierToPaidUntil('inbox', 'nope', NOW)).toBeNull()
  })
})

describe('listTiers (catalogo pubblico)', () => {
  it('blossom: espone id/prezzo/quota, senza campi interni', () => {
    const tiers = listTiers('blossom')
    const base = tiers.find((t) => t.id === 'base')
    expect(base).toBeTruthy()
    expect(base!.priceSat).toBe(5000)
    expect(base!.quota?.bytes).toBe(2 * 1024 * 1024 * 1024)
    // niente reminderDaysBefore nel catalogo pubblico
    expect((base as unknown as Record<string, unknown>).reminderDaysBefore).toBeUndefined()
  })
  it('include free e lifetime', () => {
    const ids = listTiers('blossom').map((t) => t.id)
    expect(ids).toEqual(expect.arrayContaining(['free', 'base', 'plus', 'lifetime']))
  })
})

describe('coerenza registry', () => {
  it('LIFETIME_SENTINEL è 2100-01-01 UTC', () => {
    expect(LIFETIME_SENTINEL).toBe(Math.floor(Date.UTC(2100, 0, 1) / 1000))
  })
  it('le soglie reminder mensili non includono 30gg (partirebbe subito)', () => {
    const m = getTierDef('inbox', 'base_1m')
    expect(m?.reminderDaysBefore).toEqual([7, 1])
  })
  it('i tier free/lifetime non hanno reminder', () => {
    expect(getTierDef('blossom', 'free')?.reminderDaysBefore).toEqual([])
    expect(getTierDef('blossom', 'lifetime')?.reminderDaysBefore).toEqual([])
  })
})
