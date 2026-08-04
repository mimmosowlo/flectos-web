// planPush decide se svegliare un device e come aggiorna il set "già visto":
// un errore = push mancati (utente non avvisato) o duplicati (buzz ripetuti).
import { describe, it, expect } from 'vitest'
import { planPush, rotatedRelays } from '../tick'

describe('planPush', () => {
  it('nessun id recente -> no push', () => {
    expect(planPush([], ['a', 'b'])).toEqual({ shouldPush: false, newSeen: ['a', 'b'] })
  })
  it('tutti gli id gia\' visti -> no push', () => {
    expect(planPush(['a', 'b'], ['a', 'b', 'c'])).toEqual({ shouldPush: false, newSeen: ['a', 'b', 'c'] })
  })
  it('id nuovo -> push, fresh davanti al set', () => {
    const r = planPush(['x', 'a'], ['a', 'b'])
    expect(r.shouldPush).toBe(true)
    expect(r.newSeen).toEqual(['x', 'a', 'b'])
  })
  it('set cappato (i più recenti restano)', () => {
    const seen = Array.from({ length: 50 }, (_, i) => `s${i}`)
    const r = planPush(['new1', 'new2'], seen, 50)
    expect(r.shouldPush).toBe(true)
    expect(r.newSeen).toHaveLength(50)
    expect(r.newSeen.slice(0, 2)).toEqual(['new1', 'new2']) // i nuovi in testa
    expect(r.newSeen).not.toContain('s49') // i più vecchi cadono
  })
  it('primo push (seen vuoto)', () => {
    expect(planPush(['a'], [])).toEqual({ shouldPush: true, newSeen: ['a'] })
  })
})

// Rotazione relay (#22): sottoinsieme deterministico sul seed, solo relay validi.
describe('rotatedRelays', () => {
  const relays = ['wss://a', 'wss://b', 'wss://c', 'wss://d']

  it('ritorna un sottoinsieme di dimensione ceil(N/2)', () => {
    expect(rotatedRelays(relays, 123).length).toBe(2)
    expect(rotatedRelays(['wss://a', 'wss://b', 'wss://c'], 1).length).toBe(2)
    expect(rotatedRelays(['wss://a'], 1).length).toBe(1)
    expect(rotatedRelays([], 1)).toEqual([])
  })

  it('deterministico sullo stesso seed', () => {
    expect(rotatedRelays(relays, 42)).toEqual(rotatedRelays(relays, 42))
  })

  it('contiene solo relay dell\'input', () => {
    for (const r of rotatedRelays(relays, 7)) expect(relays).toContain(r)
  })

  it('seed diversi danno (di norma) selezioni diverse', () => {
    const seen = new Set<string>()
    for (let s = 1; s <= 20; s++) seen.add(rotatedRelays(relays, s).join(','))
    expect(seen.size).toBeGreaterThan(1)
  })
})
