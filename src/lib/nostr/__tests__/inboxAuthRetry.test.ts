// L'inbox richiede AUTH NIP-42, e la sfida arriva UNA volta sola all'apertura
// della WebSocket. Se la firma fallisce — cosa normale dopo un reload, quando la
// pagina si riapre con la pubkey ma senza chiave — la connessione va CHIUSA, così
// il riaggancio automatico riprova.
//
// Prima restava aperta e muta: nessun `onclose`, quindi nessuna riconnessione e
// nessun rosso; lo stato restava `connecting` (giallo) per sempre, e i gift wrap
// conservati non venivano mai richiesti. Segnalato il 2026-09-12 come "inbox
// sempre gialla dopo il reload".

import { describe, it, expect, beforeEach, vi } from 'vitest'

const chiusure: number[] = []
let ultimaIstanza: FakeWS | null = null

class FakeWS {
  static OPEN = 1
  readyState = 1
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  inviati: string[] = []
  constructor(public url: string) { ultimaIstanza = this }
  send(d: string) { this.inviati.push(d) }
  close() { chiusure.push(Date.now()); this.readyState = 3; this.onclose?.() }
}

vi.stubGlobal('WebSocket', FakeWS as unknown as typeof WebSocket)

// La firma fallisce: è esattamente la finestra pre-sblocco.
vi.mock('../nip51Mute', () => ({
  signEventAny: vi.fn(async () => { throw new Error('Chiave non disponibile') }),
}))

describe('AUTH non firmabile', () => {
  beforeEach(async () => {
    chiusure.length = 0
    ultimaIstanza = null
    vi.resetModules()
    const { useSettingsStore } = await import('../../../store/settingsStore')
    useSettingsStore.setState({ inboxHost: 'wss://inbox.flectos.com' })
  })

  it('chiude la connessione invece di lasciarla aperta e muta', async () => {
    const { subscribeInbox } = await import('../inbox')
    const stop = subscribeInbox('a'.repeat(64), 'nsec', () => {})

    // Il relay manda la sfida NIP-42 appena la WebSocket si apre.
    ultimaIstanza!.onmessage!({ data: JSON.stringify(['AUTH', 'sfida-123']) })
    await new Promise((r) => setTimeout(r, 20))

    expect(ultimaIstanza!.inviati).toHaveLength(0) // niente AUTH inviata: giusto
    expect(chiusure.length).toBeGreaterThan(0)     // ma la connessione NON resta aperta
    stop()
  })

  it("lo stato non resta bloccato su 'connecting'", async () => {
    const { subscribeInbox } = await import('../inbox')
    const { useRelayStatusStore } = await import('../../../store/relayStatusStore')
    const url = 'wss://inbox.flectos.com/' + 'a'.repeat(64)

    const stop = subscribeInbox('a'.repeat(64), 'nsec', () => {})
    expect(useRelayStatusStore.getState().statuses[url]).toBe('connecting')

    ultimaIstanza!.onmessage!({ data: JSON.stringify(['AUTH', 'sfida-123']) })
    await new Promise((r) => setTimeout(r, 20))

    // Chiusa → `onclose` la marca in errore e programma il riaggancio: qualunque
    // cosa sia, non è più il giallo eterno che non si schioda.
    expect(useRelayStatusStore.getState().statuses[url]).not.toBe('connecting')
    stop()
  })
})
