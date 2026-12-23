// FL-51 (audit 2026-09-21): la cancellazione dell'account cancellava le righe di D1
// ma NON la casella dell'inbox (Durable Object separato): i gift wrap restavano sul
// server fino alla scadenza di retention (90 giorni di default).
//
// Qui si verifica il contratto, che è la parte che si rompe in silenzio:
//  1. il purge viene chiesto PRIMA della chiamata di cancellazione, mentre
//     l'accesso c'è ancora;
//  2. se l'inbox non risponde, la cancellazione avviene lo stesso (best-effort):
//     un relay muto non deve impedire all'utente di cancellare il proprio account.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'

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

vi.mock('../entitlementClient', () => ({
  signedPost: vi.fn(async () => ({ ok: true, cancellato: true, copia_finale: {}, note: [] })),
}))
vi.mock('../nip51Mute', () => ({
  signEventAny: vi.fn(async (template: unknown) => ({
    id: 'f'.repeat(64),
    ...(template as object),
  })),
}))

const attesa = (ms = 15) => new Promise((r) => setTimeout(r, ms))
const PUBKEY = 'a'.repeat(64)

type MockPost = { mock: { calls: unknown[][] } }
async function apiCalls(): Promise<number> {
  const mod = (await import('../entitlementClient')) as unknown as { signedPost: MockPost }
  return mod.signedPost.mock.calls.length
}

describe('eliminaAccount e il purge della inbox (FL-51)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()
    ultima = null
    const { useAuthStore } = await import('../../../store/authStore')
    useAuthStore.setState({ publicKey: PUBKEY, loginMethod: 'nsec' })
    const { useSettingsStore } = await import('../../../store/settingsStore')
    useSettingsStore.setState({ inboxHost: 'wss://inbox.flectos.com' })
  })

  it('chiede il purge PRIMA della cancellazione, mentre l accesso c e ancora', async () => {
    const { eliminaAccount } = await import('../accountClient')
    const esito = eliminaAccount('nsec')
    await attesa()

    // Il purge è una connessione dedicata al relay inbox.
    expect(ultima?.url).toBe(`wss://inbox.flectos.com/${PUBKEY}`)
    ultima!.onmessage!({ data: JSON.stringify(['AUTH', 'sfida']) })
    await attesa()
    ultima!.onmessage!({ data: JSON.stringify(['OK', 'f'.repeat(64), true, '']) })
    await attesa()
    // La nuova cancellazione account enumera tutti gli ID autenticati, senza
    // usare il vecchio PURGE indiscriminato. D1 resta intatto durante la scan.
    expect(ultima!.inviati.map(m => JSON.parse(m))).toContainEqual(['CLEANUP_SCAN', ''])
    expect(ultima!.inviati.filter(m => m.includes('"PURGE"'))).toHaveLength(0)
    expect(await apiCalls()).toBe(0)
    const wraps = Array.from({ length: 3 }, () => finalizeEvent({
      kind: 1059, created_at: 1700000000, content: 'ciphertext', tags: [['p', PUBKEY]],
    }, generateSecretKey()))
    await ultima!.onmessage!({ data: JSON.stringify(['CLEANUP_SCAN', {
      events: wraps, cursor: 'd'.repeat(64), done: true,
    }]) })
    await attesa()
    const purge = ultima!.inviati.map(m => JSON.parse(m)).filter(m => m[0] === 'PURGE')
    expect(purge).toEqual([['PURGE', wraps.map(wrap => wrap.id)]])
    // Anche dopo la selezione, prima dell'ACK della cancellazione esplicita
    // degli ID il DELETE dei dati dell'account NON deve partire.
    expect(await apiCalls()).toBe(0)
    await ultima!.onmessage!({ data: JSON.stringify(['OK', 'purge', true, 'purged: 3']) })
    const res = await esito
    expect(await apiCalls()).toBe(1)
    expect(res.ok).toBe(true)
  })

  it('se l inbox non risponde, l account si cancella lo stesso (best-effort)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { eliminaAccount } = await import('../accountClient')
    const esito = eliminaAccount('nsec')
    await attesa()
    // Il relay non risponde mai: la connessione cade.
    ultima!.onclose!()
    await esito
    expect(await apiCalls()).toBe(1)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('senza host inbox configurato non apre nulla e cancella lo stesso', async () => {
    const { useSettingsStore } = await import('../../../store/settingsStore')
    useSettingsStore.setState({ inboxHost: '' })
    const { eliminaAccount } = await import('../accountClient')
    await eliminaAccount('nsec')
    expect(ultima).toBeNull()
    expect(await apiCalls()).toBe(1)
  })
})
