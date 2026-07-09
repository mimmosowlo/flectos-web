import { create } from 'zustand'

// Reazioni (NIP-25 kind:7) in-memory, NON persistite: si ricostruiscono dai gift
// wrap ri-sincronizzati dai relay ad ogni caricamento (durata best-effort,
// accettabile per un'emoji). Vedi docs/wire-format.md.
//
// Chiave = rumorId del messaggio target (globalmente unico tra i client). Per ogni
// messaggio teniamo l'ultima reazione per autore: in un DM al massimo due (tu + peer).
//
// Ordinamento: i gift wrap arrivano dai relay in ordine NON deterministico (NIP-59
// randomizza i timestamp del wrap). Per applicare la reazione più RECENTE quando un
// autore la cambia (es. 👍 → ❤️), teniamo il created_at REALE del rumor e applichiamo
// solo se >= a quello registrato — senza questa guardia una reazione vecchia in arrivo
// tardivo sovrascriverebbe quella nuova.
interface ReactionEntry {
  emoji: string
  ts: number // created_at (reale) del rumor kind:7
}
interface ReactionStore {
  byRumor: Record<string, Record<string, ReactionEntry>> // rumorId → { senderPubkey: entry }
  setReaction: (rumorId: string, sender: string, emoji: string, ts: number) => void
  removeReaction: (rumorId: string, sender: string) => void
  reset: () => void
}

export const useReactionStore = create<ReactionStore>((set) => ({
  byRumor: {},
  setReaction: (rumorId, sender, emoji, ts) =>
    set((state) => {
      const cur = state.byRumor[rumorId] ?? {}
      const prev = cur[sender]
      if (prev && ts < prev.ts) return state // reazione più vecchia: ignora
      if (prev && prev.emoji === emoji && prev.ts === ts) return state
      return { byRumor: { ...state.byRumor, [rumorId]: { ...cur, [sender]: { emoji, ts } } } }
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
