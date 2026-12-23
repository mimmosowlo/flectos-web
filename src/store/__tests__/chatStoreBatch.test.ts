import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '../chatStore'
import type { DecryptedMessage } from '../../types/nostr'

const msg = (id: string, createdAt: number, conversationId = 'peer'): DecryptedMessage =>
  ({ id, createdAt, conversationId, senderPubkey: 'sender', isOwn: false, content: id })
beforeEach(() => useChatStore.setState({ messages: {}, conversations: [], activeConversation: null }))
afterEach(() => vi.restoreAllMocks())

describe('history batch merge', () => {
  it('publishes one update for 5000 rows and preserves dedup, order and existing live content', () => {
    const live = { ...msg('live', 4999), content: 'newer local content' }
    useChatStore.getState().addMessage(live)
    const subscriber = vi.fn(), stop = useChatStore.subscribe(subscriber)
    const rows = Array.from({ length: 5000 }, (_, i) => msg(String(i), 5000 - i))
    useChatStore.getState().addMessages([...rows, { ...live, content: 'old database content' }, rows[0]])
    stop()
    const stored = useChatStore.getState().messages.peer
    expect(subscriber).toHaveBeenCalledTimes(1)
    expect(stored).toHaveLength(200)
    expect(stored.find(m => m.id === 'live')).toBe(live)
    expect(stored.map(m => m.createdAt)).toEqual([...stored.map(m => m.createdAt)].sort((a, b) => a - b))
  })
  it('keeps tie ordering and other conversations stable; repeated batches do not publish updates', () => {
    const old = msg('first', 1), other = msg('other', 1, 'other')
    useChatStore.getState().addMessage(old)
    useChatStore.getState().addMessage(other)
    const otherRows = useChatStore.getState().messages.other
    useChatStore.getState().addMessages([msg('last', 1), msg('middle', 0)])
    expect(useChatStore.getState().messages.peer.map(m => m.id)).toEqual(['middle', 'first', 'last'])
    expect(useChatStore.getState().messages.other).toBe(otherRows)
    const subscriber = vi.fn(), stop = useChatStore.subscribe(subscriber)
    useChatStore.getState().addMessages([old, old])
    useChatStore.getState().addMessages([])
    stop()
    expect(subscriber).not.toHaveBeenCalled()
  })
})
