import { describe, expect, it } from 'vitest'
import {
  formatSelectedMessagesForCopy,
  selectedMessagesInOrder,
  toggleMessageSelection,
} from '../multiSelect'

describe('multiSelect', () => {
  it('toggles message ids on and off without mutating input', () => {
    const initial = new Set(['a'])
    const added = toggleMessageSelection(initial, 'b')
    expect(Array.from(initial)).toEqual(['a'])
    expect(Array.from(added)).toEqual(['a', 'b'])

    const removed = toggleMessageSelection(added, 'a')
    expect(Array.from(removed)).toEqual(['b'])
  })

  it('preserves chronological message order regardless of selection order', () => {
    const messages = [
      { id: '1', content: 'primo' },
      { id: '2', content: 'secondo' },
      { id: '3', content: 'terzo' },
    ]
    const selected = new Set(['3', '1'])
    expect(selectedMessagesInOrder(messages, selected).map((m) => m.id)).toEqual(['1', '3'])
  })

  it('formats selected messages with mediaUrl fallback and drops empty lines', () => {
    const messages = [
      { id: '1', content: '  ciao  ' },
      { id: '2', content: '', mediaUrl: 'https://example.com/file.bin' },
      { id: '3', content: '   ' },
      { id: '4', content: 'a presto' },
    ]
    const selected = new Set(['4', '2', '3', '1'])
    expect(formatSelectedMessagesForCopy(messages, selected)).toBe(
      'ciao\nhttps://example.com/file.bin\na presto',
    )
  })
})
