import { describe, expect, it } from 'vitest'
import { prefersReducedMotion, resolveExitDelay } from '../usePresence'

describe('usePresence helpers', () => {
  it('returns the configured delay when motion is allowed and delay is positive', () => {
    expect(resolveExitDelay(150, false)).toBe(150)
    expect(resolveExitDelay(220, false)).toBe(220)
  })

  it('returns 0 when delay is zero or negative', () => {
    expect(resolveExitDelay(0, false)).toBe(0)
    expect(resolveExitDelay(-40, false)).toBe(0)
  })

  it('returns 0 when reduced motion is enabled', () => {
    expect(resolveExitDelay(150, true)).toBe(0)
    expect(resolveExitDelay(320, true)).toBe(0)
  })

  it('returns false for prefersReducedMotion in Node without window', () => {
    expect(prefersReducedMotion()).toBe(false)
  })
})
