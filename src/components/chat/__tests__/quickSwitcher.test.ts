import { describe, expect, it } from 'vitest'
import { filterQuickSwitcherItems, type QuickSwitcherItem } from '../QuickSwitcherModal'

const ITEMS: QuickSwitcherItem[] = [
  { id: 'c1', kind: 'dm', title: 'Alice', npub: 'npub1alice', lastActivityAt: 100 },
  { id: 'c2', kind: 'dm', title: 'Bob', subtitle: 'bob@flectos.com', npub: 'npub1bob', isPinned: true, lastActivityAt: 50 },
  { id: 'g1', kind: 'group', title: 'Flectos Team', subtitle: 'Group', hasUnread: true, lastActivityAt: 200 },
  { id: 'c3', kind: 'dm', title: 'Malice', npub: 'npub1malice', lastActivityAt: 300 },
]

describe('filterQuickSwitcherItems', () => {
  it('sorts pinned first, then unread, then recency when query is empty', () => {
    expect(filterQuickSwitcherItems(ITEMS, '').map((i) => i.id)).toEqual(['c2', 'g1', 'c3', 'c1'])
  })

  it('matches title, subtitle and npub and prioritizes prefix matches on title', () => {
    expect(filterQuickSwitcherItems(ITEMS, 'alice').map((i) => i.id)).toEqual(['c1', 'c3'])
    expect(filterQuickSwitcherItems(ITEMS, 'bob@flectos').map((i) => i.id)).toEqual(['c2'])
    expect(filterQuickSwitcherItems(ITEMS, 'npub1malice').map((i) => i.id)).toEqual(['c3'])
    expect(filterQuickSwitcherItems(ITEMS, 'group').map((i) => i.id)).toEqual(['g1'])
  })

  it('respects the limit parameter', () => {
    expect(filterQuickSwitcherItems(ITEMS, '', 2).map((i) => i.id)).toEqual(['c2', 'g1'])
  })
})
