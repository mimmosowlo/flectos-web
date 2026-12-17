import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface ConversationPrefsState {
  /** Per-identity pinned conversation/group IDs (ownerPubkey -> id[]). */
  pinned: Record<string, string[]>
  /** Per-identity muted conversation/group IDs (ownerPubkey -> id[]). */
  muted: Record<string, string[]>
  /** Per-identity manually verified contact pubkeys (ownerPubkey -> pubkey[]). */
  verified: Record<string, string[]>
  togglePin: (owner: string, id: string) => void
  toggleMute: (owner: string, id: string) => void
  toggleVerified: (owner: string, pubkey: string) => void
  isPinned: (owner: string, id: string) => boolean
  isMuted: (owner: string, id: string) => boolean
  isVerified: (owner: string, pubkey: string) => boolean
  clearOwner: (owner: string) => void
}

function toggleInMap(map: Record<string, string[]>, owner: string, id: string): Record<string, string[]> {
  const cur = map[owner] ?? []
  const exists = cur.includes(id)
  const next = exists ? cur.filter((x) => x !== id) : [...cur, id]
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
      isPinned: (owner, id) => Boolean(owner && get().pinned[owner]?.includes(id)),
      isMuted: (owner, id) => Boolean(owner && get().muted[owner]?.includes(id)),
      isVerified: (owner, pubkey) => Boolean(owner && get().verified[owner]?.includes(pubkey.toLowerCase())),
      clearOwner: (owner) =>
        set((s) => {
          const pinned = { ...s.pinned }
          const muted = { ...s.muted }
          const verified = { ...s.verified }
          delete pinned[owner]
          delete muted[owner]
          delete verified[owner]
          return { pinned, muted, verified }
        }),
    }),
    { name: 'nostr-conversation-prefs' },
  ),
)
