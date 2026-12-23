import { describe, it, expect } from 'vitest'
import { computeTurnTtlSec, MAX_TTL_SEC, MIN_TTL_SEC } from '../credentials'

describe('computeTurnTtlSec', () => {
  const NOW = 1_800_000_000

  it('usa 4 ore (MAX_TTL_SEC) quando il piano ha ampio margine residuo', () => {
    expect(MAX_TTL_SEC).toBe(14_400)
    expect(computeTurnTtlSec(NOW + 86_400, 0, NOW)).toBe(MAX_TTL_SEC)
  })

  it('cappa il TTL alla scadenza reale dell\'abbonamento (paid_until)', () => {
    expect(computeTurnTtlSec(NOW + 1_200, 0, NOW)).toBe(1_200)
  })

  it('include eventuale graceSec nel residuo senza superare MAX_TTL_SEC', () => {
    expect(computeTurnTtlSec(NOW + 500, 300, NOW)).toBe(800)
    expect(computeTurnTtlSec(NOW + 20_000, 3_600, NOW)).toBe(MAX_TTL_SEC)
  })

  it('non scende sotto MIN_TTL_SEC quando mancano pochi secondi alla scadenza', () => {
    expect(computeTurnTtlSec(NOW + 10, 0, NOW)).toBe(MIN_TTL_SEC)
    expect(computeTurnTtlSec(NOW - 5, 0, NOW)).toBe(MIN_TTL_SEC)
  })

  it('ripiega su MAX_TTL_SEC se paid_until non è presente', () => {
    expect(computeTurnTtlSec(undefined, 0, NOW)).toBe(MAX_TTL_SEC)
  })
})
