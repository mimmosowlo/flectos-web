import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { isOverLength } from '../stream'

describe('isOverLength', () => {
  it('riconosce il tetto della FixedLengthStream', () => {
    expect(isOverLength(new TypeError('Attempt to write too many bytes through a FixedLengthStream.'))).toBe(true)
  })

  it('NON scambia un hash sbagliato per un tetto superato', () => {
    // E' il punto: erano lo stesso 400 e la diagnosi partiva dalla parte sbagliata.
    expect(isOverLength(new Error('put: The SHA-256 checksum you specified did not match what we received.'))).toBe(false)
  })

  it('regge valori che non sono errori', () => {
    for (const v of [null, undefined, 'stringa', 42, {}]) expect(isOverLength(v)).toBe(false)
  })
})

// Guard statico. Il guasto vero non dava nessun segnale in test: R2 rifiuta uno
// stream di lunghezza ignota con un TypeError, il catch generico lo riportava
// come 400 hash_mismatch, e OGNI upload valido veniva respinto. Solo un browser
// contro il deploy vero lo mostrava. Qui si blocca la forma che lo causa.
describe('put su R2: mai uno stream di lunghezza ignota', () => {
  for (const f of ['functions/blossom/upload.ts', 'functions/blossom/mirror.ts']) {
    it(`${f} non passa il body per una TransformStream`, () => {
      const src = readFileSync(f, 'utf8')
      expect(src).not.toMatch(/pipeThrough\s*\(\s*new\s+TransformStream/)
      expect(src).toMatch(/fixedLengthBody\(/)
    })
  }
})
