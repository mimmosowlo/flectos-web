import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { hasUnreadableBlob } from '../lib/crypto/encryptedStorage'
import { identityScopedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Block list locale, vive SOLO su questo device, mai pubblicata sui relay.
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
// identità del device (multi-account), vedi leftGroupsStore per lo stesso pattern.
interface BlockStore {
  blocked: Record<string, string[]> // ownerPubkey → blockedPubkey[]
  // F-41: finché lo store cifrato non è stato reidratato la lista è vuota NON
  // perché non c'è nessuno da bloccare, ma perché non la abbiamo ancora letta.
  // `isBlocked` deve fallire CHIUSO in quella finestra, come fa Android (dove
  // il DAO Room è sospeso e quindi aspetta il DB per costruzione). Il costo è
  // che tutto risulta bloccato per gli istanti fra avvio e reidratazione:
  // è la direzione sicura, quella opposta lascerebbe passare chi avevi
  // bloccato finché lo store non caricava.
  idratato: boolean
  block: (owner: string, target: string) => void
  unblock: (owner: string, target: string) => void
  isBlocked: (owner: string, target: string) => boolean
  listBlocked: (owner: string) => string[]
  // Rimpiazza l'intera lista di un'identità, usato dal pull della mute list
  // remota (NIP-51) come sorgente di verità replaceable, vedi nip51Mute.
  setBlocked: (owner: string, list: string[]) => void
}

const STORAGE_NAME = 'flectos-blocked-users'

export const useBlockStore = create<BlockStore>()(
  persist(
    (set, get) => ({
      blocked: {},
      idratato: false,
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
      isBlocked: (owner, target) =>
        get().idratato ? (get().blocked[owner] ?? []).includes(target) : true,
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
      name: STORAGE_NAME,
      ...identityScopedPersist<BlockStore>(STORAGE_NAME, () => ({ blocked: {}, idratato: false }), {
        // partialize: `idratato` è stato, non dati, non deve sopravvivere a un
        // reload come `true` (riaprendo la finestra la lista è di nuovo non letta).
        onRehydrateStorage: () => (state, error) => {
          // Il flag va alzato solo quando i dati sono stati letti DAVVERO.
          // Senza DB key `getItem` restituisce null anche quando il blob cifrato
          // c'è: per zustand è una reidratazione riuscita e senza errore, quindi
          // alzare il flag qui riapriva esattamente la finestra fail-open che
          // F-41 chiude, verificato il 2026-09-12, `idratato` diventava true al
          // boot, prima della chiave, e isBlocked rispondeva false per tutti.
          // Solo lo storage sa distinguere «non c'è niente» da «non riesco a
          // leggerlo»: glielo chiediamo.
          //
          // Su errore di lettura invece il flag va alzato: restare fail-closed
          // per sempre equivarrebbe a un blocco totale silenzioso.
          if (error == null && hasUnreadableBlob(STORAGE_NAME)) return
          // Mutazione in place e NON setState: `api.setState` del middleware
          // persist riscrive sempre lo storage, e al boot (senza chiave) quel
          // write finisce in chiaro, oltre a sporcare la suite con
          // "localStorage is not defined". Nessun consumatore è sottoscritto a
          // questo store (passano tutti da getState()), quindi non serve
          // notificare. Stesso schema di authStore.onRehydrateStorage.
          // Sul percorso d'errore zustand passa `state` undefined: getState()
          // restituisce comunque l'oggetto vivo, ed è l'unico modo di alzare il
          // flag SENZA passare da setState, che riscriverebbe lo storage anche
          // lì, cioè proprio dove la scrittura ha appena fallito.
          const vivo = state ?? useBlockStore.getState()
          vivo.idratato = true
        },
      }),
      partialize: (state) => ({ blocked: state.blocked }),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (cifratura at-rest #11).
registerRehydrate(() => { useBlockStore.persist.rehydrate() })
