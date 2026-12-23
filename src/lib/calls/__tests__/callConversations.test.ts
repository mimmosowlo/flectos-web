import { beforeEach, describe, expect, it } from 'vitest'
import {
  conversationActivityAt,
  countUnreadCallsTab,
  mergeConversationsWithCalls,
  shouldShowCallPreview,
} from '../callConversations'
import { partitionConversations } from '../../chat/messageRequests'
import { useChatStore } from '../../../store/chatStore'
import type { CallRecord } from '../callHistory'
import type { Conversation, DecryptedMessage } from '../../../types/nostr'

const ALICE = 'a'.repeat(64)
const BOB = 'b'.repeat(64)
const CHARLIE = 'c'.repeat(64)
const ME = 'f'.repeat(64)

function msg(peer: string, createdAt: number, isOwn = false, id = `m-${peer}-${createdAt}`): DecryptedMessage {
  return {
    id,
    conversationId: peer,
    senderPubkey: isOwn ? ME : peer,
    content: 'ciao',
    createdAt,
    isOwn,
  }
}

function call(
  callId: string,
  peer: string,
  startedAt: number,
  opts: Partial<Pick<CallRecord, 'direction' | 'outcome' | 'media' | 'durationSec'>> = {},
): CallRecord {
  return {
    callId,
    conversationId: peer,
    peerPubkey: peer,
    direction: opts.direction ?? 'in',
    outcome: opts.outcome ?? 'missed',
    media: opts.media ?? 'voice',
    startedAt,
    durationSec: opts.durationSec ?? 0,
    relayUsed: false,
  }
}

describe('callConversations', () => {
  beforeEach(() => {
    useChatStore.setState({ conversations: [], activeConversation: null, messages: {} })
  })

  it('promuove in cima una chat vecchia quando arriva una chiamata più recente', () => {
    const convs: Conversation[] = [
      { contactPubkey: ALICE, lastMessage: msg(ALICE, 100), unreadCount: 0, hasOwnMessage: true },
      { contactPubkey: BOB, lastMessage: msg(BOB, 200), unreadCount: 0, hasOwnMessage: true },
    ]
    const calls = [call('c1', ALICE, 300)]
    const merged = mergeConversationsWithCalls(convs, calls, { readAtByPeer: {} })
    expect(merged.map((c) => c.contactPubkey)).toEqual([ALICE, BOB])
    expect(shouldShowCallPreview(merged[0])).toBe(true)
    expect(shouldShowCallPreview(merged[1])).toBe(false)
    expect(conversationActivityAt(merged[0])).toBe(300)
    expect(merged[0].unreadCount).toBe(1)
    expect(merged[0].unreadMessageCount).toBe(0)
    expect(merged[0].unreadCallCount).toBe(1)
  })

  it('mantiene anteprima messaggio se il messaggio è più recente della chiamata', () => {
    const convs: Conversation[] = [
      { contactPubkey: ALICE, lastMessage: msg(ALICE, 500), unreadCount: 2, hasOwnMessage: false },
    ]
    const calls = [call('c1', ALICE, 400)]
    const merged = mergeConversationsWithCalls(convs, calls, { readAtByPeer: {} })
    expect(shouldShowCallPreview(merged[0])).toBe(false)
    expect(conversationActivityAt(merged[0])).toBe(500)
    expect(merged[0].unreadMessageCount).toBe(2)
    expect(merged[0].unreadCallCount).toBe(1)
    expect(merged[0].unreadCount).toBe(3)
  })

  it('gestisce conversazioni solo-chiamate e classificazione Richieste', () => {
    const calls = [
      call('c-in', ALICE, 150, { direction: 'in', outcome: 'missed' }),
      call('c-out', BOB, 250, { direction: 'out', outcome: 'cancelled' }),
      call('c-ans', CHARLIE, 350, { direction: 'in', outcome: 'answered', durationSec: 30 }),
    ]
    const merged = mergeConversationsWithCalls([], calls, { readAtByPeer: {} })
    expect(merged.map((c) => c.contactPubkey)).toEqual([CHARLIE, BOB, ALICE])

    const parts = partitionConversations(merged, {
      myPubkey: ME,
      savedContacts: new Set(),
      nicknames: {},
    })
    expect(parts.accepted.map((c) => c.contactPubkey)).toEqual([CHARLIE, BOB])
    expect(parts.requests.map((c) => c.contactPubkey)).toEqual([ALICE])
  })

  it('azzera il badge delle chiamate perse con readAt, messaggio inviato, chiamata gestita o chat attiva', () => {
    const calls = [
      call('c1', ALICE, 100),
      call('c2', BOB, 200),
      call('c3', CHARLIE, 300),
      call('c4', CHARLIE, 350, { direction: 'out', outcome: 'cancelled' }),
    ]
    const merged = mergeConversationsWithCalls([], calls, {
      readAtByPeer: { [ALICE]: 100 },
      lastOwnMessageAtByPeer: { [BOB]: 250 },
    })
    const byPeer = Object.fromEntries(merged.map((c) => [c.contactPubkey, c]))
    expect(byPeer[ALICE].unreadCallCount).toBe(0)
    expect(byPeer[BOB].unreadCallCount).toBe(0)
    expect(byPeer[CHARLIE].unreadCallCount).toBe(0)

    const activeMerged = mergeConversationsWithCalls([], [call('c5', ALICE, 500)], {
      readAtByPeer: {},
      activePeer: ALICE,
    })
    expect(activeMerged[0].unreadCallCount).toBe(0)
  })

  it('countUnreadCallsTab rispetta callsTabSeenAt, readAt, lastOwnMessageAt, chiamate gestite e blocchi', () => {
    const calls = [
      call('c1', ALICE, 100),
      call('c2', ALICE, 200),
      call('c3', BOB, 250),
      call('c4', CHARLIE, 300),
      call('c5', CHARLIE, 350, { direction: 'in', outcome: 'declined' }),
      call('c6', BOB, 400, { direction: 'out', outcome: 'missed' }),
    ]
    expect(
      countUnreadCallsTab(calls, {
        callsTabSeenAt: 150,
        readAtByPeer: {},
        lastOwnMessageAtByPeer: {},
        blocked: [BOB],
      }),
    ).toBe(1) // solo c2 (c1 <= seenAt, c3 bloccato, c4 <= c5 declined, c6 outgoing)

    expect(
      countUnreadCallsTab(calls, {
        callsTabSeenAt: 0,
        readAtByPeer: { [ALICE]: 200 },
        lastOwnMessageAtByPeer: { [BOB]: 260 },
        blocked: [],
      }),
    ).toBe(0)
  })

  it('useChatStore syncCalls + upsertConversation + markConversationRead mantengono contatori coerenti', () => {
    const store = useChatStore.getState()
    store.setConversations([
      { contactPubkey: ALICE, lastMessage: msg(ALICE, 100), unreadCount: 1, hasOwnMessage: false },
      { contactPubkey: BOB, lastMessage: msg(BOB, 200), unreadCount: 0, hasOwnMessage: true },
    ])
    useChatStore.getState().syncCalls([call('c1', ALICE, 300)], { readAtByPeer: {} })
    let alice = useChatStore.getState().conversations.find((c) => c.contactPubkey === ALICE)!
    expect(useChatStore.getState().conversations[0].contactPubkey).toBe(ALICE)
    expect(alice.unreadMessageCount).toBe(1)
    expect(alice.unreadCallCount).toBe(1)
    expect(alice.unreadCount).toBe(2)

    // Un messaggio ricevuto non cancella le chiamate perse non lette.
    useChatStore.getState().upsertConversation(msg(ALICE, 310, false, 'm-in'))
    alice = useChatStore.getState().conversations.find((c) => c.contactPubkey === ALICE)!
    expect(alice.unreadMessageCount).toBe(2)
    expect(alice.unreadCallCount).toBe(1)
    expect(alice.unreadCount).toBe(3)

    // Un messaggio inviato azzera tutto.
    useChatStore.getState().upsertConversation(msg(ALICE, 320, true, 'm-out'))
    alice = useChatStore.getState().conversations.find((c) => c.contactPubkey === ALICE)!
    expect(alice.unreadMessageCount).toBe(0)
    expect(alice.unreadCallCount).toBe(0)
    expect(alice.unreadCount).toBe(0)

    // Nuova chiamata persa poi markConversationRead azzera entrambi.
    useChatStore.getState().syncCalls([call('c2', ALICE, 400)], { readAtByPeer: {} })
    expect(useChatStore.getState().conversations.find((c) => c.contactPubkey === ALICE)!.unreadCount).toBe(1)
    useChatStore.getState().markConversationRead(ALICE)
    alice = useChatStore.getState().conversations.find((c) => c.contactPubkey === ALICE)!
    expect(alice.unreadCount).toBe(0)
    expect(alice.unreadMessageCount).toBe(0)
    expect(alice.unreadCallCount).toBe(0)
  })
})
