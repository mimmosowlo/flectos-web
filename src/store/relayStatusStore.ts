import { create } from 'zustand'

export type RelayStatus = 'connecting' | 'connected' | 'error'

interface RelayStatusStore {
  statuses: Record<string, RelayStatus>
  setStatus: (url: string, status: RelayStatus) => void
  remove: (url: string) => void
  clearAll: () => void
}

export const useRelayStatusStore = create<RelayStatusStore>((set) => ({
  statuses: {},
  setStatus: (url, status) =>
    set((s) => ({ statuses: { ...s.statuses, [url]: status } })),
  // Rimuove lo stato di un singolo relay (es. inbox disattivato/stop): evita voci
  // stantie quando il relay non è più monitorato.
  remove: (url) =>
    set((s) => {
      if (!(url in s.statuses)) return s
      const next = { ...s.statuses }
      delete next[url]
      return { statuses: next }
    }),
  clearAll: () => set({ statuses: {} }),
}))
