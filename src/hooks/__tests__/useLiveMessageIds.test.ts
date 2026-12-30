import { describe, expect, it } from 'vitest'
import { detectAppendedLiveIds } from '../useLiveMessageIds'

describe('detectAppendedLiveIds', () => {
  it('returns empty array when nextIds is empty', () => {
    expect(detectAppendedLiveIds(new Set(['a']), 'a', [])).toEqual([])
  })

  it('returns newly appended IDs after prevTailId', () => {
    const known = new Set(['m1', 'm2'])
    expect(detectAppendedLiveIds(known, 'm2', ['m1', 'm2', 'm3', 'm4'])).toEqual(['m3', 'm4'])
  })

  it('returns empty array when older history is prepended', () => {
    const known = new Set(['m3', 'm4'])
    expect(detectAppendedLiveIds(known, 'm4', ['m1', 'm2', 'm3', 'm4'])).toEqual([])
  })

  it('returns first live messages when conversation started empty', () => {
    expect(detectAppendedLiveIds(new Set(), null, ['m1'])).toEqual(['m1'])
  })

  it('returns empty array when jumping to an unrelated history page (>3 items)', () => {
    const known = new Set(['m1', 'm2'])
    expect(detectAppendedLiveIds(known, 'm2', ['x1', 'x2', 'x3', 'x4'])).toEqual([])
  })

  it('never returns already-known IDs', () => {
    const known = new Set(['m1', 'm2', 'm3'])
    expect(detectAppendedLiveIds(known, 'm2', ['m1', 'm2', 'm3'])).toEqual([])
  })
})
