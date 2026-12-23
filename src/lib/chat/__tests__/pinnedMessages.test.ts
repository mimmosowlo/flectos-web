import { describe, expect, it, beforeEach } from 'vitest'
import {
  MAX_PINNED_PER_CONVERSATION,
  MAX_STORED_PINS_PER_CONVERSATION,
  activePinnedRecords,
  nextPinTimestamp,
  pruneConversationPins,
  shouldApplyPinUpdate,
  type PinRecord,
} from '../pinPolicy'
import { encodeGroupControl, encodePinControl, parseGroupControl } from '../../nostr/nip17Group'
import { usePinnedMessagesStore } from '../../../store/pinnedMessagesStore'

describe('pin wire format (__flectosCtrl)', () => {
  it('round-trips pin and unpin envelopes and preserves reaction/delete', () => {
    const pinnedJson = encodePinControl('abc123', true)
    expect(JSON.parse(pinnedJson)).toEqual({
      __flectosCtrl: 1,
      ctrl: 'pin',
      target: 'abc123',
      pinned: true,
    })
    expect(parseGroupControl(pinnedJson)).toEqual({
      ctrl: 'pin',
      target: 'abc123',
      pinned: true,
    })

    const unpinnedJson = encodePinControl('abc123', false)
    expect(parseGroupControl(unpinnedJson)).toEqual({
      ctrl: 'pin',
      target: 'abc123',
      pinned: false,
    })

    expect(parseGroupControl(encodeGroupControl('reaction', 'm1', '👍'))).toEqual({
      ctrl: 'reaction',
      target: 'm1',
      emoji: '👍',
    })
    expect(parseGroupControl(encodeGroupControl('delete', 'm1'))).toEqual({
      ctrl: 'delete',
      target: 'm1',
      emoji: undefined,
    })
  })

  it('rejects malformed pin payloads', () => {
    expect(parseGroupControl('{"__flectosCtrl":1,"ctrl":"pin","target":"","pinned":true}')).toBeNull()
    expect(parseGroupControl('{"__flectosCtrl":1,"ctrl":"pin","target":"ok","pinned":"yes"}')).toBeNull()
    expect(
      parseGroupControl(
        JSON.stringify({ __flectosCtrl: 1, ctrl: 'pin', target: 'x'.repeat(129), pinned: true }),
      ),
    ).toBeNull()
    expect(parseGroupControl('hello world')).toBeNull()
  })
})

describe('pinPolicy LWW convergence', () => {
  const active: PinRecord = { targetId: 'm1', pinned: true, updatedAt: 100, pinnedBy: 'a' }
  const unpinned: PinRecord = { targetId: 'm1', pinned: false, updatedAt: 105, pinnedBy: 'b' }

  it('applies newer updates and rejects stale replays', () => {
    expect(shouldApplyPinUpdate(undefined, { pinned: true, updatedAt: 10 })).toBe(true)
    expect(shouldApplyPinUpdate(undefined, { pinned: true, updatedAt: 0 })).toBe(false)
    expect(shouldApplyPinUpdate(active, { pinned: false, updatedAt: 99 })).toBe(false)
    expect(shouldApplyPinUpdate(active, { pinned: false, updatedAt: 101 })).toBe(true)
    // Unpin tombstone prevents an older pin replay from resurrecting the pin.
    expect(shouldApplyPinUpdate(unpinned, { pinned: true, updatedAt: 100 })).toBe(false)
    expect(shouldApplyPinUpdate(unpinned, { pinned: true, updatedAt: 106 })).toBe(true)
  })

  it('breaks equal-timestamp ties in favor of unpin', () => {
    expect(shouldApplyPinUpdate(active, { pinned: false, updatedAt: 100 })).toBe(true)
    expect(shouldApplyPinUpdate(active, { pinned: true, updatedAt: 100 })).toBe(false)
    expect(shouldApplyPinUpdate(unpinned, { pinned: true, updatedAt: 105 })).toBe(false)
    expect(shouldApplyPinUpdate(unpinned, { pinned: false, updatedAt: 105 })).toBe(false)
  })

  it('generates monotonic timestamps for rapid same-second toggles', () => {
    expect(nextPinTimestamp(undefined, 1000)).toBe(1000)
    expect(nextPinTimestamp({ targetId: 'm1', pinned: true, updatedAt: 1000, pinnedBy: 'a' }, 1000)).toBe(1001)
    expect(nextPinTimestamp({ targetId: 'm1', pinned: false, updatedAt: 1005, pinnedBy: 'a' }, 1000)).toBe(1006)
  })

  it('caps active pins and bounds total stored tombstones', () => {
    const entries: Record<string, PinRecord> = {}
    for (let i = 0; i < 14; i++) {
      entries[`active-${i}`] = { targetId: `active-${i}`, pinned: true, updatedAt: 100 + i, pinnedBy: 'a' }
    }
    for (let i = 0; i < 55; i++) {
      entries[`tomb-${i}`] = { targetId: `tomb-${i}`, pinned: false, updatedAt: 200 + i, pinnedBy: 'a' }
    }
    const pruned = pruneConversationPins(entries)
    const activeList = activePinnedRecords(pruned)
    expect(activeList).toHaveLength(MAX_PINNED_PER_CONVERSATION)
    expect(activeList[0].targetId).toBe('active-13')
    expect(Object.keys(pruned)).toHaveLength(MAX_STORED_PINS_PER_CONVERSATION)
  })
})

describe('usePinnedMessagesStore', () => {
  const ownerA = 'a'.repeat(64)
  const ownerB = 'b'.repeat(64)
  const conv1 = 'c'.repeat(64)
  const conv2 = 'd'.repeat(64)

  beforeEach(() => {
    usePinnedMessagesStore.setState({ pins: {} })
  })

  it('isolates state per owner and conversation and supports clearConversation', () => {
    const s = usePinnedMessagesStore.getState()
    s.applyPin(ownerA, conv1, 'msg-1', true, 100, ownerA)
    s.applyPin(ownerA, conv2, 'msg-2', true, 101, ownerA)
    s.applyPin(ownerB, conv1, 'msg-3', true, 102, ownerB)

    // Replay of older pin after unpin must not resurrect msg-1.
    s.applyPin(ownerA, conv1, 'msg-1', false, 105, ownerA)
    s.applyPin(ownerA, conv1, 'msg-1', true, 100, ownerA)
    expect(usePinnedMessagesStore.getState().getEntry(ownerA, conv1, 'msg-1')?.pinned).toBe(false)

    expect(usePinnedMessagesStore.getState().getEntry(ownerA, conv2, 'msg-2')?.pinned).toBe(true)
    expect(usePinnedMessagesStore.getState().getEntry(ownerB, conv1, 'msg-3')?.pinned).toBe(true)

    usePinnedMessagesStore.getState().clearConversation(ownerA, conv1)
    expect(usePinnedMessagesStore.getState().getEntry(ownerA, conv1, 'msg-1')).toBeUndefined()
    expect(usePinnedMessagesStore.getState().getEntry(ownerA, conv2, 'msg-2')?.pinned).toBe(true)
    expect(usePinnedMessagesStore.getState().getEntry(ownerB, conv1, 'msg-3')?.pinned).toBe(true)
  })
})
