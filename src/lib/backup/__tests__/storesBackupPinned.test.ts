import { beforeEach, describe, expect, it } from 'vitest'
import { dumpCanonicalStores, mergeCanonicalStores } from '../storesBackup'
import { usePinnedMessagesStore } from '../../../store/pinnedMessagesStore'

const OWNER = 'a'.repeat(64)
const PEER = 'b'.repeat(64)

describe('storesBackup pinned_messages roundtrip', () => {
  beforeEach(() => {
    usePinnedMessagesStore.getState().clearOwner(OWNER)
  })

  it('dumps and merges active pins and unpin tombstones with LWW ordering', () => {
    const store = usePinnedMessagesStore.getState()
    store.applyPin(OWNER, PEER, 'msg-1', true, 100, OWNER)
    store.applyPin(OWNER, PEER, 'msg-2', false, 150, PEER)

    const dump = dumpCanonicalStores(OWNER)
    expect(dump.pinned_messages).toHaveLength(2)
    expect(dump.pinned_messages).toEqual(
      expect.arrayContaining([
        { conversationId: PEER, targetId: 'msg-1', pinned: true, updatedAt: 100, pinnedBy: OWNER },
        { conversationId: PEER, targetId: 'msg-2', pinned: false, updatedAt: 150, pinnedBy: PEER },
      ]),
    )

    usePinnedMessagesStore.getState().clearOwner(OWNER)
    mergeCanonicalStores(OWNER, {
      messages: [],
      groups: [],
      group_members: [],
      group_keys: [],
      pinned_messages: [
        ...(dump.pinned_messages ?? []),
        // Stale pin replay must not resurrect unpinned msg-2
        { conversationId: PEER, targetId: 'msg-2', pinned: true, updatedAt: 120, pinnedBy: OWNER },
      ],
    })

    expect(usePinnedMessagesStore.getState().getEntry(OWNER, PEER, 'msg-1')).toEqual({
      targetId: 'msg-1',
      pinned: true,
      updatedAt: 100,
      pinnedBy: OWNER,
    })
    expect(usePinnedMessagesStore.getState().getEntry(OWNER, PEER, 'msg-2')).toEqual({
      targetId: 'msg-2',
      pinned: false,
      updatedAt: 150,
      pinnedBy: PEER,
    })
  })
})
