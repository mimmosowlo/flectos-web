// FL-01 (audit 2026-09-21): il titolare deve poter svuotare la casella e vedere
// quanto occupano i wrap di terzi.
//
// Il Durable Object non ha rotte HTTP (fetch() accetta solo l'upgrade WebSocket,
// 426 altrimenti), quindi il client parla due verbi sul WebSocket: PURGE e
// BUDGET. Qui si verifica il CONTRATTO, che è la parte che può rompersi in
// silenzio: il verbo si manda DOPO l'AUTH e una volta sola (il DO pretende la
// firma del titolare: senza, risponde `auth-required`), e la risposta viene
// interpretata invece che ignorata.
//
// Prima di questo fix non esisteva alcuna via di recupero: una casella piena
// rifiutava ogni DM reale con `full:` fino alla scadenza di retention.
import { describe, it, expect, beforeEach, vi } from 'vitest'

let ultima: FakeWS | null = null

class FakeWS {
  static OPEN = 1
  readyState = 1
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  inviati: string[] = []
  constructor(public url: string) {
    ultima = this
  }
  send(d: string) {
    this.inviati.push(d)
  }
  close() {
    this.readyState = 3
  }
}

vi.stubGlobal('WebSocket', FakeWS as unknown as typeof WebSocket)

vi.mock('../nip51Mute', () => ({
  signEventAny: vi.fn(async (template: unknown) => ({ id: 'f'.repeat(64), ...(template as object) })),
}))

const attesa = (ms = 10) => new Promise((r) => setTimeout(r, ms))
const PUBKEY = 'a'.repeat(64)

describe('purgeInbox e fetchInboxBudget (FL-01)', () => {
  beforeEach(async () => {
    ultima = null
    vi.resetModules()
    const { useSettingsStore } = await import('../../../store/settingsStore')
    useSettingsStore.setState({ inboxHost: 'wss://inbox.flectos.com' })
  })

  it('manda PURGE solo dopo l AUTH di NIP-42, e una volta sola', async () => {
    const { purgeInbox } = await import('../inbox')
    const esito = purgeInbox(PUBKEY, 'nsec')
    await attesa()

    // Prima dell'AUTH non si manda nulla: senza firma del titolare il DO rifiuta.
    expect(ultima!.inviati.some(m => m.includes('PURGE'))).toBe(false)

    ultima!.onmessage!({ data: JSON.stringify(['AUTH', 'sfida-1']) })
    await attesa()
    expect(ultima!.inviati.some(m => m.includes('"kind":22242'))).toBe(true)
    // L'AUTH è partita, ma il verbo aspetta l'esito: mandarlo prima rischierebbe
    // un `auth-required` che l'utente leggerebbe come "purge non riuscito".
    expect(ultima!.inviati.filter(m => m.includes('"PURGE"'))).toHaveLength(0)

    ultima!.onmessage!({ data: JSON.stringify(['OK', 'f'.repeat(64), true, '']) })
    await attesa()
    expect(ultima!.inviati.filter(m => m.includes('"PURGE"'))).toHaveLength(1)

    ultima!.onmessage!({ data: JSON.stringify(['OK', 'purge', true, 'purged: 42']) })
    expect(await esito).toEqual({ ok: true, message: 'purged: 42' })
  })

  it('AUTH rifiutata: nessun PURGE e esito negativo (non un falso successo)', async () => {
    const { purgeInbox } = await import('../inbox')
    const esito = purgeInbox(PUBKEY, 'nsec')
    await attesa()
    ultima!.onmessage!({ data: JSON.stringify(['AUTH', 'sfida-1']) })
    await attesa()
    ultima!.onmessage!({ data: JSON.stringify(['OK', 'f'.repeat(64), false, 'auth-failed']) })
    await attesa()
    expect(ultima!.inviati.some(m => m.includes('PURGE'))).toBe(false)
    // La connessione cade senza che il verbo sia mai partito: l'esito non può
    // essere un successo. Si chiude la socket e si legge il motivo.
    ultima!.onclose!()
    expect(await esito).toEqual({ ok: false, message: 'unreachable' })
  })

  it('fetchInboxBudget legge used/budget/evicted dalla risposta BUDGET', async () => {
    const { fetchInboxBudget } = await import('../inbox')
    const esito = fetchInboxBudget(PUBKEY, 'nsec')
    await attesa()
    ultima!.onmessage!({ data: JSON.stringify(['AUTH', 'sfida-1']) })
    await attesa()
    ultima!.onmessage!({ data: JSON.stringify(['OK', 'f'.repeat(64), true, '']) })
    await attesa()
    expect(ultima!.inviati.filter(m => m.includes('"BUDGET"'))).toHaveLength(1)
    ultima!.onmessage!({
      data: JSON.stringify(['BUDGET', { used: 1024, budget: 64 * 1024 * 1024, evicted: 7 }]),
    })
    expect(await esito).toEqual({ used: 1024, budget: 64 * 1024 * 1024, evicted: 7 })
  })

  it('senza host inbox configurato non apre nulla e non lancia', async () => {
    const { useSettingsStore } = await import('../../../store/settingsStore')
    useSettingsStore.setState({ inboxHost: '' })
    const { purgeInbox, fetchInboxBudget } = await import('../inbox')
    expect(await purgeInbox(PUBKEY, 'nsec')).toEqual({ ok: false, message: 'no-host' })
    expect(await fetchInboxBudget(PUBKEY, 'nsec')).toBeNull()
    expect(ultima).toBeNull()
  })
})
