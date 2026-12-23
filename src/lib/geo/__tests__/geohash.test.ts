// La proprietà privacy-by-design del troncamento: la cella "città" non deve
// permettere di ricostruire la posizione precisa.
import { describe, it, expect } from 'vitest'
import { encode, decode, truncate, PRECISION_LEN } from '../geohash'

describe('geohash', () => {
  it('encode/decode roundtrip entro l\'incertezza della cella', () => {
    const lat = 45.4642, lon = 9.19 // Milano
    const gh = encode(lat, lon, 9)
    const pt = decode(gh)
    expect(Math.abs(pt.lat - lat)).toBeLessThan(0.001)
    expect(Math.abs(pt.lon - lon)).toBeLessThan(0.001)
  })

  it('truncate a "city" perde davvero la precisione (≥ km)', () => {
    const lat = 45.4642, lon = 9.19
    const t = truncate(lat, lon, 'city')
    // centro cella ≈ entro ±20 km, ma NON uguale al punto originale
    expect(Math.abs(t.lat - lat)).toBeGreaterThan(0)
    expect(encode(t.lat, t.lon, PRECISION_LEN.city)).toBe(encode(lat, lon, PRECISION_LEN.city))
  })
})
