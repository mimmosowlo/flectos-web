// La forma del corpo d'errore dell'API, in un posto solo.
//
// L'API risponde `{ error: <codice> }` e, quando la frase deve interpolare un
// valore, `{ error: <codice>, dettaglio: <valore> }`. Il codice è un
// identificatore stabile di `codici.ts`; il testo che l'utente legge vive nel
// dizionario del client, che è l'unico posto in cui esiste una traduzione.
//
// Perché una funzione e non un oggetto scritto a mano in ogni endpoint: la forma
// del corpo è un CONTRATTO verso il client, e un contratto ripetuto in venti
// punti è un contratto che prima o poi diverge. Qui c'è una definizione sola.
import type { CodiceApi } from './codici'

export interface CorpoErrore {
  error: CodiceApi
  /** Il valore da interpolare nella frase, quando ce n'è uno. */
  dettaglio?: string
}

/**
 * Costruisce il corpo d'errore.
 *
 * `dettaglio` si omette del tutto quando non serve, invece di essere `null` o
 * stringa vuota: un campo presente e vuoto è un campo che il client deve
 * interpretare, e ogni interpretazione in più è un posto in cui sbagliare.
 */
export function corpoErrore(code: CodiceApi, dettaglio?: string): CorpoErrore {
  return dettaglio === undefined ? { error: code } : { error: code, dettaglio }
}
