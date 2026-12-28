import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ownerSlicedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

interface ConversationPrefsState {
  /** Per-identity pinned conversation/group IDs (ownerPubkey -> id[]). */
  pinned: Record<string, string[]>
  /** Per-identity muted conversation/group IDs (ownerPubkey -> id[]). */
  muted: Record<string, string[]>
  /** Per-identity manually verified contact pubkeys (ownerPubkey -> pubkey[]). */
  verified: Record<string, string[]>
  /** Per-identity manually marked-unread conversation/group IDs (ownerPubkey -> id[]). */
  manualUnread: Record<string, string[]>
  /** Per-identity archived conversation/group IDs (ownerPubkey -> id[]). */
  archived: Record<string, string[]>
  /** Per-identity last timestamp (epoch sec) when the Calls tab was viewed. */
  callsTabSeenAt: Record<string, number>
  /** Per-identity per-peer last timestamp (epoch sec) when calls in a chat were seen/read. */
  chatCallsReadAt: Record<string, Record<string, number>>
  togglePin: (owner: string, id: string) => void
  toggleMute: (owner: string, id: string) => void
  toggleVerified: (owner: string, pubkey: string) => void
  toggleManualUnread: (owner: string, id: string) => void
  setManualUnread: (owner: string, id: string, unread: boolean) => void
  clearManualUnread: (owner: string, id: string) => void
  toggleArchive: (owner: string, id: string) => void
  setArchived: (owner: string, id: string, archived: boolean) => void
  markCallsTabSeen: (owner: string, tsSec?: number) => void
  markChatCallsRead: (owner: string, peer: string, tsSec?: number) => void
  isPinned: (owner: string, id: string) => boolean
  isMuted: (owner: string, id: string) => boolean
  isVerified: (owner: string, pubkey: string) => boolean
  isManualUnread: (owner: string, id: string) => boolean
  isArchived: (owner: string, id: string) => boolean
  clearOwner: (owner: string) => void
}

function toggleInMap(map: Record<string, string[]>, owner: string, id: string): Record<string, string[]> {
  const cur = map[owner] ?? []
  const exists = cur.includes(id)
  const next = exists ? cur.filter((x) => x !== id) : [...cur, id]
  return { ...map, [owner]: next }
}

function setInMap(map: Record<string, string[]>, owner: string, id: string, active: boolean): Record<string, string[]> {
  const cur = map[owner] ?? []
  const exists = cur.includes(id)
  if (active === exists) return map
  const next = active ? [...cur, id] : cur.filter((x) => x !== id)
  return { ...map, [owner]: next }
}

/** Stable sort: pinned items stay at the top while preserving relative recency order. */
export function sortWithPinned<T>(
  items: readonly T[],
  getId: (item: T) => string,
  pinnedIds: ReadonlySet<string>,
): T[] {
  if (pinnedIds.size === 0 || items.length <= 1) return [...items]
  const top: T[] = []
  const rest: T[] = []
  for (const item of items) {
    if (pinnedIds.has(getId(item))) top.push(item)
    else rest.push(item)
  }
  return [...top, ...rest]
}

const STORAGE_NAME = 'nostr-conversation-prefs'
const MAP_FIELDS = [
  'pinned',
  'muted',
  'verified',
  'manualUnread',
  'archived',
  'callsTabSeenAt',
  'chatCallsReadAt',
] as const

export const useConversationPrefsStore = create<ConversationPrefsState>()(
  persist(
    (set, get) => ({
      pinned: {},
      muted: {},
      verified: {},
      manualUnread: {},
      archived: {},
      callsTabSeenAt: {},
      chatCallsReadAt: {},
      togglePin: (owner, id) => {
        if (!owner || !id) return
        set((s) => ({ pinned: toggleInMap(s.pinned, owner, id) }))
      },
      toggleMute: (owner, id) => {
        if (!owner || !id) return
        set((s) => ({ muted: toggleInMap(s.muted, owner, id) }))
      },
      toggleVerified: (owner, pubkey) => {
        if (!owner || !pubkey) return
        set((s) => ({ verified: toggleInMap(s.verified, owner, pubkey.toLowerCase()) }))
      },
      toggleManualUnread: (owner, id) => {
        if (!owner || !id) return
        set((s) => ({ manualUnread: toggleInMap(s.manualUnread ?? {}, owner, id) }))
      },
      setManualUnread: (owner, id, unread) => {
        if (!owner || !id) return
        set((s) => ({ manualUnread: setInMap(s.manualUnread ?? {}, owner, id, unread) }))
      },
      clearManualUnread: (owner, id) => {
        if (!owner || !id) return
        set((s) => ({ manualUnread: setInMap(s.manualUnread ?? {}, owner, id, false) }))
      },
      toggleArchive: (owner, id) => {
        if (!owner || !id) return
        set((s) => ({ archived: toggleInMap(s.archived ?? {}, owner, id) }))
      },
      setArchived: (owner, id, archived) => {
        if (!owner || !id) return
        set((s) => ({ archived: setInMap(s.archived ?? {}, owner, id, archived) }))
      },
      markCallsTabSeen: (owner, tsSec) => {
        if (!owner) return
        const ts = Math.floor(tsSec ?? Date.now() / 1000)
        set((s) => {
          const map = s.callsTabSeenAt ?? {}
          const prev = map[owner] ?? 0
          if (ts <= prev) return s
          return { callsTabSeenAt: { ...map, [owner]: ts } }
        })
      },
      markChatCallsRead: (owner, peer, tsSec) => {
        if (!owner || !peer) return
        const key = peer.toLowerCase()
        const ts = Math.floor(tsSec ?? Date.now() / 1000)
        set((s) => {
          const all = s.chatCallsReadAt ?? {}
          const byPeer = all[owner] ?? {}
          const prev = byPeer[key] ?? 0
          if (ts <= prev) return s
          return {
            chatCallsReadAt: {
              ...all,
              [owner]: { ...byPeer, [key]: ts },
            },
          }
        })
      },
      isPinned: (owner, id) => Boolean(owner && get().pinned[owner]?.includes(id)),
      isMuted: (owner, id) => Boolean(owner && get().muted[owner]?.includes(id)),
      isVerified: (owner, pubkey) => Boolean(owner && get().verified[owner]?.includes(pubkey.toLowerCase())),
      isManualUnread: (owner, id) => Boolean(owner && (get().manualUnread ?? {})[owner]?.includes(id)),
      isArchived: (owner, id) => Boolean(owner && (get().archived ?? {})[owner]?.includes(id)),
      clearOwner: (owner) =>
        set((s) => {
          const pinned = { ...s.pinned }
          const muted = { ...s.muted }
          const verified = { ...s.verified }
          const manualUnread = { ...(s.manualUnread ?? {}) }
          const archived = { ...(s.archived ?? {}) }
          const callsTabSeenAt = { ...(s.callsTabSeenAt ?? {}) }
          const chatCallsReadAt = { ...(s.chatCallsReadAt ?? {}) }
          delete pinned[owner]
          delete muted[owner]
          delete verified[owner]
          delete manualUnread[owner]
          delete archived[owner]
          delete callsTabSeenAt[owner]
          delete chatCallsReadAt[owner]
          return { pinned, muted, verified, manualUnread, archived, callsTabSeenAt, chatCallsReadAt }
        }),
    }),
    {
      name: STORAGE_NAME,
      ...ownerSlicedPersist<ConversationPrefsState>(
        STORAGE_NAME,
        () => ({
          pinned: {},
          muted: {},
          verified: {},
          manualUnread: {},
          archived: {},
          callsTabSeenAt: {},
          chatCallsReadAt: {},
        }),
        MAP_FIELDS,
      ),
      partialize: (state) => ({
        pinned: state.pinned,
        muted: state.muted,
        verified: state.verified,
        manualUnread: state.manualUnread,
        archived: state.archived,
        callsTabSeenAt: state.callsTabSeenAt,
        chatCallsReadAt: state.chatCallsReadAt,
      }),
    },
  ),
)

// Ricarica quando la DB key diventa disponibile (PRIV-11).
registerRehydrate(() => { useConversationPrefsStore.persist.rehydrate() })
