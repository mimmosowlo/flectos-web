// FL-06 (audit 2026-09-21): la cifratura at-rest era FAIL-OPEN.
//
// Con signer remoto (NIP-07/46) la DB key può non arrivare: il setup ha un timeout
// di 8 secondi e, quando scade, `clearDbKey()` azzera la chiave. Da lì in poi ogni
// scrittura finiva in IndexedDB IN CHIARO mentre l'impostazione diceva "cifratura
// attiva". E non era solo il caso del timeout: finché il signer non risponde la
// chiave non c'è, quindi il chiaro era lo STATO DI PARTENZA, non un'eccezione.
//
// Qui si toglie la decisione implicita. Tre modi, e uno solo scrive:
//
//   encrypt   la chiave c'è: si cifra (percorso normale);
//   defer     la chiave non c'è e l'utente NON ha acconsentito al chiaro: la
//             scrittura va in CODA e parte da sola quando la chiave arriva. La
//             sessione resta usabile — i messaggi sono in memoria e partono
//             comunque verso i relay — si rinvia solo la persistenza locale;
//   plaintext l'utente ha scelto ESPLICITAMENTE di salvare in chiaro su questo
//             dispositivo: è l'opt-in che prima era il comportamento automatico.
//
// Costo dichiarato, perché è un compromesso e non un regalo: se l'app viene chiusa
// prima che la chiave arrivi, le scritture rimaste in coda non sono mai state
// salvate su QUESTO dispositivo. Il caso normale è un signer che risponde entro
// pochi secondi, e il messaggio è già stato consegnato ai relay. Una scelta
// implicita che perde dati in silenzio resta peggiore di una esplicita che li
// perde solo se chiudi subito.
import { useAtRestStore } from '../../store/atRestStore'
import type { LoginMethod } from '../../store/authStore'

export type AtRestWriteMode = 'encrypt' | 'defer' | 'plaintext'

/**
 * La cifratura at-rest è stata CHIESTA su questo dispositivo?
 *
 * Non è la stessa domanda di "la chiave è pronta", ed è la differenza che evita
 * una regressione: per un login remoto con l'opzione SPENTA il chiaro è il
 * comportamento VOLUTO, non un degrado. Rinviare le scritture in quel caso
 * significherebbe non salvare mai nulla.
 *
 * - login locali (generated/nsec): la chiave si deriva dalla privkey, quindi la
 *   cifratura è richiesta per costruzione (l'opzione in Impostazioni riguarda i
 *   signer remoti, dove la chiave non è derivabile);
 * - login remoti: dipende dall'opzione;
 * - non loggato: no.
 */
export function atRestRequestedFor(
  loginMethod: LoginMethod | null,
  encryptAtRestRemote: boolean,
): boolean {
  if (!loginMethod) return false
  if (loginMethod === 'nip07' || loginMethod === 'nip46') return encryptAtRestRemote
  return true
}

/**
 * Decisione PURA: cosa fare di una scrittura at-rest adesso.
 * Estratta perché è la regola di sicurezza del fix, e va testata senza IndexedDB.
 */
export function atRestWriteMode(args: {
  hasKey: boolean
  /** L'utente ha chiesto la cifratura at-rest su questo dispositivo. */
  atRestRequested: boolean
  plaintextOptIn: boolean
}): AtRestWriteMode {
  if (args.hasKey) return 'encrypt'
  // Non richiesta: il chiaro è voluto (login remoto con l'opzione spenta, o
  // nessuna identità attiva). Rinviare qui sarebbe un guasto, non una protezione.
  if (!args.atRestRequested) return 'plaintext'
  return args.plaintextOptIn ? 'plaintext' : 'defer'
}

// ── Coda delle scritture rinviate ───────────────────────────────────────────
//
// In memoria, di proposito: la coda non sopravvive al riavvio, perché al riavvio
// si ritenta lo sblocco e la verità va ricalcolata da capo (stessa scelta dello
// store di postura, che infatti non è persistito).

type DeferredWrite = () => Promise<void>
const coda: DeferredWrite[] = []
let inCorso = false

/** Quante scritture aspettano la chiave: lo mostra la UI, un limite non deve essere muto. */
export function deferredWriteCount(): number {
  return coda.length
}

/**
 * Accoda una scrittura che non si può ancora cifrare, invece di scriverla in chiaro.
 *
 * Chi accoda passa una chiusura che ri-esegue la scrittura ORIGINALE: quando la
 * chiave arriva (o quando l'utente acconsente al chiaro) la funzione rivaluta il
 * modo e si comporta di conseguenza, senza duplicare la logica.
 */
export function deferWrite(op: DeferredWrite): void {
  coda.push(op)
  useAtRestStore.getState().setInCoda(coda.length)
}

/**
 * Esegue le scritture in coda, in ordine di arrivo (l'ordine conta: un aggiornamento
 * dopo la creazione). Non lancia: una scrittura fallita non deve bloccare le
 * successive né far fallire uno sblocco che è già riuscito.
 * Ritorna quante ne ha eseguite.
 */
export async function flushDeferredWrites(): Promise<number> {
  if (inCorso || coda.length === 0) return 0
  inCorso = true
  let fatte = 0
  // Si processa SOLO quello che c'era all'inizio. Un'operazione che si ri-accoda
  // (tipico: la chiave non c'e' piu' perche' nel frattempo e' stato fatto logout)
  // deve RESTARE in coda per il prossimo flush, non far girare questo ciclo
  // all'infinito.
  let daFare = coda.length
  try {
    while (daFare-- > 0 && coda.length > 0) {
      const op = coda.shift()!
      try {
        await op()
        fatte++
      } catch (e) {
        console.warn('[atRest] scrittura in coda fallita (la coda prosegue):', e)
      }
      useAtRestStore.getState().setInCoda(coda.length)
    }
  } finally {
    inCorso = false
    useAtRestStore.getState().setInCoda(coda.length)
  }
  return fatte
}

/**
 * Butta via la coda senza eseguirla.
 *
 * Serve al CAMBIO DI IDENTITÀ (logout): le scritture in coda appartengono
 * all'identità che se ne sta andando, e flusharle dopo il login di un'altra
 * significherebbe scrivere i dati di A nel database di B, cifrati con la chiave
 * di B. La coda vive in memoria, quindi un reload la azzera comunque: qui si
 * chiude la finestra fra logout e login nella stessa pagina.
 */
export function dropDeferredWrites(): void {
  coda.length = 0
  useAtRestStore.getState().setInCoda(0)
}

/** Solo per i test: come dropDeferredWrites, con anche `inCorso` azzerato. */
export function drainDeferredWritesForTest(): void {
  coda.length = 0
  inCorso = false
  useAtRestStore.getState().setInCoda(0)
}
