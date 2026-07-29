import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { createEncryptedStorage } from '../lib/crypto/encryptedStorage'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Anti-rollback per eventi replaceable/addressable (fix F4).
//
// Un relay malevolo (o semplicemente disallineato) può ri-servire una VECCHIA
// versione firmata di un evento replaceable — kind:39100/39101 di gruppo, mute
// list NIP-51 kind:10000, rubrica kind:30000, nickname kind:30078 — e un client
// che la ri-applica torna a uno stato superato (es. un membro rimosso che
// "rientra" nella lista, un blocco annullato che ricompare). Regola: una
// versione si adotta solo se il suo created_at è STRETTAMENTE maggiore
// dell'ultimo applicato per quella chiave.
//
// Deve PERSISTERE: senza persistenza l'ultimo applied si azzera ad ogni reload
// e il rollback torna possibile proprio al riavvio, quando i relay ri-consegnano
// la history. Pattern identico a blockStore: zustand/persist su storage cifrato
// at-rest (i groupId e i kind applicati sono metadati dell'identità).
//
// Chiavi: `${groupId}:${authorPubkey}:39100` / `${groupId}:${authorPubkey}:39101`
// per i gruppi — timeline PER AUTORE: ogni admin pubblica il proprio replaceable
// con i propri created_at, una clock unica per gruppo scarterebbe update leciti
// di un admin concorrente (multi-admin). `${ownerPubkey}:${kind}` o
// `${ownerPubkey}:${kind}:${dTag}` per i replaceable NIP-51 (scoping per owner,
// vedi blockStore per lo stesso pattern multi-account).
//
// Limite noto (documentato in kimi_fix.md): la protezione vale solo DOPO un
// primo fetch onesto. Un device fresco (o storage perso) parte con applied={} e
// la PRIMA versione ricevuta diventa la baseline — un relay malevolo che serve
// una versione vecchia al primo sync vince se nessun relay onesto del set
// consegna la più nuova nella stessa sessione (il fetch multi-relay e l'adozione
// delle versioni più nuove appena arrivano mitigano, non eliminano).

// Decisione pura, esportata per i test: si applica solo una versione
// strettamente più nuova dell'ultima applicata (mai la stessa due volte).
export function shouldApplyReplaceable(lastApplied: number | undefined, createdAt: number): boolean {
  return lastApplied === undefined || createdAt > lastApplied
}

interface ReplaceableSyncStore {
  applied: Record<string, number> // chiave → created_at dell'ultima versione applicata
  shouldApply: (key: string, createdAt: number) => boolean
  markApplied: (key: string, createdAt: number) => void
}

export const useReplaceableSyncStore = create<ReplaceableSyncStore>()(
  persist(
    (set, get) => ({
      applied: {},
      shouldApply: (key, createdAt) => shouldApplyReplaceable(get().applied[key], createdAt),
      markApplied: (key, createdAt) =>
        set((state) => {
          // No-op se non più nuova (evita write/rerender inutili, stesso pattern
          // dei no-op di blockStore).
          if (!shouldApplyReplaceable(state.applied[key], createdAt)) return state
          return { applied: { ...state.applied, [key]: createdAt } }
        }),
    }),
    {
      name: 'flectos-replaceable-sync',
      storage: createJSONStorage(createEncryptedStorage),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (cifratura at-rest #11).
registerRehydrate(() => { useReplaceableSyncStore.persist.rehydrate() })
