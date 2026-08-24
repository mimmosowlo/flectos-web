import { create } from 'zustand'

/** Esito della pubblicazione su UN relay. */
export interface RelayOutcome {
  relay: string
  ok: boolean
  /** Motivo del rifiuto, così com'è arrivato dal relay. Presente solo se !ok. */
  reason?: string
}

export interface DeliveryTrace {
  /** Relay su cui abbiamo PUBBLICATO, con l'esito di ciascuno. */
  sent?: RelayOutcome[]
  /** Relay da cui l'evento è ARRIVATO (SimplePool.seenOn). */
  seen?: string[]
  /**
   * DM-relay del destinatario trovati dalla discovery (kind:10050), e da dove.
   * Serve a distinguere "non ho pubblicato sull'inbox" da "non sapevo che
   * esistesse": senza, i due casi sono indistinguibili nel pannello e la diagnosi
   * si riduce a indovinare.
   */
  discovery?: { relays: string[]; source: string }
  /** Ultimo aggiornamento, per l'ordinamento e la potatura. */
  at: number
}

// Quante tracce tenere. Sono diagnostica, non dati: oltre questa soglia si
// buttano le più vecchie invece di far crescere la memoria senza limite.
const CAP = 400

interface DeliveryTraceStore {
  traces: Record<string, DeliveryTrace>
  /**
   * id mostrato in chat → id dell'evento che è stato davvero pubblicato.
   * È un PUNTATORE, risolto in lettura, non una copia: la traccia viene scritta
   * quando i relay rispondono, cioè dopo che l'alias è stato registrato. Copiando
   * si copierebbe il vuoto.
   */
  aliases: Record<string, string>
  recordSent: (id: string, outcomes: RelayOutcome[]) => void
  recordSeen: (id: string, relays: string[]) => void
  recordDiscovery: (id: string, relays: string[], source: string) => void
  /**
   * Lega l'id mostrato in chat a quello dell'evento pubblicato.
   * Parametro a oggetto di proposito: due stringhe posizionali sono identiche per
   * il compilatore, e invertirle non da' alcun errore — il pannello mostra la
   * traccia sbagliata e sembra solo che manchino i dati. E' successo davvero.
   */
  alias: (ids: { displayed: string; published: string }) => void
  get: (id: string) => DeliveryTrace | undefined
  clear: () => void
}

function prune(traces: Record<string, DeliveryTrace>): Record<string, DeliveryTrace> {
  const keys = Object.keys(traces)
  if (keys.length <= CAP) return traces
  const sorted = keys.sort((a, b) => traces[b].at - traces[a].at).slice(0, CAP)
  const out: Record<string, DeliveryTrace> = {}
  for (const k of sorted) out[k] = traces[k]
  return out
}

/**
 * Dove è passato ogni messaggio: su quali relay è stato pubblicato e con che
 * esito, e da quali è arrivato.
 *
 * Serve a rispondere a una domanda che altrimenti richiede la console del browser:
 * "questo messaggio è finito sull'inbox del destinatario, o no?". Senza, un push
 * mancante è indistinguibile da un relay che ha rifiutato in silenzio — ed è
 * costato giorni di tentativi alla cieca.
 *
 * Volutamente SOLO in memoria: è diagnostica, non contenuto. Si perde al reload,
 * e va bene così — non aggiunge nulla da proteggere sul disco.
 */
export const useDeliveryTraceStore = create<DeliveryTraceStore>((set, get) => ({
  traces: {},
  aliases: {},

  recordSent: (id, outcomes) =>
    set((s) => {
      // UNIONE per relay, non sostituzione: lo stesso evento viene pubblicato in
      // due riprese — prima sui relay noti, poi su quelli scoperti dopo (tipicamente
      // l'inbox del destinatario). Sostituendo, il pannello mostrerebbe solo la
      // seconda ripresa e sembrerebbe che i primi relay non fossero mai stati usati.
      const byRelay = new Map((s.traces[id]?.sent ?? []).map((o) => [o.relay, o]))
      for (const o of outcomes) byRelay.set(o.relay, o)
      return {
        traces: prune({ ...s.traces, [id]: { ...s.traces[id], sent: [...byRelay.values()], at: Date.now() } }),
      }
    }),

  recordSeen: (id, relays) =>
    set((s) => {
      // Unione: lo stesso evento arriva da più relay in momenti diversi, e ogni
      // arrivo aggiunge un'informazione invece di sostituirla.
      const prev = s.traces[id]?.seen ?? []
      const merged = [...new Set([...prev, ...relays])]
      return { traces: prune({ ...s.traces, [id]: { ...s.traces[id], seen: merged, at: Date.now() } }) }
    }),

  recordDiscovery: (id, relays, source) =>
    set((s) => ({
      traces: prune({ ...s.traces, [id]: { ...s.traces[id], discovery: { relays, source }, at: Date.now() } }),
    })),

  alias: ({ displayed, published }) =>
    set((s) => ({ aliases: { ...s.aliases, [displayed]: published } })),

  get: (id) => {
    const s = get()
    // L'ALIAS HA LA PRECEDENZA. Per un messaggio inviato esistono DUE tracce: la
    // copia per sé (salvata proprio con l'id mostrato in chat) e l'evento diretto
    // al destinatario. Cercando prima l'id diretto vincerebbe sempre la copia per
    // sé — che è pubblicata solo sui propri relay e quindi non dice nulla su dove
    // è finito il messaggio per l'altro.
    const aliased = s.aliases[id]
    return (aliased ? s.traces[aliased] : undefined) ?? s.traces[id]
  },

  clear: () => set({ traces: {}, aliases: {} }),
}))
