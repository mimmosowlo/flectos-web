// #17: clamp del created_at del rumor NIP-17. Il mittente lo sceglie liberamente;
// un valore nel futuro lo manderebbe in cima alla conversazione.
import { describe, it, expect } from 'vitest'
import { clampRumorCreatedAt, RUMOR_FUTURE_TOLERANCE_SEC } from '../nip17'

const NOW = 1_000_000

describe('clampRumorCreatedAt (#17)', () => {
  it('un timestamp passato o presente resta invariato', () => {
    expect(clampRumorCreatedAt(NOW, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(NOW - 3600, NOW)).toBe(NOW - 3600)
    expect(clampRumorCreatedAt(1, NOW)).toBe(1)
  })

  it('entro la tolleranza di clock resta invariato', () => {
    expect(clampRumorCreatedAt(NOW + RUMOR_FUTURE_TOLERANCE_SEC, NOW)).toBe(NOW + RUMOR_FUTURE_TOLERANCE_SEC)
  })

  it('oltre la tolleranza nel futuro → riportato a ora', () => {
    expect(clampRumorCreatedAt(NOW + RUMOR_FUTURE_TOLERANCE_SEC + 1, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(NOW + 10 * 365 * 24 * 3600, NOW)).toBe(NOW) // +10 anni
  })

  it('valori non validi (NaN, negativi, zero) → ora', () => {
    expect(clampRumorCreatedAt(NaN, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(-5, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(0, NOW)).toBe(NOW)
    expect(clampRumorCreatedAt(Infinity, NOW)).toBe(NOW)
  })
})
