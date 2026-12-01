// SimplePool con un publish che dice la verita' sui relay irraggiungibili.
//
// In nostr-tools 2.23.x `SimplePool.publish()` RISOLVE (non rigetta) quando la
// connessione a un relay fallisce: la promessa vale la stringa
// "connection failure: ...". Ovunque si contava un esito "fulfilled" come
// "accettato" (Promise.any, allSettled + filter) un relay mai raggiunto valeva
// come consegna riuscita. Effetti concreti: con la rete giu' un messaggio
// diretto risultava inviato invece di "non inviato", la traccia di consegna
// segnava OK, e l'escrow della chiave del database o la passkey potevano
// credersi pubblicati senza esserlo.
//
// Qui quella stringa torna a essere un rifiuto, che e' cio' che nostr-tools fa
// dalla 2.25 ("SimplePool.publish() should reject, not resolve, on connection
// failure"). Con la libreria aggiornata questo strato non cambia nulla e si
// puo' togliere. Importare SimplePool da QUI, mai da 'nostr-tools'.

import { SimplePool as SimplePoolBase } from 'nostr-tools'

const CONNECTION_FAILURE = 'connection failure'

/** Un esito risolto che in realta' e' un relay mai raggiunto. */
export function eFallimentoDiConnessione(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(CONNECTION_FAILURE)
}

export class SimplePool extends SimplePoolBase {
  publish(...args: Parameters<SimplePoolBase['publish']>): Promise<string>[] {
    return super.publish(...args).map((p) =>
      p.then((value) => (eFallimentoDiConnessione(value) ? Promise.reject(new Error(value)) : value)),
    )
  }
}
