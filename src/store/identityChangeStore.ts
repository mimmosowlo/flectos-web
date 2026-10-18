import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { identityScopedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'
import type { CambioIdentita } from '../lib/nostr/profileChange'

// Cambi di identita' apparente non ancora riconosciuti dall'utente.
//
// Persistito, e per una ragione precisa: un avviso che sparisce al reload non
// e' un avviso. Chi sostituisce il profilo di un contatto conta esattamente
// sul fatto che nessuno stesse guardando in quel momento.
//
// Cifrato come gli altri store per-identita': dice con chi parli e quando quel
// profilo e' cambiato, che e' grafo sociale.

export interface CambioInSospeso {
  cambi: CambioIdentita[]
  /** unix seconds, serve alla UI per dire "quando". */
  quando: number
}

interface IdentityChangeStore {
  pending: Record<string, CambioInSospeso>
  segnala: (pubkey: string, cambi: CambioIdentita[], quando: number) => void
  /** L'utente ha visto l'avviso e va avanti: si dimentica. */
  riconosci: (pubkey: string) => void
  get: (pubkey: string) => CambioInSospeso | null
}

export const useIdentityChangeStore = create<IdentityChangeStore>()(
  persist(
    (set, get) => ({
      pending: {},

      segnala: (pubkey, cambi, quando) =>
        set((state) => {
          if (cambi.length === 0) return state
          // Se un avviso c'e' gia', si tiene il PRIMO "prima" e si aggiorna il
          // "dopo": all'utente interessa da cosa e' partito, non ogni passaggio
          // intermedio. Cambiare nome tre volte non deve poter seppellire il
          // valore originale sotto l'ultimo.
          const esistente = state.pending[pubkey]
          const uniti = esistente
            ? cambi.map((c) => {
                const prima = esistente.cambi.find((e) => e.campo === c.campo)
                return prima ? { ...c, prima: prima.prima } : c
              })
            : cambi
          // I campi cambiati in precedenza e non toccati stavolta restano.
          const invariati = (esistente?.cambi ?? []).filter(
            (e) => !uniti.some((c) => c.campo === e.campo),
          )
          return { pending: { ...state.pending, [pubkey]: { cambi: [...invariati, ...uniti], quando } } }
        }),

      riconosci: (pubkey) =>
        set((state) => {
          const { [pubkey]: _via, ...resto } = state.pending
          return { pending: resto }
        }),

      get: (pubkey) => get().pending[pubkey] ?? null,
    }),
    {
      name: 'flectos-identity-changes',
      ...identityScopedPersist<IdentityChangeStore>('flectos-identity-changes', () => ({ pending: {} })),
    },
  ),
)

// Ricarica quando la DB key diventa disponibile (cifratura at-rest #11).
registerRehydrate(() => { useIdentityChangeStore.persist.rehydrate() })
