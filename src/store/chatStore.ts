import { create } from 'zustand'
import { cacheMessages } from '../lib/chat/messageCache'
import { conversationActivityAt, mergeConversationsWithCalls } from '../lib/calls/callConversations'
import type { CallRecord } from '../lib/calls/callHistory'
import type { DecryptedMessage, Conversation } from '../types/nostr'

interface ChatStore {
  conversations: Conversation[]
  activeConversation: string | null
  messages: Record<string, DecryptedMessage[]>

  setActiveConversation: (pubkey: string) => void
  clearActiveConversation: () => void
  addMessage: (msg: DecryptedMessage) => void
  addMessages: (msgs: DecryptedMessage[]) => void
  updateMessage: (msg: DecryptedMessage) => void
  upsertConversation: (msg: DecryptedMessage) => void
  setConversations: (convs: Conversation[]) => void
  syncCalls: (
    calls: readonly CallRecord[],
    opts: {
      readAtByPeer: Readonly<Record<string, number>>
      lastOwnMessageAtByPeer?: Readonly<Record<string, number>>
    },
  ) => void
  markConversationRead: (pubkey: string) => void
  removeMessage: (id: string) => void
  deleteConversation: (pubkey: string) => void
}

export const useChatStore = create<ChatStore>((set) => ({
  conversations: [],
  activeConversation: null,
  messages: {},

  setActiveConversation: (pubkey) => set({ activeConversation: pubkey }),

  clearActiveConversation: () => set({ activeConversation: null }),

  addMessage: (msg) => set((state) => {
    const key = msg.conversationId
    const existing = state.messages[key] ?? []
    if (existing.some(m => m.id === msg.id)) return state
    const updated = [...existing, msg].sort((a, b) => a.createdAt - b.createdAt)
    return { messages: cacheMessages(state.messages,key,updated,state.activeConversation) }
  }),

  addMessages: (msgs) => set((state) => {
    const changed = new Map<string, { rows: DecryptedMessage[]; ids: Set<string> }>()
    for (const msg of msgs) {
      const key = msg.conversationId
      let bucket = changed.get(key)
      if (!bucket) {
        const existing = state.messages[key] ?? []
        bucket = { rows: [...existing], ids: new Set(existing.map(m => m.id)) }
        changed.set(key, bucket)
      }
      if (bucket.ids.has(msg.id)) continue
      bucket.ids.add(msg.id)
      bucket.rows.push(msg)
    }
    let messages = state.messages
    for (const [key, bucket] of changed) {
      if (bucket.rows.length === (state.messages[key]?.length ?? 0)) continue
      messages=cacheMessages(messages,key,bucket.rows,state.activeConversation)
    }
    return messages === state.messages ? state : { messages }
  }),

  updateMessage: (msg) => set((state) => {
    const key = msg.conversationId
    const existing = state.messages[key] ?? []
    const updated = existing.map(m => m.id === msg.id ? msg : m)
    return { messages: cacheMessages(state.messages,key,updated,state.activeConversation) }
  }),

  upsertConversation: (msg) => set((state) => {
    const existing = state.conversations.find(
      c => c.contactPubkey === msg.conversationId
    )
    const currentActive = state.activeConversation

    // FIX S32: non retrocedere lastMessage se arriva un messaggio con createdAt minore.
    // Con NIP-17 i messaggi storici possono arrivare fuori ordine, usiamo sempre
    // il messaggio con il createdAt più alto come lastMessage.
    const currentLastTs = existing?.lastMessage?.createdAt ?? 0
    const newLastMessage = msg.createdAt >= currentLastTs
      ? msg
      : existing!.lastMessage!

    // Badge non letti col principio "ultimo inviato" (coerente col separatore in chat):
    // - hai INVIATO (anche self-copy da un altro device) → hai letto tutto → azzera.
    // - RICEVUTO con la chat aperta → non incrementare (lo stai leggendo).
    // - RICEVUTO con la chat non attiva → +1. (La ri-consegna dei relay è già
    //   deduplicata a monte da getMessageById, quindi niente doppio conteggio.)
    const prevMsgUnread =
      existing?.unreadMessageCount ??
      Math.max(0, (existing?.unreadCount ?? 0) - (existing?.unreadCallCount ?? 0))
    const unreadMessageCount = msg.isOwn
      ? 0
      : currentActive === msg.conversationId
        ? prevMsgUnread
        : prevMsgUnread + 1
    const unreadCallCount =
      msg.isOwn || currentActive === msg.conversationId
        ? 0
        : (existing?.unreadCallCount ?? 0)

    const upserted: Conversation = {
      contactPubkey: msg.conversationId,
      lastMessage: newLastMessage,
      lastCall: existing?.lastCall,
      unreadMessageCount,
      unreadCallCount,
      unreadCount: unreadMessageCount + unreadCallCount,
      hasOwnMessage: Boolean(existing?.hasOwnMessage || msg.isOwn),
      hasOwnCall: existing?.hasOwnCall,
    }

    const updatedConvs = existing
      ? state.conversations.map(c =>
          c.contactPubkey === msg.conversationId ? upserted : c
        )
      : [upserted, ...state.conversations]

    updatedConvs.sort((a, b) => conversationActivityAt(b) - conversationActivityAt(a))

    return { conversations: updatedConvs }
  }),

  setConversations: (convs) => {
    const normalized = convs.map((c) => {
      const unreadCallCount = c.unreadCallCount ?? 0
      const unreadMessageCount = c.unreadMessageCount ?? Math.max(0, c.unreadCount - unreadCallCount)
      return {
        ...c,
        unreadMessageCount,
        unreadCallCount,
        unreadCount: unreadMessageCount + unreadCallCount,
      }
    })
    normalized.sort((a, b) => conversationActivityAt(b) - conversationActivityAt(a))
    set({ conversations: normalized })
  },

  syncCalls: (calls, opts) => set((state) => ({
    conversations: mergeConversationsWithCalls(state.conversations, calls, {
      ...opts,
      activePeer: state.activeConversation,
    }),
  })),

  markConversationRead: (pubkey) => set((state) => ({
    conversations: state.conversations.map(c =>
      c.contactPubkey === pubkey
        ? { ...c, unreadCount: 0, unreadMessageCount: 0, unreadCallCount: 0 }
        : c
    )
  })),

  removeMessage: (id) => set((state) => {
    const newMessages: Record<string, DecryptedMessage[]> = {}
    for (const [key, msgs] of Object.entries(state.messages)) {
      newMessages[key] = msgs.filter(m => m.id !== id)
    }
    // Se il messaggio rimosso era l'anteprima di una conversazione (es. "elimina per
    // tutti"), ricalcola lastMessage dall'ultimo rimasto, così il testo eliminato non
    // resta visibile nell'anteprima in sidebar. I messaggi sono già ordinati per createdAt.
    const conversations = state.conversations
      .map(c => {
        if (c.lastMessage?.id !== id) return c
        const remaining = newMessages[c.contactPubkey] ?? []
        return { ...c, lastMessage: remaining.length ? remaining[remaining.length - 1] : undefined }
      })
      .sort((a, b) => conversationActivityAt(b) - conversationActivityAt(a))
    return { messages: newMessages, conversations }
  }),

  deleteConversation: (pubkey) => set((state) => {
    const { [pubkey]: _, ...restMessages } = state.messages
    return {
      conversations: state.conversations.filter(c => c.contactPubkey !== pubkey),
      messages: restMessages,
      activeConversation: state.activeConversation === pubkey ? null : state.activeConversation,
    }
  }),
}))
