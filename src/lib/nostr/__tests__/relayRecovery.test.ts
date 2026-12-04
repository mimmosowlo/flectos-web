import { describe, expect, it } from 'vitest'
import { RelayRecovery, recoveryDelay, relayGiu, RECOVERY_STEPS_MS } from '../relayRecovery'

describe('relayGiu', () => {
  it('confronta con le chiavi normalizzate del pool (slash finale)', () => {
    const status = new Map([['wss://nos.lol/', true], ['wss://nostr.mom/', false]])
    expect(relayGiu(['wss://nos.lol', 'wss://nostr.mom', 'wss://relay.damus.io'], status))
      .toEqual(['wss://nostr.mom', 'wss://relay.damus.io'])
  })
})

describe('recoveryDelay', () => {
  it('cresce e poi si ferma al tetto', () => {
    expect(recoveryDelay(0)).toBe(15_000)
    expect(recoveryDelay(1)).toBe(30_000)
    expect(recoveryDelay(99)).toBe(RECOVERY_STEPS_MS[RECOVERY_STEPS_MS.length - 1])
    expect(recoveryDelay(-1)).toBe(15_000)
  })
})

describe('RelayRecovery', () => {
  it('non riapre subito: i relay appena dopo il login sono ancora in apertura', () => {
    const r = new RelayRecovery()
    expect(r.check(2, 0)).toBe(false)
    expect(r.check(2, 14_999)).toBe(false)
    expect(r.check(2, 15_000)).toBe(true)
  })

  it('dopo ogni tentativo aspetta di piu', () => {
    const r = new RelayRecovery()
    r.check(1, 0)
    expect(r.check(1, 15_000)).toBe(true)
    expect(r.check(1, 15_000 + 29_999)).toBe(false)
    expect(r.check(1, 15_000 + 30_000)).toBe(true)
  })

  it('finiti i gradini si ferma: un relay morto davvero lo ritenta il giro dei 5 minuti', () => {
    const r = new RelayRecovery()
    r.check(1, 0)
    let t = 0
    let riaperture = 0
    for (let i = 0; i < 2000; i++) { t += 1_000; if (r.check(1, t)) riaperture++ }
    expect(riaperture).toBe(RECOVERY_STEPS_MS.length)
  })

  it('quando tornano tutti su si azzera', () => {
    const r = new RelayRecovery()
    r.check(1, 0)
    r.check(1, 15_000)
    expect(r.check(0, 20_000)).toBe(false)
    // Di nuovo giu': si riparte dal primo gradino, non dal terzo.
    expect(r.check(1, 30_000)).toBe(false)
    expect(r.check(1, 45_000)).toBe(true)
  })
})
