import { create } from 'zustand'

// Reazioni (NIP-25 kind:7) in-memory, NON persistite: si ricostruiscono dai gift
// wrap ri-sincronizzati dai relay ad ogni caricamento (durata best-effort,
// accettabile per un'emoji). Vedi docs/wire-format.md.
//
// Chiave = rumorId del messaggio target (globalmente unico tra i client). Per ogni
// messaggio teniamo l'ultima reazione per autore: in un DM al massimo due (tu + peer).
interface ReactionStore {
  byRumor: Record<string, Record<string, string>> // rumorId → { senderPubkey: emoji }
  setReaction: (rumorId: string, sender: string, emoji: string) => void
  removeReaction: (rumorId: string, sender: string) => void
  reset: () => void
}

export const useReactionStore = create<ReactionStore>((set) => ({
  byRumor: {},
  setReaction: (rumorId, sender, emoji) =>
    set((state) => {
      const cur = state.byRumor[rumorId] ?? {}
      if (cur[sender] === emoji) return state
      return { byRumor: { ...state.byRumor, [rumorId]: { ...cur, [sender]: emoji } } }
    }),
  removeReaction: (rumorId, sender) =>
    set((state) => {
      const cur = state.byRumor[rumorId]
      if (!cur || !(sender in cur)) return state
      const { [sender]: _, ...rest } = cur
      return { byRumor: { ...state.byRumor, [rumorId]: rest } }
    }),
  reset: () => set({ byRumor: {} }),
}))
