import { create } from 'zustand'

// Stato dell'aggiornamento PWA (#15). registerSW gira in main.tsx FUORI da React,
// quindi passa qui lo stato: il banner React lo legge e, al click, chiama update()
// → updateSW(true) → SKIP_WAITING al service worker → reload.
interface SWUpdateState {
  needRefresh: boolean
  update: (() => void) | null
  notifyNeedRefresh: (update: () => void) => void
  dismiss: () => void
}

export const useSWUpdateStore = create<SWUpdateState>((set) => ({
  needRefresh: false,
  update: null,
  notifyNeedRefresh: (update) => set({ needRefresh: true, update }),
  // "Più tardi": nasconde il banner per questa sessione. Il SW resta in waiting
  // e si attiva da solo alla prossima chiusura di tutti i tab (comportamento SW
  // standard), quindi l'update arriva comunque al rilancio successivo.
  dismiss: () => set({ needRefresh: false }),
}))
