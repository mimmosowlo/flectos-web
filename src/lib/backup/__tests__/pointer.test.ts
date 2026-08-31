// Il puntatore dice al restore QUALE blob scaricare: un parse lasco accetterebbe
// un puntatore corrotto e manderebbe il restore su un hash sbagliato. Copre
// roundtrip e rifiuti; il template deve avere kind 30078 + d-tag corretto.
import { describe, it, expect } from 'vitest'
import { serializePointer, parsePointer, buildPointerTemplate, BACKUP_POINTER_KIND, BACKUP_POINTER_D } from '../pointer'

const H = 'a'.repeat(64)
const sample = { sha256: H, server: 'https://flectos.com/blossom', size: 12345, createdAt: 1700000000, dbVersion: 3, formatVersion: 2 }

describe('serialize/parse roundtrip', () => {
  it('parse(serialize(x)) == x', () => {
    expect(parsePointer(serializePointer(sample))).toEqual(sample)
  })
  it('sha256 normalizzato a lowercase', () => {
    const p = parsePointer(serializePointer({ ...sample, sha256: H.toUpperCase() }))
    expect(p?.sha256).toBe(H)
  })
  it('puntatore v1 senza formatVersion -> default 1 (retrocompat)', () => {
    const { formatVersion, ...legacy } = sample
    void formatVersion
    expect(parsePointer(JSON.stringify(legacy))?.formatVersion).toBe(1)
  })
})

describe('parsePointer — rifiuti', () => {
  it('JSON non valido -> null', () => {
    expect(parsePointer('{non json')).toBeNull()
  })
  it('sha256 non hex64 -> null', () => {
    expect(parsePointer(JSON.stringify({ ...sample, sha256: 'xyz' }))).toBeNull()
    expect(parsePointer(JSON.stringify({ ...sample, sha256: 'a'.repeat(63) }))).toBeNull()
  })
  it('server vuoto/mancante -> null', () => {
    expect(parsePointer(JSON.stringify({ ...sample, server: '' }))).toBeNull()
    const { server, ...noServer } = sample
    expect(parsePointer(JSON.stringify(noServer))).toBeNull()
  })
  it('campi numerici mancanti/non numerici -> null', () => {
    expect(parsePointer(JSON.stringify({ ...sample, size: 'big' }))).toBeNull()
    expect(parsePointer(JSON.stringify({ ...sample, createdAt: null }))).toBeNull()
    expect(parsePointer(JSON.stringify({ ...sample, dbVersion: undefined }))).toBeNull()
  })
})

describe('buildPointerTemplate', () => {
  it('kind 30078 + d-tag flectos/backup + content passato', () => {
    const t = buildPointerTemplate('CIPHERTEXT', 1700000000)
    expect(t.kind).toBe(BACKUP_POINTER_KIND)
    expect(t.kind).toBe(30078)
    expect(t.content).toBe('CIPHERTEXT')
    expect(t.created_at).toBe(1700000000)
    expect(t.tags).toEqual([['d', BACKUP_POINTER_D]])
    expect(BACKUP_POINTER_D).toBe('flectos/backup')
  })
})
