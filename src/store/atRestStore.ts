import { create } from 'zustand'

/**
 * La cifratura at-rest è ATTIVA nelle impostazioni ma non è riuscita a
 * sbloccarsi in questa sessione?
 *
 * `ensureRemoteDbKeyReady` segnala timeout o fallimenti senza scrivere in
 * chiaro implicitamente. Le nuove scritture restano in memoria finché la
 * chiave arriva o l’utente sceglie esplicitamente la modalità in chiaro.
 * Lo stato e il contatore rendono visibile il mancato salvataggio sul device.
 *
 * Stato di RUNTIME, quindi non persistito: al riavvio si ritenta e la verità va
 * ricalcolata da capo, non ereditata da ieri.
 */
interface AtRestState {
  /** true = richiesta ma non attiva adesso. */
  degradato: boolean
  /** Perché, per l'avviso e per i log. */
  motivo: string | null
  segnalaDegrado: (motivo: string) => void
  segnalaAttiva: () => void
  /**
   * L'utente ha scelto ESPLICITAMENTE di salvare in chiaro su questo dispositivo
   * (FL-06, audit 2026-09-21). Prima del fix era il comportamento AUTOMATICO:
   * senza chiave si scriveva in chiaro e basta. Ora senza chiave si rinvia, e
   * scrivere in chiaro richiede questo consenso.
   *
   * Di SESSIONE e non persistito, di proposito: è una riduzione di protezione, e
   * chiederla di nuovo dopo un riavvio è la parte "deliberata". Al riavvio si
   * ritenta lo sblocco, che è la strada giusta.
   */
  plaintextOptIn: boolean
  setPlaintextOptIn: (v: boolean) => void
  /** Scritture in attesa della chiave, per non rendere muto il rinvio. */
  inCoda: number
  setInCoda: (n: number) => void
  /**
   * La cifratura at-rest è stata CHIESTA su questo dispositivo (vedi
   * `atRestRequestedFor`). Distingue "non ancora sbloccata" da "non richiesta":
   * senza questa distinzione, un login remoto con l'opzione SPENTA si vedrebbe
   * rinviare ogni scrittura per sempre, perché la chiave non arriverà mai.
   */
  richiesta: boolean
  setRichiesta: (v: boolean) => void
}

export const useAtRestStore = create<AtRestState>((set) => ({
  degradato: false,
  motivo: null,
  plaintextOptIn: false,
  inCoda: 0,
  richiesta: false,
  segnalaDegrado: (motivo) => set({ degradato: true, motivo }),
  segnalaAttiva: () => set({ degradato: false, motivo: null }),
  setPlaintextOptIn: (v) => set({ plaintextOptIn: v }),
  setInCoda: (n) => set({ inCoda: n }),
  setRichiesta: (v) => {
    const cambia = useAtRestStore.getState().richiesta !== v
    set({ richiesta: v })
    // Se la cifratura NON è (più) richiesta, le scritture rinviate possono
    // finalmente essere eseguite in chiaro: è il comportamento voluto, non un
    // degrado. L'import è dinamico per non creare un ciclo a livello di modulo
    // (atRestPolicy importa questo store).
    if (cambia && !v) {
      void import('../lib/db/atRestPolicy').then((m) => m.flushDeferredWrites())
    }
  },
}))
