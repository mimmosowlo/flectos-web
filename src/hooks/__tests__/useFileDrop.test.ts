import { describe, expect, it } from 'vitest'
import { hasDraggedFiles } from '../useFileDrop'

describe('hasDraggedFiles', () => {
  it('returns true only when Files is present in dataTransfer.types', () => {
    expect(hasDraggedFiles(null)).toBe(false)
    expect(hasDraggedFiles(undefined)).toBe(false)
    expect(hasDraggedFiles({ types: [] })).toBe(false)
    expect(hasDraggedFiles({ types: ['text/plain', 'text/uri-list'] })).toBe(false)
    expect(hasDraggedFiles({ types: ['Files'] })).toBe(true)
    expect(hasDraggedFiles({ types: ['text/plain', 'Files'] })).toBe(true)
  })
})
