import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ownerSlicedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Tombstone per-identità degli inviti di gruppo rifiutati (stesso pattern di
// leftGroupsStore): il gift wrap kind:1059 resta sui relay e viene ri-consegnato
// ad ogni reload, quindi senza un marcatore persistente un invito rifiutato
// riapparirebbe in loop nella lista conversazioni.
//
// La chiave è la coppia groupId+senderPubkey: rifiutare l'invito di un mittente
// non pregiudica inviti futuri allo stesso gruppo da altri membri.
//
// Scoping per pubkey perché il DB è condiviso tra le identità del device.
interface DeclinedGroupInvitesStore {
  declined: Record<string, string[]> // pubkey → "groupId:senderPubkey"[]
  markDeclined: (pubkey: string, groupId: string, senderPubkey: string) => void
  clearOwner: (pubkey: string) => void
  isDeclined: (pubkey: string, groupId: string, senderPubkey: string) => boolean
}

const keyOf = (groupId: string, senderPubkey: string) => `${groupId}:${senderPubkey}`

const STORAGE_NAME = 'flectos-declined-group-invites'
const MAP_FIELDS = ['declined'] as const

export const useDeclinedGroupInvitesStore = create<DeclinedGroupInvitesStore>()(
  persist(
    (set, get) => ({
      declined: {},
      markDeclined: (pubkey, groupId, senderPubkey) =>
        set((state) => {
          const cur = state.declined[pubkey] ?? []
          const k = keyOf(groupId, senderPubkey)
          if (cur.includes(k)) return state
          return { declined: { ...state.declined, [pubkey]: [...cur, k] } }
        }),
      clearOwner: (pubkey) =>
        set((state) => {
          if (!(pubkey in state.declined)) return state
          const { [pubkey]: _removed, ...rest } = state.declined
          return { declined: rest }
        }),
      isDeclined: (pubkey, groupId, senderPubkey) =>
        (get().declined[pubkey] ?? []).includes(keyOf(groupId, senderPubkey)),
    }),
    {
      name: STORAGE_NAME,
      ...ownerSlicedPersist<DeclinedGroupInvitesStore>(STORAGE_NAME, () => ({ declined: {} }), MAP_FIELDS),
      partialize: (state) => ({ declined: state.declined }),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (PRIV-11).
registerRehydrate(() => { useDeclinedGroupInvitesStore.persist.rehydrate() })
