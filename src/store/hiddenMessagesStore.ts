import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ownerSlicedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Tombstone dei messaggi eliminati SOLO PER SÉ ("Elimina", non "Elimina per tutti").
//
// Serve perché eliminare in locale toglieva la riga da Dexie e dallo store, e basta:
// il gift wrap resta sui relay e alla prima ri-consegna, al reload, o anche subito
// se una subscription si riapre, il messaggio veniva risalvato. Niente diceva "questo
// l'avevo nascosto", quindi riappariva. Verificato su produzione il 2026-08-27.
//
// Deliberatamente SEPARATO da deletedMessagesStore, che ha semantica diversa: quello
// registra un kind:5 ricevuto e serve a validare che a cancellare sia stato l'autore
// del messaggio. Qui non c'è nessun evento sui relay e nessuna autorizzazione da
// verificare, è una scelta locale di questo dispositivo, che non deve propagarsi né
// dare a nessun altro il potere di nascondere qualcosa.
//
// Chiave: l'`id` con cui il messaggio è salvato (id dell'evento ricevuto). È stabile
// fra le ri-consegne dello STESSO evento, che è esattamente il caso da sopprimere.
//
// Scoping per owner pubkey: lo storage è condiviso fra le identità del device, come
// leftGroupsStore.

// Oltre questo numero di id per identità si scartano i più vecchi. Un tombstone
// perso significa "un messaggio molto vecchio potrebbe riapparire", non una perdita
// di dati: preferibile a far crescere localStorage senza limite.
// Export per il merge del backup canonico (storesBackup), che deve rispettare
// lo STESSO cap per non far crescere localStorage oltre il limite previsto.
export const HIDDEN_MAX_PER_OWNER = 2000
const MAX_PER_OWNER = HIDDEN_MAX_PER_OWNER

interface HiddenMessagesStore {
  hidden: Record<string, string[]> // owner pubkey → message id[]
  hide: (owner: string, id: string) => void
  clearOwner: (owner: string) => void
  isHidden: (owner: string, id: string) => boolean
}

const STORAGE_NAME = 'flectos-hidden-messages'
const MAP_FIELDS = ['hidden'] as const

export const useHiddenMessagesStore = create<HiddenMessagesStore>()(
  persist(
    (set, get) => ({
      hidden: {},
      hide: (owner, id) =>
        set((state) => {
          const cur = state.hidden[owner] ?? []
          if (cur.includes(id)) return state
          const next = [...cur, id]
          return {
            hidden: {
              ...state.hidden,
              [owner]: next.length > MAX_PER_OWNER ? next.slice(next.length - MAX_PER_OWNER) : next,
            },
          }
        }),
      clearOwner: (owner) =>
        set((state) => {
          if (!(owner in state.hidden)) return state
          const { [owner]: _removed, ...rest } = state.hidden
          return { hidden: rest }
        }),
      isHidden: (owner, id) => (get().hidden[owner] ?? []).includes(id),
    }),
    {
      name: STORAGE_NAME,
      ...ownerSlicedPersist<HiddenMessagesStore>(STORAGE_NAME, () => ({ hidden: {} }), MAP_FIELDS),
      partialize: (state) => ({ hidden: state.hidden }),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (PRIV-11).
registerRehydrate(() => { useHiddenMessagesStore.persist.rehydrate() })
