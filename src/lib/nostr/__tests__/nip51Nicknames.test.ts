// sanitizeNicknames: validazione della mappa pubkey→nome scambiata nel sync (sia in
// publish sia in fetch). Difende da chiavi non-pubkey, valori non-stringa/vuoti e
// input malformati provenienti da un evento manipolato.
import { describe, it, expect } from 'vitest'
import { sanitizeNicknames } from '../nip51Nicknames'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)

describe('sanitizeNicknames', () => {
  it('tiene le coppie valide, trim del nome', () => {
    expect(sanitizeNicknames({ [A]: 'Alice', [B]: '  Bob ' })).toEqual({ [A]: 'Alice', [B]: 'Bob' })
  })

  it('lowercasa la chiave hex', () => {
    expect(sanitizeNicknames({ [A.toUpperCase()]: 'X' })).toEqual({ [A]: 'X' })
  })

  it('scarta chiavi non-pubkey e valori vuoti/non-stringa', () => {
    expect(sanitizeNicknames({
      'non-hex': 'x',
      'short': 'y',
      [A]: '',
      [B]: 42 as unknown as string,
    })).toEqual({})
  })

  it('input non-oggetto → mappa vuota', () => {
    expect(sanitizeNicknames(null)).toEqual({})
    expect(sanitizeNicknames('boom')).toEqual({})
    expect(sanitizeNicknames(123)).toEqual({})
  })
})
