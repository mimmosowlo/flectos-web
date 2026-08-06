// #21: parsing delle soglie anti-abuso Blossom da env (con default).
import { describe, it, expect } from 'vitest'
import { globalFreeCapBytes, uploadRateMax, uploadRateWindowSec } from '../limits'

const GB = 1024 * 1024 * 1024

describe('soglie limits da env (#21)', () => {
  it('default sensati quando le env sono assenti', () => {
    expect(globalFreeCapBytes({})).toBe(50 * GB)
    expect(uploadRateMax({})).toBe(30)
    expect(uploadRateWindowSec({})).toBe(3600)
  })

  it('valori validi da env sovrascrivono i default', () => {
    expect(globalFreeCapBytes({ BLOSSOM_FREE_CAP_BYTES: String(10 * GB) })).toBe(10 * GB)
    expect(uploadRateMax({ BLOSSOM_RATE_MAX: '12' })).toBe(12)
    expect(uploadRateWindowSec({ BLOSSOM_RATE_WINDOW_SEC: '600' })).toBe(600)
  })

  it('valori non validi (0, negativi, NaN) ricadono sul default', () => {
    expect(globalFreeCapBytes({ BLOSSOM_FREE_CAP_BYTES: '0' })).toBe(50 * GB)
    expect(uploadRateMax({ BLOSSOM_RATE_MAX: '-5' })).toBe(30)
    expect(uploadRateWindowSec({ BLOSSOM_RATE_WINDOW_SEC: 'abc' })).toBe(3600)
  })
})
