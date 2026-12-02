// Riproduce con la VERA AbstractRelay di nostr-tools il relay che rifiuta
// l'AUTH NIP-42 (relay.damus.io, "relay needs serviceUrl to be configured
// before AUTH can work"). Senza contenimento il rifiuto diventava una
// "Unhandled Promise Rejection"; vedi contieniRifiutoAuthProattivo.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { AbstractRelay } from 'nostr-tools/abstract-relay'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'
import type { EventTemplate, VerifiedEvent } from 'nostr-tools'
import { contieniRifiutoAuthProattivo } from '../client'

const RIFIUTO = 'error: relay needs serviceUrl to be configured before AUTH can work'

/** WebSocket finto: apre subito, risponde OK false a ogni AUTH. */
class RelayCheRifiutaAuth {
  static ultimo: RelayCheRifiutaAuth | null = null
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: ((ev: unknown) => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) {
    RelayCheRifiutaAuth.ultimo = this
    setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0)
  }
  send(msg: string) {
    const [tipo, evt] = JSON.parse(msg) as [string, { id: string }]
    if (tipo === 'AUTH') setTimeout(() => this.riceve(['OK', evt.id, false, RIFIUTO]), 0)
  }
  riceve(data: unknown[]) { this.onmessage?.({ data: JSON.stringify(data) }) }
  close() { this.readyState = 3 }
}

const sk = generateSecretKey()
const firma = async (t: EventTemplate) => finalizeEvent(t, sk) as VerifiedEvent

async function relayConnesso(): Promise<AbstractRelay> {
  const relay = new AbstractRelay('wss://relay.example', {
    verifyEvent: (e): e is VerifiedEvent => !!e,
    websocketImplementation: RelayCheRifiutaAuth as unknown as typeof WebSocket,
  })
  await relay.connect()
  return relay
}

/** Rejection non gestite raccolte mentre gira `fn`. */
async function rejectionNonGestite(fn: () => Promise<void>): Promise<unknown[]> {
  const prese: unknown[] = []
  const handler = (r: unknown) => { prese.push(r) }
  process.on('unhandledRejection', handler)
  try {
    await fn()
    await new Promise((r) => setTimeout(r, 50))
  } finally {
    process.off('unhandledRejection', handler)
  }
  return prese
}

afterEach(() => { vi.restoreAllMocks() })

describe('AUTH proattivo rifiutato dal relay', () => {
  // Fino a nostr-tools 2.23.x questo stesso scenario lasciava una rejection non
  // gestita (il guasto che ha fatto nascere contieniRifiutoAuthProattivo). Dalla
  // 2.25 la libreria intercetta da sola il rifiuto dell'AUTH automatico. Il test
  // ora fa da guardia: se un aggiornamento reintroduce il guasto diventa rosso, e
  // il contenimento resta comunque al suo posto (test sotto).
  it('anche senza contenimento la libreria non lascia rejection non gestite', async () => {
    const prese = await rejectionNonGestite(async () => {
      const relay = await relayConnesso()
      relay.onauth = firma
      RelayCheRifiutaAuth.ultimo!.riceve(['AUTH', 'sfida'])
    })
    expect(prese).toEqual([])
  })

  it('col contenimento diventa un avviso, niente rejection', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prese = await rejectionNonGestite(async () => {
      const relay = await relayConnesso()
      contieniRifiutoAuthProattivo(relay)
      relay.onauth = firma
      RelayCheRifiutaAuth.ultimo!.riceve(['AUTH', 'sfida'])
    })
    expect(prese).toEqual([])
    expect(warn).toHaveBeenCalledWith('[NostrClient] AUTH proattivo rifiutato da', 'wss://relay.example/', RIFIUTO)
  })

  it('le altre chiamate ad auth() ricevono ancora l\'errore vero', async () => {
    const relay = await relayConnesso()
    contieniRifiutoAuthProattivo(relay)
    relay.onauth = firma
    RelayCheRifiutaAuth.ultimo!.riceve(['AUTH', 'sfida-senza-auto'])
    // Un signer diverso da relay.onauth (es. l'onauth di subscribeMany).
    const altro = async (t: EventTemplate) => firma(t)
    relay.onauth = undefined
    await expect(relay.auth(altro)).rejects.toThrow(RIFIUTO)
  })

  it('applicarlo due volte non annida i wrapper', async () => {
    const relay = await relayConnesso()
    contieniRifiutoAuthProattivo(relay)
    const primo = relay.auth
    contieniRifiutoAuthProattivo(relay)
    expect(relay.auth).toBe(primo)
  })
})
