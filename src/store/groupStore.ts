import { create } from 'zustand'
import { cacheMessages } from '../lib/chat/messageCache'
import type { Group, GroupKey, DecryptedMessage, PendingGroupInvite } from '../types/nostr'

interface JoinRequest {
  pubkey: string
  requestedAt: number
}

interface GroupStore {
  groups: Group[]
  activeGroup: string | null
  groupMessages: Record<string, DecryptedMessage[]>
  groupKeys: Record<string, GroupKey>   // groupId → chiave corrente (Tipo B)
  joinRequests: Record<string, JoinRequest[]>  // groupId → richieste in attesa
  pendingGroupInvites: PendingGroupInvite[]    // inviti Tipo B in attesa di consenso (lato invitato)

  setGroups: (groups: Group[]) => void
  setActiveGroup: (groupId: string | null) => void
  addGroup: (group: Group) => void
  updateGroup: (update: Partial<Group> & { groupId: string }) => void
  deleteGroup: (groupId: string) => void

  setGroupMessages: (groupId: string, msgs: DecryptedMessage[]) => void
  addGroupMessage: (msg: DecryptedMessage) => void
  updateGroupMessage: (msg: DecryptedMessage) => void
  removeGroupMessage: (id: string) => void

  // Aggiorna contatori e lastMessageAt nel record del gruppo
  upsertGroupConversation: (msg: DecryptedMessage) => void
  markGroupRead: (groupId: string) => void

  setGroupKey: (key: GroupKey) => void
  getGroupKey: (groupId: string) => GroupKey | undefined

  addJoinRequest: (groupId: string, pubkey: string, requestedAt: number) => void
  removeJoinRequest: (groupId: string, pubkey: string) => void

  setPendingGroupInvites: (invites: PendingGroupInvite[]) => void
  addPendingGroupInvite: (invite: PendingGroupInvite) => void
  removePendingGroupInvite: (groupId: string, senderPubkey: string) => void
  removePendingGroupInvitesForGroup: (groupId: string) => void
}

export const useGroupStore = create<GroupStore>((set, get) => ({
  groups: [],
  activeGroup: null,
  groupMessages: {},
  groupKeys: {},
  joinRequests: {},
  pendingGroupInvites: [],

  setGroups: (groups) => set({ groups }),

  setActiveGroup: (groupId) => set({ activeGroup: groupId }),

  addGroup: (group) => set((state) => {
    if (state.groups.some(g => g.groupId === group.groupId)) return state
    return { groups: [...state.groups, group].sort((a, b) => b.lastMessageAt - a.lastMessageAt) }
  }),

  updateGroup: (update) => set((state) => ({
    groups: state.groups
      .map(g => g.groupId === update.groupId ? { ...g, ...update } : g)
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
  })),

  deleteGroup: (groupId) => set((state) => {
    const { [groupId]: _, ...restMessages } = state.groupMessages
    const { [groupId]: __, ...restKeys } = state.groupKeys
    const { [groupId]: ___, ...restJoin } = state.joinRequests
    return {
      groups: state.groups.filter(g => g.groupId !== groupId),
      groupMessages: restMessages,
      groupKeys: restKeys,
      joinRequests: restJoin,
      activeGroup: state.activeGroup === groupId ? null : state.activeGroup
    }
  }),

  setGroupMessages: (groupId, msgs) => set((state) => ({
    groupMessages: cacheMessages(state.groupMessages,groupId,msgs,state.activeGroup)
  })),

  addGroupMessage: (msg) => set((state) => {
    const groupId = msg.groupId ?? msg.conversationId
    const existing = state.groupMessages[groupId] ?? []
    if (existing.some(m => m.id === msg.id)) return state
    const updated = [...existing, msg].sort((a, b) => a.createdAt - b.createdAt)
    return { groupMessages: cacheMessages(state.groupMessages,groupId,updated,state.activeGroup) }
  }),

  updateGroupMessage: (msg) => set((state) => {
    const groupId = msg.groupId ?? msg.conversationId
    const existing = state.groupMessages[groupId] ?? []
    const updated = existing.map(m => m.id === msg.id ? msg : m)
    return { groupMessages: cacheMessages(state.groupMessages,groupId,updated,state.activeGroup) }
  }),

  // Rimuove un messaggio di gruppo per id (elimina-per-tutti / effimeri scaduti).
  // Cerca in tutti i gruppi: chi elimina non sempre conosce il groupId a monte.
  removeGroupMessage: (id) => set((state) => {
    const entry = Object.entries(state.groupMessages).find(([, msgs]) => msgs.some(m => m.id === id))
    if (!entry) return state
    const [gid, msgs] = entry
    return { groupMessages: { ...state.groupMessages, [gid]: msgs.filter(m => m.id !== id) } }
  }),

  upsertGroupConversation: (msg) => set((state) => {
    const groupId = msg.groupId ?? msg.conversationId
    const existing = state.groups.find(g => g.groupId === groupId)
    if (!existing) return state
    const isActive = state.activeGroup === groupId
    const newLastAt = Math.max(existing.lastMessageAt, msg.createdAt)
    // Coerente con chatStore DM: un proprio messaggio recente (anche da un altro
    // dispositivo) implica che il gruppo è stato letto fino a lì → azzera unread.
    const newUnread = msg.isOwn && msg.createdAt >= existing.lastMessageAt
      ? 0
      : (!msg.isOwn && !isActive)
        ? existing.unreadCount + 1
        : existing.unreadCount
    const updated = { ...existing, lastMessageAt: newLastAt, unreadCount: newUnread }
    return {
      groups: state.groups
        .map(g => g.groupId === groupId ? updated : g)
        .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
    }
  }),

  markGroupRead: (groupId) => set((state) => ({
    groups: state.groups.map(g =>
      g.groupId === groupId ? { ...g, unreadCount: 0 } : g
    )
  })),

  setGroupKey: (key) => set((state) => {
    const existing = state.groupKeys[key.groupId]
    if (existing && existing.keyVersion >= key.keyVersion) return state
    return { groupKeys: { ...state.groupKeys, [key.groupId]: key } }
  }),

  getGroupKey: (groupId) => get().groupKeys[groupId],

  addJoinRequest: (groupId, pubkey, requestedAt) => set((state) => {
    const existing = state.joinRequests[groupId] ?? []
    if (existing.some(r => r.pubkey === pubkey)) return state
    return { joinRequests: { ...state.joinRequests, [groupId]: [...existing, { pubkey, requestedAt }] } }
  }),

  removeJoinRequest: (groupId, pubkey) => set((state) => {
    const existing = state.joinRequests[groupId] ?? []
    return { joinRequests: { ...state.joinRequests, [groupId]: existing.filter(r => r.pubkey !== pubkey) } }
  }),

  setPendingGroupInvites: (invites) => set({ pendingGroupInvites: invites }),

  // Dedup per coppia [groupId+senderPubkey] (stessa primary key di Dexie): un
  // re-invio dello stesso mittente aggiorna l'invito invece di duplicarlo.
  addPendingGroupInvite: (invite) => set((state) => {
    const others = state.pendingGroupInvites.filter(
      i => !(i.groupId === invite.groupId && i.senderPubkey === invite.senderPubkey)
    )
    return { pendingGroupInvites: [...others, invite] }
  }),

  removePendingGroupInvite: (groupId, senderPubkey) => set((state) => ({
    pendingGroupInvites: state.pendingGroupInvites.filter(
      i => !(i.groupId === groupId && i.senderPubkey === senderPubkey)
    )
  })),

  removePendingGroupInvitesForGroup: (groupId) => set((state) => ({
    pendingGroupInvites: state.pendingGroupInvites.filter(i => i.groupId !== groupId)
  })),
}))
