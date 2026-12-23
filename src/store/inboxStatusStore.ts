import { create } from 'zustand'

/** Stato runtime per identità: un errore quota non deve sparire nel log. */
export const useInboxStatusStore = create<{
  full: Record<string, boolean>
  setFull: (pubkey: string, full: boolean) => void
}>((set) => ({
  full: {},
  setFull: (pubkey, full) => set(state => ({ full: { ...state.full, [pubkey]: full } })),
}))
