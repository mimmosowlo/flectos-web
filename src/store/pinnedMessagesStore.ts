import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ownerSlicedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'
import {
  MAX_PIN_TARGET_ID_LEN,
  pruneConversationPins,
  shouldApplyPinUpdate,
  type PinRecord,
} from '../lib/chat/pinPolicy'

// Persistent per-owner, per-conversation pinned message state with unpin
// tombstones (so stale NIP-59 / kind:1060 replays cannot resurrect unpinned
// messages). Stores only IDs, booleans, and timestamps — no message plaintext.
interface PinnedMessagesStore {
  pins: Record<string, Record<string, Record<string, PinRecord>>>
  applyPin: (
    owner: string,
    conversationId: string,
    targetId: string,
    pinned: boolean,
    updatedAt: number,
    pinnedBy: string,
  ) => void
  clearConversation: (owner: string, conversationId: string) => void
  clearOwner: (owner: string) => void
  getEntry: (owner: string, conversationId: string, targetId: string) => PinRecord | undefined
}

const STORAGE_NAME = 'flectos-pinned-messages'
const MAP_FIELDS = ['pins'] as const

export const usePinnedMessagesStore = create<PinnedMessagesStore>()(
  persist(
    (set, get) => ({
      pins: {},

      applyPin: (owner, conversationId, targetId, pinned, updatedAt, pinnedBy) => {
        const cleanTarget = targetId.trim()
        if (!owner || !conversationId || !cleanTarget || cleanTarget.length > MAX_PIN_TARGET_ID_LEN) return
        set((state) => {
          const forOwner = state.pins[owner] ?? {}
          const forConv = forOwner[conversationId] ?? {}
          const existing = forConv[cleanTarget]
          if (!shouldApplyPinUpdate(existing, { pinned, updatedAt })) return state
          const nextConv = pruneConversationPins({
            ...forConv,
            [cleanTarget]: {
              targetId: cleanTarget,
              pinned,
              updatedAt: Math.floor(updatedAt),
              pinnedBy,
            },
          })
          return {
            pins: {
              ...state.pins,
              [owner]: {
                ...forOwner,
                [conversationId]: nextConv,
              },
            },
          }
        })
      },

      clearConversation: (owner, conversationId) => {
        if (!owner || !conversationId) return
        set((state) => {
          const forOwner = state.pins[owner]
          if (!forOwner || !(conversationId in forOwner)) return state
          const { [conversationId]: _removed, ...restOwner } = forOwner
          return {
            pins: {
              ...state.pins,
              [owner]: restOwner,
            },
          }
        })
      },

      clearOwner: (owner) => {
        if (!owner) return
        set((state) => {
          if (!(owner in state.pins)) return state
          const { [owner]: _removed, ...rest } = state.pins
          return { pins: rest }
        })
      },

      getEntry: (owner, conversationId, targetId) =>
        get().pins[owner]?.[conversationId]?.[targetId.trim()],
    }),
    {
      name: STORAGE_NAME,
      ...ownerSlicedPersist<PinnedMessagesStore>(STORAGE_NAME, () => ({ pins: {} }), MAP_FIELDS),
      partialize: (state) => ({ pins: state.pins }),
    },
  ),
)

// Ricarica quando la DB key diventa disponibile (PRIV-11).
registerRehydrate(() => { usePinnedMessagesStore.persist.rehydrate() })
