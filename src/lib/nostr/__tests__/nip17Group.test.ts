// Envelope media Tipo B (kind:1060): il content decifrato è testo semplice
// oppure { url, file }. parseGroupContent deve distinguerli e restare
// retrocompatibile con i messaggi di testo storici (nessun envelope).
import { describe, it, expect } from 'vitest'
import { encodeGroupFileContent, parseGroupContent, encryptGroupMessage, generateGroupKey } from '../nip17Group'
import type { FileMeta } from '../nip17'

const meta: FileMeta = {
  fileType: 'image/jpeg',
  encryptionAlgorithm: 'aes-gcm',
  decryptionKey: 'a'.repeat(64),
  decryptionNonce: 'b'.repeat(24),
  hash: 'c'.repeat(64),
  size: 1234,
  dim: '640x480',
}

describe('nip17Group, envelope media Tipo B', () => {
  it('roundtrip encode → parse ricostruisce url e file', () => {
    const encoded = encodeGroupFileContent('https://cdn.example/file.bin', meta)
    const parsed = parseGroupContent(encoded)
    expect(parsed.text).toBe('')
    expect(parsed.url).toBe('https://cdn.example/file.bin')
    expect(parsed.file?.decryptionKey).toBe(meta.decryptionKey)
    expect(parsed.file?.fileType).toBe('image/jpeg')
  })

  it('un messaggio di testo semplice resta testo (retrocompat)', () => {
    const parsed = parseGroupContent('ciao a tutti')
    expect(parsed.text).toBe('ciao a tutti')
    expect(parsed.url).toBeUndefined()
    expect(parsed.file).toBeUndefined()
  })

  it('un testo che inizia per { ma non è il nostro envelope resta testo', () => {
    const parsed = parseGroupContent('{ non è json valido')
    expect(parsed.text).toBe('{ non è json valido')
    expect(parsed.file).toBeUndefined()
  })

  it('un JSON senza marker __flectosFile non viene scambiato per media', () => {
    const parsed = parseGroupContent(JSON.stringify({ url: 'x', file: { decryptionKey: 'y' } }))
    expect(parsed.file).toBeUndefined()
    expect(parsed.url).toBeUndefined()
  })
})

// FL-63 (audit 2026-09-21): la group key arriva anche da un ripristino o da un
// client vecchio, quindi va validata PRIMA di usarla come conversation key.
// Su un valore corrotto il codice precedente faceva esplodere un TypeError opaco
// (`match` → null con il `!`), che non dice niente su chi fosse il colpevole.
describe('nip17Group, validazione della group key (FL-63)', () => {
  it('una chiave non esadecimale viene rifiutata con un errore che nomina il dato', () => {
    expect(() => encryptGroupMessage('ciao', 'non-una-chiave')).toThrow(/Chiave di gruppo non valida/)
  })

  it('una chiave di lunghezza sbagliata viene rifiutata', () => {
    expect(() => encryptGroupMessage('ciao', 'ab'.repeat(16))).toThrow(/64 caratteri/)
  })

  it('una chiave valida (64 hex) continua a funzionare', () => {
    const key = generateGroupKey()
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(typeof encryptGroupMessage('ciao', key)).toBe('string')
  })
})
