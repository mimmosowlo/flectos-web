import { describe, it, expect, beforeEach } from 'vitest'
import { useConversationPrefsStore, sortWithPinned } from '../conversationPrefsStore'

describe('conversationPrefsStore', () => {
  beforeEach(() => {
    useConversationPrefsStore.setState({ pinned: {}, muted: {}, verified: {}, manualUnread: {}, archived: {} })
  })

  it('isolates pinned and muted sets per identity', () => {
    const s = useConversationPrefsStore.getState()
    s.togglePin('ownerA', 'chat1')
    s.toggleMute('ownerA', 'group1')

    expect(useConversationPrefsStore.getState().isPinned('ownerA', 'chat1')).toBe(true)
    expect(useConversationPrefsStore.getState().isPinned('ownerB', 'chat1')).toBe(false)
    expect(useConversationPrefsStore.getState().isMuted('ownerA', 'group1')).toBe(true)
    expect(useConversationPrefsStore.getState().isMuted('ownerB', 'group1')).toBe(false)

    useConversationPrefsStore.getState().togglePin('ownerA', 'chat1')
    expect(useConversationPrefsStore.getState().isPinned('ownerA', 'chat1')).toBe(false)
  })

  it('sortWithPinned keeps pinned items first and preserves relative order', () => {
    const items = [
      { id: 'c1', ts: 300 },
      { id: 'c2', ts: 200 },
      { id: 'c3', ts: 100 },
      { id: 'c4', ts: 50 },
    ]
    const sorted = sortWithPinned(items, (x) => x.id, new Set(['c4', 'c2']))
    expect(sorted.map((x) => x.id)).toEqual(['c2', 'c4', 'c1', 'c3'])
  })

  it('tracks manualUnread per identity and clears it on clearManualUnread and clearOwner', () => {
    const s = useConversationPrefsStore.getState()
    s.setManualUnread('ownerA', 'chat1', true)
    s.toggleManualUnread('ownerA', 'group1')

    expect(useConversationPrefsStore.getState().isManualUnread('ownerA', 'chat1')).toBe(true)
    expect(useConversationPrefsStore.getState().isManualUnread('ownerA', 'group1')).toBe(true)
    expect(useConversationPrefsStore.getState().isManualUnread('ownerB', 'chat1')).toBe(false)

    useConversationPrefsStore.getState().clearManualUnread('ownerA', 'chat1')
    expect(useConversationPrefsStore.getState().isManualUnread('ownerA', 'chat1')).toBe(false)

    useConversationPrefsStore.getState().clearOwner('ownerA')
    expect(useConversationPrefsStore.getState().isManualUnread('ownerA', 'group1')).toBe(false)
  })

  it('tracks archived conversations per identity and clears them on clearOwner', () => {
    const s = useConversationPrefsStore.getState()
    s.toggleArchive('ownerA', 'chat1')
    s.setArchived('ownerA', 'group1', true)

    expect(useConversationPrefsStore.getState().isArchived('ownerA', 'chat1')).toBe(true)
    expect(useConversationPrefsStore.getState().isArchived('ownerA', 'group1')).toBe(true)
    expect(useConversationPrefsStore.getState().isArchived('ownerB', 'chat1')).toBe(false)

    useConversationPrefsStore.getState().setArchived('ownerA', 'chat1', false)
    expect(useConversationPrefsStore.getState().isArchived('ownerA', 'chat1')).toBe(false)

    useConversationPrefsStore.getState().clearOwner('ownerA')
    expect(useConversationPrefsStore.getState().isArchived('ownerA', 'group1')).toBe(false)
  })
})
