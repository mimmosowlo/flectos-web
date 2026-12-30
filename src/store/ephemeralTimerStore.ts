import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ownerSlicedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

// Timer dei messaggi effimeri (NIP-40), per-conversazione. Il valore è la durata in
// secondi: i messaggi inviati in quella conversazione ricevono un tag `expiration`
// sul gift wrap esterno (created_at + secondi) e vengono cancellati lato client dopo
// la scadenza. 0 / assente = disattivato. Vedi docs/wire-format.md e lib/nostr/nip17.
//
// Il timer è condiviso col peer tramite un rumor di controllo (type:"ephemeral_timer").
// I gift wrap ri-arrivano dai relay in ordine NON deterministico (NIP-59 randomizza i
// timestamp del wrap/seal), perciò salviamo anche il created_at del RUMOR (che è reale,
// non randomizzato) e applichiamo solo l'intento più recente: senza questa guardia il
// timer potrebbe "tornare indietro" a un valore vecchio a ogni reload.
//
// Scoping per owner pubkey (storage condiviso tra identità del device).
interface TimerEntry {
  seconds: number
  ts: number // created_at (reale) dell'ultimo comando applicato
}
interface EphemeralTimerStore {
  timers: Record<string, Record<string, TimerEntry>> // owner → { peer: entry }
  getTimer: (owner: string, peer: string) => number
  // Applica il timer solo se `ts` è >= a quello già registrato (last-write-wins reale).
  setTimer: (owner: string, peer: string, seconds: number, ts: number) => void
  clearOwner: (owner: string) => void
}

export const MAX_EPHEMERAL_SECONDS = 365 * 86_400

export function isValidEphemeralSeconds(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_EPHEMERAL_SECONDS
  )
}

const STORAGE_NAME = 'flectos-ephemeral-timers'
const MAP_FIELDS = ['timers'] as const

export const useEphemeralTimerStore = create<EphemeralTimerStore>()(
  persist(
    (set, get) => ({
      timers: {},
      getTimer: (owner, peer) => get().timers[owner]?.[peer]?.seconds ?? 0,
      setTimer: (owner, peer, seconds, ts) =>
        set((state) => {
          if (!Number.isFinite(seconds) || seconds < 0) return state
          const clamped = Math.min(Math.floor(seconds), MAX_EPHEMERAL_SECONDS)
          const cur = state.timers[owner]?.[peer]
          if (cur && ts < cur.ts) return state // comando più vecchio: ignora
          if (cur && cur.seconds === clamped && cur.ts === ts) return state
          return {
            timers: {
              ...state.timers,
              [owner]: { ...(state.timers[owner] ?? {}), [peer]: { seconds: clamped, ts } },
            },
          }
        }),
      clearOwner: (owner) =>
        set((state) => {
          if (!(owner in state.timers)) return state
          const { [owner]: _removed, ...rest } = state.timers
          return { timers: rest }
        }),
    }),
    {
      name: STORAGE_NAME,
      ...ownerSlicedPersist<EphemeralTimerStore>(STORAGE_NAME, () => ({ timers: {} }), MAP_FIELDS),
      partialize: (state) => ({ timers: state.timers }),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (PRIV-11).
registerRehydrate(() => { useEphemeralTimerStore.persist.rehydrate() })
