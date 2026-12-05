// W-SEC-2 (audit 2026-12-05): l'handshake verso un relay non fidato non segue
// redirect e ha un tetto di tempo.
import { afterEach, expect, it, vi } from 'vitest'
import { apriWebSocketRelay } from '../relayUpgrade'

afterEach(() => vi.unstubAllGlobals())

it('non segue i redirect', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } }))
  vi.stubGlobal('fetch', f)
  expect(await apriWebSocketRelay('https://relay.example/', 1000)).toBeNull()
  expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual' })
})

it('un host che non risponde non tiene appesa la richiesta', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
  const inizio = Date.now()
  expect(await apriWebSocketRelay('https://relay.example/', 50)).toBeNull()
  expect(Date.now() - inizio).toBeLessThan(1000)
})

it('un errore di rete diventa null, non un\'eccezione', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
  expect(await apriWebSocketRelay('https://relay.example/', 1000)).toBeNull()
})
