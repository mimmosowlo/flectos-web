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
// solo se >= a quello registrato, senza questa guardia una reazione vecchia in arrivo
// tardivo sovrascriverebbe quella nuova.
interface ReactionEntry {
  emoji: string
  ts: number // created_at (reale) del rumor kind:7
  /**
   * La CONVERSAZIONE in cui la reazione è arrivata (FL-23): `g:<groupId>` o
   * `dm:<peer>`. La chiave si costruisce in `chat/contestoReazione.ts` e si
   * confronta al render: una reazione senza il suo contesto è una reazione che
   * può comparire dove non è stata messa.
   */
  contesto: string
}
interface ReactionStore {
  /**
   * FL-23: `rumorId → CONTESTO → { senderPubkey: entry }`.
   *
   * Il contesto è parte della chiave, non un campo da confrontare dopo: così due
   * conversazioni non possono interferire nemmeno se lo stesso autore reagisce
   * allo stesso id da due posti diversi (possibile solo per un id trapelato), e
   * il render è una lettura invece di un filtro.
   */
  byRumor: Record<string, Record<string, Record<string, ReactionEntry>>>
  setReaction: (rumorId: string, sender: string, emoji: string, ts: number, contesto: string) => void
  removeReaction: (rumorId: string, sender: string) => void
  reset: () => void
}

export const useReactionStore = create<ReactionStore>((set) => ({
  byRumor: {},
  // FL-23: il contesto entra nell'entry e non si perde. Se lo stesso autore
  // reagisce allo stesso id da due contesti diversi (possibile solo per un id
  // trapelato: la conversazione è una sola), l'ultima vince come per l'emoji:
  // il render mostra comunque solo quella del contesto giusto.
  setReaction: (rumorId, sender, emoji, ts, contesto) =>
    set((state) => {
      const perContesto = state.byRumor[rumorId] ?? {}
      const cur = perContesto[contesto] ?? {}
      const prev = cur[sender]
      if (prev && ts < prev.ts) return state // reazione più vecchia: ignora
      if (prev && prev.emoji === emoji && prev.ts === ts) return state
      return {
        byRumor: {
          ...state.byRumor,
          [rumorId]: { ...perContesto, [contesto]: { ...cur, [sender]: { emoji, ts, contesto } } },
        },
      }
    }),
  // Toglie la reazione di `sender` da TUTTI i contesti di quel messaggio: chi
  // chiama non ne conosce uno solo (è il "togli la mia reazione" della UI).
  removeReaction: (rumorId, sender) =>
    set((state) => {
      const perContesto = state.byRumor[rumorId]
      if (!perContesto) return state
      let toccato = false
      const nuovo: typeof perContesto = {}
      for (const [contesto, mappa] of Object.entries(perContesto)) {
        if (sender in mappa) {
          toccato = true
          const { [sender]: _, ...rest } = mappa
          if (Object.keys(rest).length > 0) nuovo[contesto] = rest
        } else {
          nuovo[contesto] = mappa
        }
      }
      if (!toccato) return state
      if (Object.keys(nuovo).length === 0) {
        const { [rumorId]: _omesso, ...resto } = state.byRumor
        return { byRumor: resto }
      }
      return { byRumor: { ...state.byRumor, [rumorId]: nuovo } }
    }),
  reset: () => set({ byRumor: {} }),
}))
