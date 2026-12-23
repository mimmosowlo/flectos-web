import { describe, expect, it } from 'vitest'
import {
  applyMentionSelection,
  filterMentionCandidates,
  findActiveMentionQuery,
  findMentionRanges,
} from '../mentions'

describe('mentions', () => {
  describe('findActiveMentionQuery', () => {
    it('detects @ at start of text', () => {
      expect(findActiveMentionQuery('@al', 3)).toEqual({ start: 0, end: 3, query: 'al' })
      expect(findActiveMentionQuery('@', 1)).toEqual({ start: 0, end: 1, query: '' })
    })

    it('detects @ after whitespace or opening punctuation', () => {
      expect(findActiveMentionQuery('ciao @bo', 8)).toEqual({ start: 5, end: 8, query: 'bo' })
      expect(findActiveMentionQuery('(@lu', 4)).toEqual({ start: 1, end: 4, query: 'lu' })
      expect(findActiveMentionQuery('«@ma', 4)).toEqual({ start: 1, end: 4, query: 'ma' })
      expect(findActiveMentionQuery('prima riga\n@ga', 14)).toEqual({ start: 11, end: 14, query: 'ga' })
    })

    it('ignores emails and mid-word @', () => {
      expect(findActiveMentionQuery('alice@flectos.com', 17)).toBeNull()
      expect(findActiveMentionQuery('foo@bar', 7)).toBeNull()
    })

    it('stops at whitespace before cursor', () => {
      expect(findActiveMentionQuery('@alice ciao', 11)).toBeNull()
      expect(findActiveMentionQuery('@alice ciao', 6)).toEqual({ start: 0, end: 6, query: 'alice' })
    })

    it('clamps cursorPos safely', () => {
      expect(findActiveMentionQuery('@al', 99)).toEqual({ start: 0, end: 3, query: 'al' })
      expect(findActiveMentionQuery('@al', -5)).toBeNull()
    })
  })

  describe('filterMentionCandidates', () => {
    const members = [
      { pubkey: '1', name: 'Carla' },
      { pubkey: '2', name: 'Alice' },
      { pubkey: '3', name: 'Malika' },
      { pubkey: '4', name: 'Alberto' },
      { pubkey: '2', name: 'Alice Duplicate' },
      { pubkey: '5', name: '   ' },
      { pubkey: '6', name: 'Bruno' },
      { pubkey: '7', name: 'Davide' },
      { pubkey: '8', name: 'Elena' },
      { pubkey: '9', name: 'Fabio' },
    ]

    it('deduplicates by pubkey, drops blank names, and orders alphabetically when empty', () => {
      const result = filterMentionCandidates(members, '')
      expect(result.map((m) => m.name)).toEqual([
        'Alberto',
        'Alice',
        'Bruno',
        'Carla',
        'Davide',
        'Elena',
      ])
    })

    it('ranks prefix matches before substring matches and respects limit', () => {
      const result = filterMentionCandidates(members, 'al', 5)
      expect(result.map((m) => m.name)).toEqual(['Alberto', 'Alice', 'Malika'])
    })
  })

  describe('applyMentionSelection', () => {
    it('replaces active query and appends a single trailing space', () => {
      const active = { start: 5, end: 8, query: 'al' }
      expect(applyMentionSelection('ciao @al come va', active, 'Alice')).toEqual({
        text: 'ciao @Alice  come va'.replace('  ', ' '),
        cursor: 12,
      })
    })

    it('adds a space when replacing at end of string or before text without space', () => {
      expect(applyMentionSelection('ehi @b', { start: 4, end: 6, query: 'b' }, 'Bob')).toEqual({
        text: 'ehi @Bob ',
        cursor: 9,
      })
      expect(applyMentionSelection('@b!', { start: 0, end: 2, query: 'b' }, 'Bob')).toEqual({
        text: '@Bob !',
        cursor: 5,
      })
    })

    it('avoids double spaces when already followed by a space', () => {
      expect(applyMentionSelection('@al testa', { start: 0, end: 3, query: 'al' }, 'Alice')).toEqual({
        text: '@Alice testa',
        cursor: 7,
      })
    })
  })

  describe('findMentionRanges', () => {
    it('matches longest multi-word names first and respects boundaries', () => {
      const text = 'Ciao @Alice Rossi e @alice, scrivi a mail@alice.com o @alice2!'
      const ranges = findMentionRanges(text, ['Alice', 'Alice Rossi'])
      expect(ranges.map((r) => text.slice(r.start, r.end))).toEqual(['@Alice Rossi', '@alice'])
    })

    it('matches mentions after opening punctuation and at start/end of text', () => {
      const text = '@Bob (@Carla) «@Bob».'
      const ranges = findMentionRanges(text, ['Bob', 'Carla'])
      expect(ranges.map((r) => text.slice(r.start, r.end))).toEqual(['@Bob', '@Carla', '@Bob'])
    })

    it('returns empty array when no names match', () => {
      expect(findMentionRanges('nessuna menzione qui', ['Alice'])).toEqual([])
      expect(findMentionRanges('@Alice', [])).toEqual([])
    })
  })
})
