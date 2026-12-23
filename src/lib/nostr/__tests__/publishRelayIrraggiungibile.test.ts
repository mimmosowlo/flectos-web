// Un relay irraggiungibile NON e' una pubblicazione riuscita.
//
// Con nostr-tools 2.23.x SimplePool.publish() risolveva con "connection
// failure: ..." invece di rigettare, e ovunque si contava un esito "fulfilled"
// come consegna: con la rete giu' un messaggio risultava inviato, l'escrow della
// chiave del database e le passkey potevano credersi pubblicati. Per un periodo
// lo ha corretto uno strato nostro (lib/nostr/pool.ts); dalla 2.25 lo fa la
// libreria, e lo strato e' stato tolto. Questo test tiene ferma la garanzia:
// se una versione futura (o un ritorno indietro) la rompe, diventa rosso.
// Prova con la VERA SimplePool contro un socket che fallisce la connessione
// (WebSocket conforme alla spec del browser: con la WebSocket nativa undici di
// Node 22, `ws.close()` dentro `ws.onerror` in nostr-tools 2.26.1 rientra
// sincronicamente in `onerror` fino a stack overflow).

import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'
import { SimplePool, useWebSocketImplementation } from 'nostr-tools/pool'

class SocketIrraggiungibile {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: ((ev: unknown) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    setTimeout(() => {
      if (this.readyState === 3) return
      this.readyState = 3
      this.onerror?.()
    }, 0)
  }
  close() { this.readyState = 3 }
  send() {}
}

describe('SimplePool.publish con un relay irraggiungibile', () => {
  it('rigetta, cosi\' Promise.any e allSettled non lo contano come consegna', async () => {
    useWebSocketImplementation(SocketIrraggiungibile)
    const pool = new SimplePool()
    try {
      const evento = finalizeEvent(
        { kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'x' }, generateSecretKey(),
      )
      const esiti = await Promise.allSettled(pool.publish(['wss://relay.non-esiste.invalid/'], evento))
      expect(esiti[0].status).toBe('rejected')
    } finally {
      pool.destroy()
      useWebSocketImplementation(globalThis.WebSocket)
    }
  })
})
