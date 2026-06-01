import { create } from 'zustand'

export type RelayStatus = 'connecting' | 'connected' | 'error'

interface RelayStatusStore {
  statuses: Record<string, RelayStatus>
  setStatus: (url: string, status: RelayStatus) => void
  clearAll: () => void
}

export const useRelayStatusStore = create<RelayStatusStore>((set) => ({
  statuses: {},
  setStatus: (url, status) =>
    set((s) => ({ statuses: { ...s.statuses, [url]: status } })),
  clearAll: () => set({ statuses: {} }),
}))
