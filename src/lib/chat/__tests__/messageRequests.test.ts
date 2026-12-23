import { describe, expect, it } from 'vitest'
import { isMessageRequest, partitionConversations } from '../messageRequests'
import type { Conversation, DecryptedMessage } from '../../../types/nostr'

const ME = 'a'.repeat(64)
const ALICE = 'b'.repeat(64)
const BOB = 'c'.repeat(64)
const STRANGER = 'd'.repeat(64)
const STRANGER_2 = 'e'.repeat(64)

function msg(overrides: Partial<DecryptedMessage> & { id: string; conversationId: string }): DecryptedMessage {
  return {
    senderPubkey: overrides.conversationId,
    content: 'ciao',
    createdAt: 1000,
    isOwn: false,
    ...overrides,
  }
}

describe('messageRequests', () => {
  it('treats self-chat as accepted', () => {
    expect(
      isMessageRequest({
        contactPubkey: ME,
        myPubkey: ME,
        savedContacts: new Set(),
        nicknames: {},
        hasOwnMessage: false,
        hasIncomingMessage: true,
      }),
    ).toBe(false)
  })

  it('treats saved contacts as accepted', () => {
    expect(
      isMessageRequest({
        contactPubkey: ALICE,
        myPubkey: ME,
        savedContacts: new Set([ALICE]),
        nicknames: {},
        hasOwnMessage: false,
        hasIncomingMessage: true,
      }),
    ).toBe(false)
  })

  it('treats nicknamed contacts as accepted, but blank nicknames stay requests', () => {
    expect(
      isMessageRequest({
        contactPubkey: ALICE,
        myPubkey: ME,
        savedContacts: new Set(),
        nicknames: { [ALICE]: 'Alice' },
        hasOwnMessage: false,
        hasIncomingMessage: true,
      }),
    ).toBe(false)

    expect(
      isMessageRequest({
        contactPubkey: STRANGER,
        myPubkey: ME,
        savedContacts: new Set(),
        nicknames: { [STRANGER]: '   ' },
        hasOwnMessage: false,
        hasIncomingMessage: true,
      }),
    ).toBe(true)
  })

  it('treats conversations with any own message as accepted', () => {
    expect(
      isMessageRequest({
        contactPubkey: STRANGER,
        myPubkey: ME,
        savedContacts: new Set(),
        nicknames: {},
        hasOwnMessage: true,
        hasIncomingMessage: true,
      }),
    ).toBe(false)
  })

  it('does not treat empty chats without incoming messages as requests', () => {
    expect(
      isMessageRequest({
        contactPubkey: STRANGER,
        myPubkey: ME,
        savedContacts: new Set(),
        nicknames: {},
        hasOwnMessage: false,
        hasIncomingMessage: false,
      }),
    ).toBe(false)
  })

  it('treats unsaved, unnamed, incoming-only DM as a request', () => {
    expect(
      isMessageRequest({
        contactPubkey: STRANGER,
        myPubkey: ME,
        savedContacts: new Set(),
        nicknames: {},
        hasOwnMessage: false,
        hasIncomingMessage: true,
      }),
    ).toBe(true)
  })

  it('partitions conversations preserving order', () => {
    const convs: Conversation[] = [
      { contactPubkey: STRANGER, lastMessage: msg({ id: '1', conversationId: STRANGER }), unreadCount: 1 },
      { contactPubkey: ALICE, lastMessage: msg({ id: '2', conversationId: ALICE }), unreadCount: 0 },
      { contactPubkey: ME, lastMessage: msg({ id: '3', conversationId: ME, isOwn: true }), unreadCount: 0 },
      { contactPubkey: BOB, lastMessage: msg({ id: '4', conversationId: BOB }), unreadCount: 0, hasOwnMessage: true },
      { contactPubkey: STRANGER_2, lastMessage: msg({ id: '5', conversationId: STRANGER_2, isOwn: false }), unreadCount: 2 },
    ]
    const { accepted, requests } = partitionConversations(convs, {
      myPubkey: ME,
      savedContacts: new Set([ALICE]),
      nicknames: {},
    })
    expect(accepted.map((c) => c.contactPubkey)).toEqual([ALICE, ME, BOB])
    expect(requests.map((c) => c.contactPubkey)).toEqual([STRANGER, STRANGER_2])
  })

  it('treats lastMessage.isOwn as accepted even when hasOwnMessage is omitted', () => {
    const convs: Conversation[] = [
      { contactPubkey: STRANGER, lastMessage: msg({ id: '1', conversationId: STRANGER, isOwn: true }), unreadCount: 0 },
    ]
    const { accepted, requests } = partitionConversations(convs, {
      myPubkey: ME,
      savedContacts: new Set(),
      nicknames: {},
    })
    expect(accepted).toHaveLength(1)
    expect(requests).toHaveLength(0)
  })
})
