import { describe, it, expect } from 'vitest'
import { isValidElement } from 'react'
import { highlightSearchText, filterVisibleSearchResults, searchHitText } from '../SearchPanel'
import type { DecryptedMessage } from '../../../types/nostr'

function makeMsg(id: string, conversationId: string, content = 'ciao'): DecryptedMessage {
  return {
    id,
    conversationId,
    senderPubkey: conversationId,
    content,
    createdAt: 1_700_000_000,
    isOwn: false,
  }
}

describe('highlightSearchText (W-UX-12)', () => {
  it('evidenzia tutte le occorrenze consecutive e ripetute senza saltare quelle pari', () => {
    const nodes = highlightSearchText('foo bar FOO baz foo', 'foo')
    expect(Array.isArray(nodes)).toBe(true)
    const marks = (nodes as unknown[]).filter((n) => isValidElement(n) && n.type === 'mark')
    expect(marks).toHaveLength(3)
  })

  it('gestisce caratteri speciali regex nella query', () => {
    const nodes = highlightSearchText('costo $10.00 + $10.00', '$10.00')
    const marks = (nodes as unknown[]).filter((n) => isValidElement(n) && n.type === 'mark')
    expect(marks).toHaveLength(2)
  })

  it('restituisce il testo invariato se la query è vuota', () => {
    expect(highlightSearchText('ciao mondo', '   ')).toBe('ciao mondo')
  })
})

describe('filterVisibleSearchResults (W-UX-12)', () => {
  const blockedPk = 'a'.repeat(64)
  const visiblePk = 'b'.repeat(64)
  const activeGroupId = '11111111-2222-4333-8444-555555555555'
  const leftGroupId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

  it('esclude DM di utenti bloccati e gruppi non più presenti', () => {
    const msgs = [
      makeMsg('m1', blockedPk),
      makeMsg('m2', visiblePk),
      makeMsg('m3', activeGroupId),
      makeMsg('m4', leftGroupId),
    ]
    const out = filterVisibleSearchResults(msgs, [blockedPk], new Set([activeGroupId]))
    expect(out.map((m) => m.id)).toEqual(['m2', 'm3'])
  })
})

describe('searchHitText', () => {
  it('prefers content when matched, otherwise returns matching mediaName', () => {
    expect(searchHitText({ content: 'hello invoice', mediaName: 'other.pdf' }, 'invoice')).toBe('hello invoice')
    expect(searchHitText({ content: '', mediaName: 'invoice-2026.pdf' }, 'invoice')).toBe('invoice-2026.pdf')
    expect(searchHitText({ content: 'see attached', mediaName: 'report.pdf' }, 'report')).toBe('report.pdf')
    expect(searchHitText({ content: '', mediaName: 'notes.txt' }, '')).toBe('notes.txt')
  })
})
