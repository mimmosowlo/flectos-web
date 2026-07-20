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
  })
  it('template kind 30078 + d-tag', () => {
    const t = buildDrivePointerTemplate('CT', 1700000000)
    expect(t.kind).toBe(30078)
    expect(t.tags).toEqual([['d', DRIVE_POINTER_D]])
    expect(DRIVE_POINTER_D).toBe('flectos/drive')
  })
})
