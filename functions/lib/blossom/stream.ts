// Corpo di lunghezza FISSA per le put su R2.
//
// R2 accetta soltanto stream di lunghezza NOTA. `request.body` ce l'ha (gliela
// da' il Content-Length), ma `pipeThrough(new TransformStream(...))` la perde:
// `bucket.put` lancia allora un TypeError — "Provided readable stream must have
// a known length" — che il chiamante scambiava per byte non corrispondenti
// all'hash. Risultato: OGNI upload valido rifiutato con 400 hash_mismatch.
// Regressione entrata col cap sullo stream (#19 su mirror, F-08 su upload).
//
// FixedLengthStream risolve entrambe le cose in una: mantiene la lunghezza nota
// per R2 ed E' essa stessa il tetto duro, perche' scriverci piu' byte di quelli
// dichiarati la fa fallire. Non serve piu' contare i chunk a mano.

export interface FixedBody {
  readable: ReadableStream<Uint8Array>
  /** Da attendere DOPO la put: e' qui che emerge un body oltre il dichiarato. */
  drained: Promise<void>
}

/**
 * Incanala `body` in uno stream di lunghezza dichiarata `length`, pronto per R2.
 *
 * Il pump gira in parallelo alla put — deve, altrimenti si blocca: R2 legge
 * mentre noi scriviamo. L'errore non va perso ma nemmeno lanciato qui, o
 * diventerebbe un rifiuto non gestito: lo si raccoglie in `drained`.
 */
export function fixedLengthBody(body: ReadableStream<Uint8Array>, length: number): FixedBody {
  const fls = new FixedLengthStream(length)
  const drained = body.pipeTo(fls.writable).catch(() => {})
  return { readable: fls.readable, drained }
}

/**
 * True se la put e' fallita perche' il body superava la lunghezza dichiarata.
 *
 * Serve a non dire "hash sbagliato" a chi ha semplicemente mandato piu' byte di
 * quanti ne aveva annunciati: sono due difetti diversi e vanno riportati come
 * tali, altrimenti la diagnosi parte dalla parte sbagliata.
 */
export function isOverLength(err: unknown): boolean {
  return /too many bytes/i.test(String((err as { message?: unknown } | null)?.message ?? ''))
}
