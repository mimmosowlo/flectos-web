import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

// Tombstone persistente dei messaggi eliminati "per tutti" (NIP-09 kind:5 wrappato).
//
// Serve perché il gift wrap del messaggio originale resta sui relay e verrebbe
// ri-consegnato al reload: senza tombstone il messaggio riapparirebbe. Se il delete
// arriva PRIMA del messaggio, il tombstone lo sopprime al suo arrivo.
//
// Registriamo anche l'autore del delete (deleterPubkey): un kind:5 può eliminare
// SOLO i messaggi del proprio autore. Alla ricezione del messaggio target lo
// sopprimiamo solo se `deleterOf(rumorId) === messaggio.senderPubkey` — così un peer
// non può far sparire messaggi che non ha scritto lui.
//
// Scoping per owner pubkey (storage condiviso tra identità del device). Vedi
// leftGroupsStore per lo stesso pattern.
interface DeletedMessagesStore {
  deleted: Record<string, Record<string, string>> // owner → { rumorId: deleterPubkey }
  markDeleted: (owner: string, rumorId: string, deleter: string) => void
  deleterOf: (owner: string, rumorId: string) => string | undefined
}

export const useDeletedMessagesStore = create<DeletedMessagesStore>()(
  persist(
    (set, get) => ({
      deleted: {},
      markDeleted: (owner, rumorId, deleter) =>
        set((state) => {
          const cur = state.deleted[owner] ?? {}
          if (cur[rumorId] === deleter) return state
          return { deleted: { ...state.deleted, [owner]: { ...cur, [rumorId]: deleter } } }
        }),
      deleterOf: (owner, rumorId) => get().deleted[owner]?.[rumorId],
    }),
    {
      name: 'flectos-deleted-messages',
      storage: createJSONStorage(() => localStorage),
    }
  )
)
