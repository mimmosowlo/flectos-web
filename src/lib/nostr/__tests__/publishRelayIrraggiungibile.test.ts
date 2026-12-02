// Un relay irraggiungibile NON e' una pubblicazione riuscita.
//
// Con nostr-tools 2.23.x SimplePool.publish() risolveva con "connection
// failure: ..." invece di rigettare, e ovunque si contava un esito "fulfilled"
// come consegna: con la rete giu' un messaggio risultava inviato, l'escrow della
// chiave del database e le passkey potevano credersi pubblicati. Per un periodo
// lo ha corretto uno strato nostro (lib/nostr/pool.ts); dalla 2.25 lo fa la
// libreria, e lo strato e' stato tolto. Questo test tiene ferma la garanzia:
// se una versione futura (o un ritorno indietro) la rompe, diventa rosso.
// Prova con la VERA SimplePool contro una porta chiusa.

import { describe, expect, it } from 'vitest'
import { SimplePool, finalizeEvent, generateSecretKey } from 'nostr-tools'

describe('SimplePool.publish con un relay irraggiungibile', () => {
  it('rigetta, cosi\' Promise.any e allSettled non lo contano come consegna', async () => {
    const pool = new SimplePool()
    const evento = finalizeEvent(
      { kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'x' }, generateSecretKey(),
    )
    const esiti = await Promise.allSettled(pool.publish(['ws://127.0.0.1:9/'], evento))
    pool.destroy()
    expect(esiti[0].status).toBe('rejected')
  })
})
