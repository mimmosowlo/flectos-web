import type { Conversation } from '../../types/nostr'

export interface MessageRequestParams {
  contactPubkey: string
  myPubkey: string | null
  savedContacts: ReadonlySet<string>
  nicknames: Readonly<Record<string, string>>
  hasOwnMessage: boolean
  hasIncomingMessage?: boolean
}

export function isMessageRequest({
  contactPubkey,
  myPubkey,
  savedContacts,
  nicknames,
  hasOwnMessage,
  hasIncomingMessage = true,
}: MessageRequestParams): boolean {
  if (!contactPubkey) return false
  if (myPubkey && contactPubkey === myPubkey) return false
  if (hasOwnMessage) return false
  if (hasIncomingMessage === false) return false
  if (savedContacts.has(contactPubkey)) return false
  if ((nicknames[contactPubkey]?.trim().length ?? 0) > 0) return false
  return true
}

export function partitionConversations(
  conversations: readonly Conversation[],
  params: {
    myPubkey: string | null
    savedContacts: ReadonlySet<string>
    nicknames: Readonly<Record<string, string>>
  },
): { accepted: Conversation[]; requests: Conversation[] } {
  const accepted: Conversation[] = []
  const requests: Conversation[] = []
  for (const conv of conversations) {
    const req = isMessageRequest({
      contactPubkey: conv.contactPubkey,
      myPubkey: params.myPubkey,
      savedContacts: params.savedContacts,
      nicknames: params.nicknames,
      hasOwnMessage: Boolean(conv.hasOwnMessage || conv.lastMessage?.isOwn || conv.hasOwnCall),
      hasIncomingMessage: Boolean(conv.lastMessage || conv.lastCall),
    })
    if (req) requests.push(conv)
    else accepted.push(conv)
  }
  return { accepted, requests }
}
