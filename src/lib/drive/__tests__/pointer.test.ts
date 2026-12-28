// Il puntatore dice quale blob è il manifest corrente: un parse lasco manderebbe
// il drive su un hash sbagliato. Roundtrip + rifiuti. Puro.
import { describe, it, expect } from 'vitest'
import { serializeDrivePointer, parseDrivePointer, buildDrivePointerTemplate, DRIVE_POINTER_D } from '../pointer'

const H = 'a'.repeat(64)
const sample = { sha256: H, server: 'https://flectos.com/blossom' }

describe('drive pointer', () => {
  it('serialize/parse roundtrip', () => {
    expect(parseDrivePointer(serializeDrivePointer(sample))).toEqual(sample)
  })
  it('sha256 lowercased', () => {
    expect(parseDrivePointer(serializeDrivePointer({ ...sample, sha256: H.toUpperCase() }))?.sha256).toBe(H)
  })
  it('rifiuti', () => {
    expect(parseDrivePointer('{bad')).toBeNull()
    expect(parseDrivePointer(JSON.stringify({ ...sample, sha256: 'xyz' }))).toBeNull()
    expect(parseDrivePointer(JSON.stringify({ sha256: H }))).toBeNull() // server mancante
    expect(parseDrivePointer(JSON.stringify({ sha256: H, server: 'http://flectos.com/blossom' }))).toBeNull() // solo https
  })
  it('template kind 30078 + d-tag', () => {
    const t = buildDrivePointerTemplate('CT', 1700000000)
    expect(t.kind).toBe(30078)
    expect(t.tags).toEqual([['d', DRIVE_POINTER_D]])
    expect(DRIVE_POINTER_D).toBe('flectos/drive')
  })

  // prev = rete di rollback autonomo (L2): deve fare roundtrip e restare opzionale.
  describe('prev (rollback)', () => {
    const B = 'b'.repeat(64)
    const withPrev = { ...sample, prev: { sha256: B, server: 'https://old.example/blossom' } }

    it('roundtrip con prev', () => {
      expect(parseDrivePointer(serializeDrivePointer(withPrev))).toEqual(withPrev)
    })
    it('prev sha lowercased', () => {
      const p = parseDrivePointer(serializeDrivePointer({ ...sample, prev: { sha256: B.toUpperCase(), server: 'https://x' } }))
      expect(p?.prev?.sha256).toBe(B)
    })
    it('puntatore legacy senza prev resta valido (prev undefined)', () => {
      const p = parseDrivePointer(serializeDrivePointer(sample))
      expect(p).not.toBeNull()
      expect(p?.prev).toBeUndefined()
    })
    it('prev malformato viene ignorato, il base resta valido', () => {
      const p = parseDrivePointer(JSON.stringify({ ...sample, prev: { sha256: 'nothex', server: 'https://x' } }))
      expect(p).toEqual(sample) // base ok, prev scartato
    })
    it('prev senza server viene ignorato', () => {
      const p = parseDrivePointer(JSON.stringify({ ...sample, prev: { sha256: B } }))
      expect(p?.prev).toBeUndefined()
    })
  })
})
