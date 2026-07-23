// randomUUID: usa crypto.randomUUID se c'è, altrimenti fallback da getRandomValues
// (browser dove crypto.randomUUID manca — Safari < 15.4, alcuni WebView).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { randomUUID } from '../uuid'

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

afterEach(() => vi.unstubAllGlobals())

describe('randomUUID', () => {
  it('ritorna un UUID v4 valido', () => {
    expect(randomUUID()).toMatch(V4)
  })

  it('valori distinti su chiamate successive', () => {
    expect(randomUUID()).not.toBe(randomUUID())
  })

  it('fallback valido quando crypto.randomUUID non esiste', () => {
    const real = globalThis.crypto
    // crypto senza randomUUID → forza il ramo di fallback (getRandomValues resta).
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => real.getRandomValues(a) })
    const id = randomUUID()
    expect(id).toMatch(V4)
  })
})
