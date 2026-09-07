import { create } from 'zustand'

/**
 * La cifratura at-rest è ATTIVA nelle impostazioni ma non è riuscita a
 * sbloccarsi in questa sessione?
 *
 * `ensureRemoteDbKeyReady` non lancia mai per scelta: se il signer va in timeout
 * (8 s) o i relay non rispondono, azzera la DB key e l'app continua a funzionare
 * — scrivendo però corpi dei messaggi, URL dei media E le chiavi dei media in
 * chiaro in IndexedDB. L'unico segno era un `console.warn`, che nessun utente
 * vede: uno che ha acceso l'opzione resta convinto di essere protetto mentre non
 * lo è, e non c'è modo di accorgersene.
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
}

export const useAtRestStore = create<AtRestState>((set) => ({
  degradato: false,
  motivo: null,
  segnalaDegrado: (motivo) => set({ degradato: true, motivo }),
  segnalaAttiva: () => set({ degradato: false, motivo: null }),
}))
