import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { hasUnreadableBlob } from '../lib/crypto/encryptedStorage'
import { identityScopedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Anti-rollback per eventi replaceable/addressable (fix F4).
//
// Un relay malevolo (o semplicemente disallineato) può ri-servire una VECCHIA
// versione firmata di un evento replaceable: kind:39100/39101 di gruppo, mute
// list NIP-51 kind:10000, rubrica kind:30000, nickname kind:30078, e un client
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
// Chiavi: `${groupId}:39100` / `${groupId}:39101` per i gruppi, timeline
// UNICA per gruppo, volutamente SENZA componente autore (revert di 6cbb581):
// lo stato finale deve dipendere solo dal created_at massimo, non dall'ordine
// di arrivo degli eventi. Con chiavi per-autore, un vecchio 39101 di un admin
// B ri-servito da un relay DOPO una rimozione più recente di un admin A
// verrebbe applicato replace-style e la annullerebbe (rollback via replay - 
// la minaccia qui è il relay, non l'admin, che già può riscrivere la lista).
// La LWW cross-admin per created_at è la semantica NIP-01: l'update
// "soppresso" è genuinamente superato e lo stato converge al prossimo update
//, non è data loss. Se in futuro servisse merge multi-admin senza LWW, la
// via è un version-counter nel payload mantenuto dagli admin, non lo split
// per-autore. `${ownerPubkey}:${kind}` o `${ownerPubkey}:${kind}:${dTag}`
// per i replaceable NIP-51 (scoping per owner, vedi blockStore per lo stesso
// pattern multi-account).
//
// Limite noto (documentato in kimi_fix.md): la protezione vale solo DOPO un
// primo fetch onesto. Un device fresco (o storage perso) parte con applied={} e
// la PRIMA versione ricevuta diventa la baseline, un relay malevolo che serve
// una versione vecchia al primo sync vince se nessun relay onesto del set
// consegna la più nuova nella stessa sessione (il fetch multi-relay e l'adozione
// delle versioni più nuove appena arrivano mitigano, non eliminano).

// Decisione pura, esportata per i test: si applica solo una versione
// strettamente più nuova dell'ultima applicata (mai la stessa due volte).
export function shouldApplyReplaceable(lastApplied: number | undefined, createdAt: number): boolean {
  return lastApplied === undefined || createdAt > lastApplied
}

// Chiave di sync per i replaceable DI GRUPPO (kind:39100/39101): timeline
// UNICA per gruppo, senza componente autore, vedi il commento in testa al
// file per il perché (anti-rollback cross-admin, revert di 6cbb581).
export function groupReplaceableKey(groupId: string, kind: number): string {
  return `${groupId}:${kind}`
}

interface ReplaceableSyncStore {
  isReady: () => boolean
  issued: Record<string, number> // ultime versioni emesse, persistite prima dell'eco
  applied: Record<string, number> // chiave → created_at dell'ultima versione applicata
  shouldApply: (key: string, createdAt: number) => boolean
  markApplied: (key: string, createdAt: number) => void
}

/**
 * Nome dello storage persistito. Estratto in una costante perché lo usa anche il
 * controllo "il blob è cifrato e non leggibile?": con la stringa duplicata, il
 * giorno in cui una delle due cambia il controllo guarda un blob che non esiste e
 * non fallisce più chiuso — in silenzio.
 */
const NOME_STORAGE = 'flectos-replaceable-sync'

/**
 * La baseline è IGNOTA (blob cifrato e chiave at-rest non ancora arrivata)?
 *
 * FL-22 (audit 2026-09-21): zustand, quando non riesce a leggere il blob, reidrata
 * con `applied = {}` — indistinguibile da "non ho mai applicato nulla". Con la
 * baseline vuota `shouldApplyReplaceable(undefined, x)` è vero per QUALUNQUE x,
 * quindi durante quella finestra la protezione anti-rollback non c'è: un relay che
 * ri-serve una versione vecchia la fa applicare, e per i gruppi significa un membro
 * rimosso che rientra. È la stessa finestra che per la block list era stata chiusa
 * con `hasUnreadableBlob` (F-41), e qui vale di più: la block list fallisce chiuso
 * bloccando, questa deve fallire chiuso RIFIUTANDO l'aggiornamento.
 *
 * Rifiutare non perde nulla: gli eventi replaceable vengono ri-consegnati dai relay
 * a ogni riconnessione, e appena la chiave arriva `registerRehydrate` rilegge la
 * baseline vera e le versioni nuove si applicano.
 */
function baselineIgnota(): boolean {
  return hasUnreadableBlob(NOME_STORAGE) || !useReplaceableSyncStore.persist.hasHydrated()
}

export const useReplaceableSyncStore = create<ReplaceableSyncStore>()(
  persist(
    (set, get) => ({
      applied: {},
      issued: {},
      isReady: () => !baselineIgnota(),
      shouldApply: (key, createdAt) => {
        if (baselineIgnota()) return false
        return shouldApplyReplaceable(get().applied[key], createdAt)
      },
      markApplied: (key, createdAt) =>
        set((state) => {
          // FL-22: con la baseline ignota non si scrive: il valore finirebbe in un
          // insieme che non è quello persistito, e allo sblocco la baseline vera
          // tornerebbe a essere l'unica — con dentro, o fuori, questa chiave a
          // seconda dell'ordine. Meglio non toccare nulla finché non si sa.
          if (baselineIgnota()) return state
          // No-op se non più nuova (evita write/rerender inutili, stesso pattern
          // dei no-op di blockStore).
          if (!shouldApplyReplaceable(state.applied[key], createdAt)) return state
          return { applied: { ...state.applied, [key]: createdAt } }
        }),
    }),
    {
      name: NOME_STORAGE,
      ...identityScopedPersist<ReplaceableSyncStore>(NOME_STORAGE, () => ({ applied: {}, issued: {} })),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (cifratura at-rest #11).
registerRehydrate(() => { useReplaceableSyncStore.persist.rehydrate() })
