// Il numero di sicurezza serve solo se i due lati ne calcolano UNO UGUALE senza
// accordarsi. È l'unica proprietà che conta, e l'unica che un errore qui
// romperebbe in modo invisibile: due utenti vedrebbero numeri diversi, li
// leggerebbero come "qualcuno vi sta intercettando" e smetterebbero di fidarsi
// di uno strumento che funziona. Il falso allarme costa quanto il falso negativo.

import { describe, it, expect } from 'vitest'
import { nip19 } from 'nostr-tools'
import {
  safetyNumber,
  safetyEmojis,
  safetyQrPayload,
  verifyScannedIdentity,
  SAFETY_EMOJI_TABLE,
} from '../safetyNumber'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)

describe('safetyNumber', () => {
  it('è lo stesso per entrambi i lati, comunque siano ordinati', () => {
    expect(safetyNumber(A, B)).toBe(safetyNumber(B, A))
  })

  it('cambia se cambia una delle due chiavi', () => {
    expect(safetyNumber(A, B)).not.toBe(safetyNumber(A, C))
    expect(safetyNumber(A, C)).not.toBe(safetyNumber(B, C))
  })

  it('è stabile: lo stesso input dà sempre lo stesso numero', () => {
    expect(safetyNumber(A, B)).toBe(safetyNumber(A, B))
  })

  it('è leggibile ad alta voce: 5 gruppi da 4 cifre esadecimali', () => {
    const n = safetyNumber(A, B)!
    expect(n).toMatch(/^[0-9A-F]{4}( [0-9A-F]{4}){4}$/)
  })

  it('ignora la differenza di maiuscole nelle pubkey', () => {
    expect(safetyNumber(A.toUpperCase(), B)).toBe(safetyNumber(A, B))
  })

  it('funziona anche per una conversazione con se stessi', () => {
    expect(safetyNumber(A, A)).toMatch(/^[0-9A-F]{4}( [0-9A-F]{4}){4}$/)
  })

  it('restituisce null su chiavi non valide invece di un numero inventato', () => {
    // Mostrare un'impronta calcolata su spazzatura è peggio che non mostrarne:
    // l'utente la confronterebbe in buona fede.
    expect(safetyNumber('', B)).toBeNull()
    expect(safetyNumber('troppo-corta', B)).toBeNull()
    expect(safetyNumber(A, 'z'.repeat(64))).toBeNull()
    expect(safetyNumber(A, A + 'a')).toBeNull()
    expect(safetyNumber(undefined as unknown as string, B)).toBeNull()
  })

  it('chiavi diverse per un solo bit danno numeri scorrelati', () => {
    const quasiA = 'a'.repeat(63) + 'b'
    expect(safetyNumber(quasiA, B)).not.toBe(safetyNumber(A, B))
  })
})

// Vettori CROSS-PIATTAFORMA. Gli stessi valori sono fissati in
// SafetyNumberTest.kt: se passano da entrambe le parti, un utente web e uno
// Android che si leggono il numero a voce vedono la stessa cosa. Se
// divergessero, i due concluderebbero di essere intercettati e smetterebbero di
// fidarsi di uno strumento che funziona.
describe('vettori condivisi con Android', () => {
  const vettori: [string, string, string][] = [
    ['a'.repeat(64), 'b'.repeat(64), 'E2D8 0F78 D790 2755 6D66'],
    ['b'.repeat(64), 'a'.repeat(64), 'E2D8 0F78 D790 2755 6D66'],
    ['a'.repeat(64), 'a'.repeat(64), '693E 5F0F 347A 5D70 ACBB'],
    ['00'.repeat(32), 'ff'.repeat(32), 'BBA9 1CA8 5DC9 14B2 EC3E'],
    [
      'f89ecfabfb4f2b2e27eafddb4880d01e387f106614e8516e8774cea56a894016',
      '49c7bbda6f48d91b17576d9cd301ed2dc631035496a119306cdf9e1bb2d516aa',
      '5E79 7105 666C 39C4 459D',
    ],
  ]

  it.each(vettori)('%s + %s', (a, b, atteso) => {
    expect(safetyNumber(a, b)).toBe(atteso)
  })

  it('safetyEmojis produce 6 emoji deterministiche identiche ad Android', () => {
    expect(SAFETY_EMOJI_TABLE).toHaveLength(64)
    expect(new Set(SAFETY_EMOJI_TABLE).size).toBe(64)
    expect(safetyEmojis('a'.repeat(64), 'b'.repeat(64))).toEqual(['🔥', '🍋', '🦄', '🎺', '🍎', '🌸'])
    expect(safetyEmojis('b'.repeat(64), 'a'.repeat(64))).toEqual(['🔥', '🍋', '🦄', '🎺', '🍎', '🌸'])
    expect(safetyEmojis('', 'b'.repeat(64))).toBeNull()
  })
})

describe('verifica identita QR', () => {
  it('safetyQrPayload è simmetrico, compatto e condiviso con Android', () => {
    expect(safetyQrPayload(A, B)).toBe('flectos:safety:E2D80F78D79027556D66')
    expect(safetyQrPayload(B, A)).toBe('flectos:safety:E2D80F78D79027556D66')
    expect(safetyQrPayload('', B)).toBeNull()
  })

  it('verifyScannedIdentity riconosce safety QR, impronta nuda e chiavi Nostr', () => {
    const qrAB = safetyQrPayload(A, B)!
    const qrAC = safetyQrPayload(A, C)!
    expect(verifyScannedIdentity(qrAB, A, B)).toBe('match')
    expect(verifyScannedIdentity(qrAB.toUpperCase(), B, A)).toBe('match')
    expect(verifyScannedIdentity(qrAC, A, B)).toBe('mismatch')

    expect(verifyScannedIdentity('E2D8 0F78 D790 2755 6D66', A, B)).toBe('match')
    expect(verifyScannedIdentity('e2d8 0f78 d790 2755 6d67', A, B)).toBe('mismatch')

    const npubB = nip19.npubEncode(B)
    const npubC = nip19.npubEncode(C)
    const nprofileB = nip19.nprofileEncode({ pubkey: B, relays: ['wss://nos.lol'] })
    expect(verifyScannedIdentity(npubB, A, B)).toBe('match')
    expect(verifyScannedIdentity(`nostr:${npubB}`, A, B)).toBe('match')
    expect(verifyScannedIdentity(nprofileB, A, B)).toBe('match')
    expect(verifyScannedIdentity(`https://flectos.com/c/${npubB}`, A, B)).toBe('match')
    expect(verifyScannedIdentity(npubC, A, B)).toBe('mismatch')

    expect(verifyScannedIdentity('flectos:safety:INVALID', A, B)).toBe('invalid')
    expect(verifyScannedIdentity('alice@flectos.com', A, B)).toBe('invalid')
    expect(verifyScannedIdentity('https://flectos.com/#/group/join?id=abc_123', A, B)).toBe('invalid')
    expect(verifyScannedIdentity('', A, B)).toBe('invalid')
  })
})
