import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ownerSlicedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Tombstone persistente dei messaggi eliminati "per tutti" (NIP-09 kind:5 wrappato).
//
// Serve perché il gift wrap del messaggio originale resta sui relay e verrebbe
// ri-consegnato al reload: senza tombstone il messaggio riapparirebbe. Se il delete
// arriva PRIMA del messaggio, il tombstone lo sopprime al suo arrivo.
//
// Registriamo anche l'autore del delete (deleterPubkey): un kind:5 può eliminare
// SOLO i messaggi del proprio autore. Alla ricezione del messaggio target lo
// sopprimiamo solo se il deleter È l'autore, così un peer non può far sparire
// messaggi che non ha scritto lui.
//
// ── FL-37: l'insieme dei deleter, non un vincitore ────────────────────────
//
// Prima era `rumorId → UN deleter`, e `markDeleted` sovrascriveva: un kind:5 di
// un ESTRANO per lo stesso rumorId (l'id viaggia nei tag `e` di risposte e
// inoltri, quindi chiunque lo conosca può inviarlo) cancellava il fatto
// registrato dall'autore. Da lì in poi il controllo "il deleter è l'autore?" non
// scattava più e il messaggio eliminato RICOMPARIVA alla ri-consegna del gift
// wrap. Ora per un rumorId si registrano TUTTI i richiedenti e si chiede
// `isDeletedBy(owner, rumorId, autore)`, cioè il fatto dell'autore non è
// cancellabile da nessuno.
//
// L'alternativa "vince il primo" avrebbe il difetto opposto: un estraneo registra
// per primo e impedisce alla cancellazione vera di funzionare.
//
// Scoping per owner pubkey (storage condiviso tra identità del device). Vedi
// leftGroupsStore per lo stesso pattern.
interface DeletedMessagesStore {
  deleted: Record<string, Record<string, string[]>> // owner → { rumorId: [deleterPubkey] }
  markDeleted: (owner: string, rumorId: string, deleter: string) => void
  clearOwner: (owner: string) => void
  isDeletedBy: (owner: string, rumorId: string, deleter: string) => boolean
}

/** La forma persistita PRIMA di FL-37: `rumorId → un solo deleter`. */
export interface PersistitoTombstoneV1 {
  deleted?: Record<string, Record<string, unknown>>
}

/**
 * Porta i tombstone persistiti alla forma nuova (insieme di deleter). PURA.
 *
 * Serve perché il vecchio formato salvava una STRINGA dove ora serve un array: se
 * la si leggesse com'è, `isDeletedBy` su una stringa farebbe un confronto per
 * sottostringa — un deleter sbagliato potrebbe combaciare con un prefisso di
 * quello giusto. Un dato che cambia forma va convertito, non interpretato.
 */
export function migraTombstoneV1(persistito: unknown): { deleted: Record<string, Record<string, string[]>> } {
  const out: Record<string, Record<string, string[]>> = {}
  const prima = (persistito as PersistitoTombstoneV1 | null)?.deleted
  if (!prima || typeof prima !== 'object') return { deleted: out }
  for (const [owner, perRumor] of Object.entries(prima)) {
    if (!perRumor || typeof perRumor !== 'object') continue
    const convertito: Record<string, string[]> = {}
    for (const [rumorId, valore] of Object.entries(perRumor)) {
      // Forma nuova (già un array): si tiene. Forma vecchia (stringa): un elemento.
      if (Array.isArray(valore)) {
        const deleter = valore.filter((v): v is string => typeof v === 'string' && v.length > 0)
        if (deleter.length) convertito[rumorId] = Array.from(new Set(deleter))
      } else if (typeof valore === 'string' && valore.length > 0) {
        convertito[rumorId] = [valore]
      }
      // Qualunque altra cosa si scarta: un tombstone corrotto non deve poter
      // sopprimere un messaggio.
    }
    if (Object.keys(convertito).length) out[owner] = convertito
  }
  return { deleted: out }
}

const STORAGE_NAME = 'flectos-deleted-messages'
const MAP_FIELDS = ['deleted'] as const

export const useDeletedMessagesStore = create<DeletedMessagesStore>()(
  persist(
    (set, get) => ({
      deleted: {},
      markDeleted: (owner, rumorId, deleter) =>
        set((state) => {
          const cur = state.deleted[owner] ?? {}
          const deleterDi = cur[rumorId] ?? []
          // Idempotente: la ri-consegna dello stesso kind:5 non deve far crescere
          // l'elenco.
          if (deleterDi.includes(deleter)) return state
          return { deleted: { ...state.deleted, [owner]: { ...cur, [rumorId]: [...deleterDi, deleter] } } }
        }),
      clearOwner: (owner) =>
        set((state) => {
          if (!(owner in state.deleted)) return state
          const { [owner]: _removed, ...rest } = state.deleted
          return { deleted: rest }
        }),
      isDeletedBy: (owner, rumorId, deleter) =>
        (get().deleted[owner]?.[rumorId] ?? []).includes(deleter),
    }),
    {
      name: STORAGE_NAME,
      // v2: da "un deleter per rumorId" a "l'insieme dei deleter" (FL-37). La
      // migrazione gira nel `merge` sui dati decifrati prima dello slicing per
      // owner: senza, i tombstone V1 resterebbero stringhe.
      version: 2,
      // Passthrough: Zustand scarta lo stato quando `version` sale senza `migrate`.
      // La conversione vera V1→V2 avviene nel `merge` sui dati decifrati dal marker
      // prima dello slicing per owner.
      migrate: (persisted) => persisted as Partial<DeletedMessagesStore>,
      ...ownerSlicedPersist<DeletedMessagesStore>(STORAGE_NAME, () => ({ deleted: {} }), MAP_FIELDS, {
        version: 2,
        normalize: (persistito) => migraTombstoneV1(persistito),
      }),
      partialize: (state) => ({ deleted: state.deleted }),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (PRIV-11).
registerRehydrate(() => { useDeletedMessagesStore.persist.rehydrate() })
