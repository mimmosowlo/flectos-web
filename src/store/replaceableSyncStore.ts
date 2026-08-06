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
// Chiavi: `${groupId}:39100` / `${groupId}:39101` per i gruppi — timeline
// UNICA per gruppo, volutamente SENZA componente autore (revert di 6cbb581):
// lo stato finale deve dipendere solo dal created_at massimo, non dall'ordine
// di arrivo degli eventi. Con chiavi per-autore, un vecchio 39101 di un admin
// B ri-servito da un relay DOPO una rimozione più recente di un admin A
// verrebbe applicato replace-style e la annullerebbe (rollback via replay —
// la minaccia qui è il relay, non l'admin, che già può riscrivere la lista).
// La LWW cross-admin per created_at è la semantica NIP-01: l'update
// "soppresso" è genuinamente superato e lo stato converge al prossimo update
// — non è data loss. Se in futuro servisse merge multi-admin senza LWW, la
// via è un version-counter nel payload mantenuto dagli admin, non lo split
// per-autore. `${ownerPubkey}:${kind}` o `${ownerPubkey}:${kind}:${dTag}`
// per i replaceable NIP-51 (scoping per owner, vedi blockStore per lo stesso
// pattern multi-account).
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

// Chiave di sync per i replaceable DI GRUPPO (kind:39100/39101): timeline
// UNICA per gruppo, senza componente autore — vedi il commento in testa al
// file per il perché (anti-rollback cross-admin, revert di 6cbb581).
export function groupReplaceableKey(groupId: string, kind: number): string {
  return `${groupId}:${kind}`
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
