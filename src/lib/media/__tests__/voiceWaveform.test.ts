import { describe, expect, it } from 'vitest'
import { buildWaveformBars, formatAudioTime } from '../voiceWaveform'

describe('voiceWaveform helpers', () => {
  it('generates deterministic bars of requested length within [0.22, 1]', () => {
    const a = buildWaveformBars('blob:https://flectos.com/abc', 24)
    const b = buildWaveformBars('blob:https://flectos.com/abc', 24)
    const c = buildWaveformBars('blob:https://flectos.com/xyz', 24)
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
    expect(a).toHaveLength(24)
    for (const v of a) {
      expect(v).toBeGreaterThanOrEqual(0.22)
      expect(v).toBeLessThanOrEqual(1)
    }
  })

  it('handles small/empty seeds gracefully', () => {
    expect(buildWaveformBars('', 12)).toHaveLength(12)
    expect(buildWaveformBars('x', 0)).toHaveLength(1)
  })

  it('formats audio durations safely', () => {
    expect(formatAudioTime(NaN)).toBe('0:00')
    expect(formatAudioTime(Infinity)).toBe('0:00')
    expect(formatAudioTime(-5)).toBe('0:00')
    expect(formatAudioTime(0)).toBe('0:00')
    expect(formatAudioTime(9.9)).toBe('0:09')
    expect(formatAudioTime(65)).toBe('1:05')
    expect(formatAudioTime(603)).toBe('10:03')
  })
})
