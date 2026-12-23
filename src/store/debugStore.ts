import { create } from 'zustand'

/** Remote-signer diagnostics still consumed by Settings and the chat status. */
export interface Nip46LogEntry {
  ts: number
  level: 'info' | 'error'
  text: string
}

interface DebugStore {
  nip46Logs: Nip46LogEntry[]
  nip46AuthPending: boolean
  logNip46: (level: 'info' | 'error', text: string) => void
  setNip46AuthPending: (value: boolean) => void
  clearNip46: () => void
}

export const useDebugStore = create<DebugStore>((set) => ({
  nip46Logs: [],
  nip46AuthPending: false,
  logNip46: (level, text) => set((s) => ({
    nip46Logs: [{ ts: Math.floor(Date.now() / 1000), level, text }, ...s.nip46Logs].slice(0, 100),
  })),
  setNip46AuthPending: (value) => set({ nip46AuthPending: value }),
  clearNip46: () => set({ nip46Logs: [], nip46AuthPending: false }),
}))
