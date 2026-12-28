import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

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

export const useEphemeralTimerStore = create<EphemeralTimerStore>()(
  persist(
    (set, get) => ({
      timers: {},
      getTimer: (owner, peer) => get().timers[owner]?.[peer]?.seconds ?? 0,
      setTimer: (owner, peer, seconds, ts) =>
        set((state) => {
          const cur = state.timers[owner]?.[peer]
          if (cur && ts < cur.ts) return state // comando più vecchio: ignora
          if (cur && cur.seconds === seconds && cur.ts === ts) return state
          return {
            timers: {
              ...state.timers,
              [owner]: { ...(state.timers[owner] ?? {}), [peer]: { seconds, ts } },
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
      name: 'flectos-ephemeral-timers',
      storage: createJSONStorage(() => localStorage),
    }
  )
)
