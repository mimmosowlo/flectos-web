// Il registry è la fonte di verità di prezzi/durate. Per blossom i tier paganti
// sono PARAMETRICI (storage per GB × durata, prezzo lineare): questi test bloccano
// la linearità (3GB = 1.5× 2GB), i limiti (1..MAX) e il calcolo di paid_until.
import { describe, it, expect } from 'vitest'
import {
  LIFETIME_SENTINEL, isService, getTierDef, priceForTier, tierToPaidUntil, listTiers,
  blossomPrice, getBlossomPricing, blossomTierId,
} from '../services'
import { buildExternalId, parseExternalId } from '../externalId'

const YEAR = 365 * 24 * 60 * 60
const MONTH = 30 * 24 * 60 * 60
const GB = 1024 * 1024 * 1024

describe('isService', () => {
  it('riconosce solo i service pubkey-scoped', () => {
    expect(isService('blossom')).toBe(true)
    expect(isService('inbox')).toBe(true)
    expect(isService('push')).toBe(true)
    expect(isService('nip05')).toBe(false)
    expect(isService('backup')).toBe(false)
    expect(isService(42)).toBe(false)
  })
})

describe('priceForTier', () => {
  it('blossom parametrico + inbox/push fissi', () => {
    expect(priceForTier('blossom', '2gb_1y')).toBe(20000)
    expect(priceForTier('blossom', '1gb_1m')).toBe(1000)
    expect(priceForTier('inbox', 'base_1m')).toBe(1500)
    expect(priceForTier('push', 'standalone')).toBe(3000)
  })
  it('free = 0', () => {
    expect(priceForTier('blossom', 'free')).toBe(0)
  })
  it('tier sconosciuto/non valido -> null', () => {
    expect(priceForTier('blossom', 'nope')).toBeNull()
    expect(priceForTier('blossom', 'base')).toBeNull() // vecchio schema, non più valido
    expect(priceForTier('push', '2gb_1y')).toBeNull() // parametrico solo per blossom
  })
})

describe('blossom parametrico', () => {
  it('prezzo LINEARE: 3GB = 1.5× 2GB (esempio richiesto)', () => {
    expect(blossomPrice(3, '1y')).toBe(blossomPrice(2, '1y') * 1.5)
    expect(priceForTier('blossom', '3gb_1y')).toBe(30000)
  })
  it('prezzo = GB × tariffa', () => {
    expect(priceForTier('blossom', '10gb_1y')).toBe(100000) // 10 × 10000
    expect(priceForTier('blossom', '5gb_1m')).toBe(5000) // 5 × 1000
  })
  it('annuale = 10 mesi del mensile (2 mesi gratis)', () => {
    expect(blossomPrice(1, '1y')).toBe(blossomPrice(1, '1m') * 10)
  })
  it('quota = GB richiesti', () => {
    expect(getTierDef('blossom', '3gb_1y')?.quota?.bytes).toBe(3 * GB)
  })
  it('durata per periodo', () => {
    expect(getTierDef('blossom', '2gb_1y')?.durationSec).toBe(YEAR)
    expect(getTierDef('blossom', '2gb_1m')?.durationSec).toBe(MONTH)
  })
  it('GB fuori range / non interi -> null', () => {
    expect(getTierDef('blossom', '0gb_1y')).toBeNull()
    expect(getTierDef('blossom', '9999gb_1y')).toBeNull() // > MAX
    expect(getTierDef('blossom', '2.5gb_1y')).toBeNull()
    expect(getTierDef('blossom', '2gb_5y')).toBeNull() // periodo non valido
  })
  it('tier GB PERSONALIZZATO (non-preset) funziona su tutto il rail', () => {
    const pubkey = 'a'.repeat(64)
    for (const [gb, period, price, dur] of [[7, '1y', 70000, YEAR], [13, '1m', 13000, MONTH]] as const) {
      const tier = `${gb}gb_${period}`
      // registry: prezzo, quota, durata
      expect(priceForTier('blossom', tier)).toBe(price)
      expect(getTierDef('blossom', tier)?.quota?.bytes).toBe(gb * GB)
      // scadenza (settle)
      const now = 1_000_000
      expect(tierToPaidUntil('blossom', tier, now)).toBe(now + dur)
      // externalId round-trip (invoice -> settle)
      const ext = buildExternalId({ service: 'blossom', pubkey, tier })
      const parsed = parseExternalId(ext)
      expect(parsed).toMatchObject({ service: 'blossom', pubkey, tier })
    }
  })
  it('getBlossomPricing espone tariffe + preset', () => {
    const p = getBlossomPricing()
    expect(p.satPerGbYear).toBe(10000)
    expect(p.satPerGbMonth).toBe(1000)
    expect(p.presets).toEqual([1, 2, 5, 10])
    expect(p.maxGb).toBe(1000)
  })
  it('blossomTierId', () => {
    expect(blossomTierId(3, '1y')).toBe('3gb_1y')
  })
})

describe('tierToPaidUntil', () => {
  const NOW = 1_700_000_000
  it('blossom annuale', () => {
    expect(tierToPaidUntil('blossom', '2gb_1y', NOW)).toBe(NOW + YEAR)
  })
  it('blossom mensile', () => {
    expect(tierToPaidUntil('blossom', '2gb_1m', NOW)).toBe(NOW + MONTH)
  })
  it('inbox mensile', () => {
    expect(tierToPaidUntil('inbox', 'base_1m', NOW)).toBe(NOW + MONTH)
  })
  it('tier sconosciuto -> null', () => {
    expect(tierToPaidUntil('inbox', 'nope', NOW)).toBeNull()
    expect(tierToPaidUntil('blossom', 'lifetime', NOW)).toBeNull() // niente più a vita
  })
})

describe('listTiers (catalogo blossom = preset GB × durata)', () => {
  it('include i preset annuali e mensili con prezzo/quota corretti', () => {
    const tiers = listTiers('blossom')
    const ids = tiers.map((t) => t.id)
    expect(ids).toEqual(expect.arrayContaining(['1gb_1y', '2gb_1y', '5gb_1y', '10gb_1y', '2gb_1m']))
    const t2y = tiers.find((t) => t.id === '2gb_1y')!
    expect(t2y.priceSat).toBe(20000)
    expect(t2y.quota?.bytes).toBe(2 * GB)
    expect((t2y as unknown as Record<string, unknown>).reminderDaysBefore).toBeUndefined()
  })
  it('niente tier a vita nel catalogo', () => {
    expect(listTiers('blossom').some((t) => t.id.includes('lifetime'))).toBe(false)
  })
})

describe('coerenza registry', () => {
  it('LIFETIME_SENTINEL è 2100-01-01 UTC', () => {
    expect(LIFETIME_SENTINEL).toBe(Math.floor(Date.UTC(2100, 0, 1) / 1000))
  })
  it('le soglie reminder mensili non includono 30gg', () => {
    expect(getTierDef('inbox', 'base_1m')?.reminderDaysBefore).toEqual([7, 1])
    expect(getTierDef('blossom', '2gb_1m')?.reminderDaysBefore).toEqual([7, 1])
  })
  it('il tier free non ha reminder', () => {
    expect(getTierDef('blossom', 'free')?.reminderDaysBefore).toEqual([])
  })
})
