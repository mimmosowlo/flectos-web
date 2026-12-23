import { create } from 'zustand'
import {
  extractSharedContact,
  recordToPayload,
  type IncomingSharePayload,
} from '../lib/share/incomingShare'
import { clearPendingShareRecord, takePendingShareRecord } from '../lib/share/shareTargetDb'

interface IncomingShareState {
  pendingPick: IncomingSharePayload | null
  pendingContactInput: string | null
  pendingForChat: { targetId: string; payload: IncomingSharePayload } | null
  pendingForGroup: { targetId: string; payload: IncomingSharePayload } | null
  pendingForDrive: File[] | null
  loadFromDb: () => Promise<void>
  offer: (payload: IncomingSharePayload) => void
  dismissPick: () => void
  consumeContactInput: () => string | null
  dispatchToChat: (pubkey: string, payload: IncomingSharePayload) => void
  dispatchToGroup: (groupId: string, payload: IncomingSharePayload) => void
  dispatchToDrive: (files: File[]) => void
  consumeForChat: (pubkey: string) => IncomingSharePayload | null
  consumeForGroup: (groupId: string) => IncomingSharePayload | null
  consumeForDrive: () => File[] | null
  clearAll: () => void
}

function stripShareQueryFlag(): void {
  if (typeof window === 'undefined') return
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('share')) return
    url.searchParams.delete('share')
    const search = url.searchParams.toString()
    const next = `${url.pathname}${search ? `?${search}` : ''}${url.hash}`
    window.history.replaceState(window.history.state, '', next)
  } catch {
    /* ignore history errors */
  }
}

export const useIncomingShareStore = create<IncomingShareState>()((set, get) => ({
  pendingPick: null,
  pendingContactInput: null,
  pendingForChat: null,
  pendingForGroup: null,
  pendingForDrive: null,

  loadFromDb: async () => {
    try {
      const record = await takePendingShareRecord()
      stripShareQueryFlag()
      if (!record) return
      const payload = recordToPayload(record)
      if (!payload) return
      get().offer(payload)
    } catch {
      stripShareQueryFlag()
    }
  },

  offer: (payload) => {
    if (payload.kind === 'text') {
      const contact = extractSharedContact(payload.text)
      if (contact) {
        set({ pendingContactInput: contact, pendingPick: null })
        return
      }
    }
    set({ pendingPick: payload })
  },

  dismissPick: () => set({ pendingPick: null }),

  consumeContactInput: () => {
    const cur = get().pendingContactInput
    if (cur === null) return null
    set({ pendingContactInput: null })
    return cur
  },

  dispatchToChat: (pubkey, payload) => {
    set({ pendingPick: null, pendingForChat: { targetId: pubkey, payload } })
  },

  dispatchToGroup: (groupId, payload) => {
    set({ pendingPick: null, pendingForGroup: { targetId: groupId, payload } })
  },

  dispatchToDrive: (files) => {
    if (files.length === 0) return
    set({ pendingPick: null, pendingForDrive: files })
  },

  consumeForChat: (pubkey) => {
    const cur = get().pendingForChat
    if (!cur || cur.targetId !== pubkey) return null
    set({ pendingForChat: null })
    return cur.payload
  },

  consumeForGroup: (groupId) => {
    const cur = get().pendingForGroup
    if (!cur || cur.targetId !== groupId) return null
    set({ pendingForGroup: null })
    return cur.payload
  },

  consumeForDrive: () => {
    const cur = get().pendingForDrive
    if (!cur) return null
    set({ pendingForDrive: null })
    return cur
  },

  clearAll: () => {
    set({
      pendingPick: null,
      pendingContactInput: null,
      pendingForChat: null,
      pendingForGroup: null,
      pendingForDrive: null,
    })
    void clearPendingShareRecord().catch(() => {})
  },
}))
