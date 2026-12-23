import { create } from 'zustand'
import { persist } from 'zustand/middleware'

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
  togglePin: (owner: string, id: string) => void
  toggleMute: (owner: string, id: string) => void
  toggleVerified: (owner: string, pubkey: string) => void
  toggleManualUnread: (owner: string, id: string) => void
  setManualUnread: (owner: string, id: string, unread: boolean) => void
  clearManualUnread: (owner: string, id: string) => void
  toggleArchive: (owner: string, id: string) => void
  setArchived: (owner: string, id: string, archived: boolean) => void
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

export const useConversationPrefsStore = create<ConversationPrefsState>()(
  persist(
    (set, get) => ({
      pinned: {},
      muted: {},
      verified: {},
      manualUnread: {},
      archived: {},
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
          delete pinned[owner]
          delete muted[owner]
          delete verified[owner]
          delete manualUnread[owner]
          delete archived[owner]
          return { pinned, muted, verified, manualUnread, archived }
        }),
    }),
    { name: 'nostr-conversation-prefs' },
  ),
)
