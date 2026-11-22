// FL-66 (audit 2026-09-21): il webhook del push confrontava il secret con `!==`,
// mentre il cron usava già `timingSafeEqual`. Ora c'è una sola implementazione, e
// questi test fissano il comportamento che entrambi i chiamanti assumono.
import { describe, it, expect } from 'vitest'
import { timingSafeEqual } from '../timing'

describe('timingSafeEqual', () => {
  it('stringhe uguali → true', () => {
    expect(timingSafeEqual('segreto-lungo-abc', 'segreto-lungo-abc')).toBe(true)
  })

  it('stessa lunghezza, un carattere diverso → false', () => {
    expect(timingSafeEqual('segreto-lungo-abc', 'segreto-lungo-abd')).toBe(false)
  })

  it('lunghezze diverse → false (senza leggere oltre)', () => {
    expect(timingSafeEqual('corto', 'corto-piu-lungo')).toBe(false)
    expect(timingSafeEqual('', 'x')).toBe(false)
  })

  it('stringhe vuote → true (nessun segreto configurato non deve passare per caso: lo decide il chiamante)', () => {
    // Il controllo "secret assente" sta PRIMA, nel chiamante (503). Qui la
    // funzione risponde alla sola domanda "sono uguali?".
    expect(timingSafeEqual('', '')).toBe(true)
  })
})
