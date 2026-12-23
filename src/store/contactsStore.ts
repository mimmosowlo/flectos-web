import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { identityScopedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Rubrica contatti, SOLO locale a questo device (come blockStore, mai pubblicata
// sui relay in questa fase). Salvare un contatto non deve rivelare il tuo grafo
// sociale: per questo NON usiamo una contact list NIP-02 kind:3 (che è pubblica e
// mostrerebbe al mondo con chi parli). Il sync cross-device cifrato (NIP-51
// kind:30000 people-list con content NIP-44) resta un opt-in per una fase futura.
//
// La rubrica contiene solo pubkey salvate; l'alias per-contatto continua a vivere
// nel nicknameStore (riuso, niente duplicazione) e viene risolto da resolveDisplayName.
//
// Scoping per owner pubkey perché lo storage è condiviso tra le identità del device.
interface ContactsStore {
  contacts: Record<string, string[]> // ownerPubkey → saved pubkey[]
  addContact: (owner: string, target: string) => void
  removeContact: (owner: string, target: string) => void
  isContact: (owner: string, target: string) => boolean
  listContacts: (owner: string) => string[]
  // Rimpiazza l'intera rubrica di un'identità, per un futuro pull da NIP-51.
  setContacts: (owner: string, list: string[]) => void
}

export const useContactsStore = create<ContactsStore>()(
  persist(
    (set, get) => ({
      contacts: {},
      addContact: (owner, target) =>
        set((state) => {
          const cur = state.contacts[owner] ?? []
          if (cur.includes(target)) return state
          return { contacts: { ...state.contacts, [owner]: [...cur, target] } }
        }),
      removeContact: (owner, target) =>
        set((state) => {
          const cur = state.contacts[owner]
          if (!cur || !cur.includes(target)) return state
          return { contacts: { ...state.contacts, [owner]: cur.filter((p) => p !== target) } }
        }),
      isContact: (owner, target) => (get().contacts[owner] ?? []).includes(target),
      listContacts: (owner) => get().contacts[owner] ?? [],
      setContacts: (owner, list) =>
        set((state) => {
          const cur = state.contacts[owner] ?? []
          const next = Array.from(new Set(list))
          if (cur.length === next.length && cur.every((p) => next.includes(p))) return state
          return { contacts: { ...state.contacts, [owner]: next } }
        }),
    }),
    {
      name: 'flectos-contacts',
      ...identityScopedPersist<ContactsStore>('flectos-contacts', () => ({ contacts: {} })),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (cifratura at-rest #11).
registerRehydrate(() => { useContactsStore.persist.rehydrate() })
