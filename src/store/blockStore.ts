import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { createEncryptedStorage } from '../lib/crypto/encryptedStorage'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Block list locale — vive SOLO su questo device, mai pubblicata sui relay.
//
// La postura privacy stretta esclude di pubblicare chi hai bloccato: una mute
// list NIP-51 (kind:10000) con tag `p` pubblici rivelerebbe al mondo le tue
// scelte di moderazione. Qui restiamo puramente locali. Il sync cross-device
// cifrato (kind:10000 con i bloccati nel `content` NIP-44 self-encrypted) è
// previsto come opt-in in una fase successiva, non qui.
//
// Effetti del block (gestiti da chi consuma questo store):
//  - in ingresso: i DM, i messaggi di gruppo Tipo A e gli inviti dal mittente
//    bloccato vengono scartati dopo l'unwrap, prima di persistere o notificare;
//  - nella lista: le conversazioni con utenti bloccati sono nascoste.
// Nessun dato viene cancellato: sbloccare ripristina cronologia e conversazione.
//
// Scoping per owner pubkey perché localStorage/IndexedDB sono condivisi tra le
// identità del device (multi-account) — vedi leftGroupsStore per lo stesso pattern.
interface BlockStore {
  blocked: Record<string, string[]> // ownerPubkey → blockedPubkey[]
  block: (owner: string, target: string) => void
  unblock: (owner: string, target: string) => void
  isBlocked: (owner: string, target: string) => boolean
  listBlocked: (owner: string) => string[]
  // Rimpiazza l'intera lista di un'identità — usato dal pull della mute list
  // remota (NIP-51) come sorgente di verità replaceable, vedi nip51Mute.
  setBlocked: (owner: string, list: string[]) => void
}

export const useBlockStore = create<BlockStore>()(
  persist(
    (set, get) => ({
      blocked: {},
      block: (owner, target) =>
        set((state) => {
          const cur = state.blocked[owner] ?? []
          if (cur.includes(target)) return state
          return { blocked: { ...state.blocked, [owner]: [...cur, target] } }
        }),
      unblock: (owner, target) =>
        set((state) => {
          const cur = state.blocked[owner]
          if (!cur || !cur.includes(target)) return state
          return { blocked: { ...state.blocked, [owner]: cur.filter((p) => p !== target) } }
        }),
      isBlocked: (owner, target) => (get().blocked[owner] ?? []).includes(target),
      listBlocked: (owner) => get().blocked[owner] ?? [],
      setBlocked: (owner, list) =>
        set((state) => {
          const cur = state.blocked[owner] ?? []
          const next = Array.from(new Set(list))
          // No-op se identica (evita re-render/loop inutili).
          if (cur.length === next.length && cur.every((p) => next.includes(p))) return state
          return { blocked: { ...state.blocked, [owner]: next } }
        }),
    }),
    {
      name: 'flectos-blocked-users',
      storage: createJSONStorage(createEncryptedStorage),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (cifratura at-rest #11).
registerRehydrate(() => { useBlockStore.persist.rehydrate() })
