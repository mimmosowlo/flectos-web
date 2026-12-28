import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ownerSlicedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Tombstone per-identità dei gruppi da cui l'utente è uscito.
//
// Serve perché l'invito (gift wrap kind:1059) resta sui relay: uscire da un
// gruppo cancella solo i dati locali, ma al reload l'app ri-riceve l'invito e
// ricrea il gruppo. NIP-59 randomizza il created_at dei gift wrap (fino a ~2
// giorni indietro) per resistere all'analisi temporale, quindi non possiamo
// distinguere un replay da un invito nuovo confrontando le date: l'unica difesa
// affidabile è un marcatore persistente, azzerato solo da un re-join esplicito.
//
// Scoping per pubkey perché il DB è condiviso tra le identità del device.
interface LeftGroupsStore {
  left: Record<string, string[]> // pubkey → groupId[]
  markLeft: (pubkey: string, groupId: string) => void
  clearLeft: (pubkey: string, groupId: string) => void
  clearOwner: (pubkey: string) => void
  isLeft: (pubkey: string, groupId: string) => boolean
}

const STORAGE_NAME = 'flectos-left-groups'
const MAP_FIELDS = ['left'] as const

export const useLeftGroupsStore = create<LeftGroupsStore>()(
  persist(
    (set, get) => ({
      left: {},
      markLeft: (pubkey, groupId) =>
        set((state) => {
          const cur = state.left[pubkey] ?? []
          if (cur.includes(groupId)) return state
          return { left: { ...state.left, [pubkey]: [...cur, groupId] } }
        }),
      clearLeft: (pubkey, groupId) =>
        set((state) => {
          const cur = state.left[pubkey]
          if (!cur || !cur.includes(groupId)) return state
          return { left: { ...state.left, [pubkey]: cur.filter((id) => id !== groupId) } }
        }),
      clearOwner: (pubkey) =>
        set((state) => {
          if (!(pubkey in state.left)) return state
          const { [pubkey]: _removed, ...rest } = state.left
          return { left: rest }
        }),
      isLeft: (pubkey, groupId) => (get().left[pubkey] ?? []).includes(groupId),
    }),
    {
      name: STORAGE_NAME,
      ...ownerSlicedPersist<LeftGroupsStore>(STORAGE_NAME, () => ({ left: {} }), MAP_FIELDS),
      partialize: (state) => ({ left: state.left }),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (PRIV-11).
registerRehydrate(() => { useLeftGroupsStore.persist.rehydrate() })
