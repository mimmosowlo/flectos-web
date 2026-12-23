import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { authEvent } = vi.hoisted(() => ({ authEvent: vi.fn() }))
vi.mock('../../nostr/nip96', () => ({ createNip98AuthEvent: authEvent, createNip98AuthEventNip07: authEvent }))
const PUBKEY = 'a'.repeat(64)
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(async () => {
  vi.resetModules(); authEvent.mockReset(); authEvent.mockResolvedValue({ pubkey: PUBKEY, id: 'signature' })
  vi.stubGlobal('location', { origin: 'https://flectos.test' })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {}, clear() {} })
  const sub = { toJSON: () => ({ endpoint: 'https://push.example/token', keys: { p256dh: 'key', auth: 'auth' } }) }
  const reg = { pushManager: { getSubscription: async () => sub } }
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve(reg) } })
  vi.stubGlobal('window', { localStorage: globalThis.localStorage, location: { origin: 'https://flectos.test' }, PushManager: function() {}, Notification: {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} })
  vi.stubGlobal('Notification', { permission: 'granted' })
  fetchMock = vi.fn(async (url: string) => new Response(url.endsWith('/vapid-public') ? JSON.stringify({ publicKey: 'AQID' }) : '{}'))
  vi.stubGlobal('fetch', fetchMock)
  const { useAuthStore } = await import('../../../store/authStore')
  useAuthStore.setState({ publicKey: PUBKEY, loginMethod: 'nsec', isAuthenticated: true })
  const { useRelayStore } = await import('../../../store/relayStore')
  useRelayStore.setState({ relays: ['wss://chosen.example'] })
  const { useSettingsStore } = await import('../../../store/settingsStore')
  useSettingsStore.setState({ dmRelayExtras: ['wss://extra.example'] })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const bodies = () => fetchMock.mock.calls.filter(call => String(call[0]).endsWith('/register'))
  .map(call => JSON.parse((call[1] as RequestInit).body as string))

describe('FL85 client snapshot source and refresh', () => {
  it('includes the chosen relays in the exact NIP98 signed body', async () => {
    const { subscribeToPush } = await import('../pushClient')
    expect(await subscribeToPush('nsec')).toBe(true)
    expect(bodies()[0].relays).toEqual(['wss://chosen.example', 'wss://extra.example'])
    const posted = fetchMock.mock.calls.find(call => String(call[0]).endsWith('/register'))![1] as RequestInit
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(posted.body as string))
    const expected = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
    expect(authEvent.mock.calls[0][2]).toBe(expected)
  })

  it('updates a live subscription when selected relays change and stops after unmount', async () => {
    vi.useFakeTimers()
    const { watchPushRelaySnapshot } = await import('../pushClient')
    const { useRelayStore } = await import('../../../store/relayStore')
    const stop = watchPushRelaySnapshot(PUBKEY, 'nsec', true)
    useRelayStore.setState({ relays: ['wss://replacement.example'] })
    await vi.advanceTimersByTimeAsync(350)
    expect(bodies()[0].relays).toEqual(['wss://replacement.example', 'wss://extra.example'])
    stop()
    useRelayStore.setState({ relays: ['wss://ignored.example'] })
    await vi.advanceTimersByTimeAsync(350)
    expect(bodies()).toHaveLength(1)
  })

  it('never links B to the stale inbox of A before inbox reconciliation runs', async () => {
    const { selectedPushRelays, subscribeToPush } = await import('../pushClient')
    const { useAuthStore } = await import('../../../store/authStore')
    const { useRelayStore } = await import('../../../store/relayStore')
    const { useSettingsStore } = await import('../../../store/settingsStore')
    const ownerB = 'b'.repeat(64), oldInbox = `wss://inbox.flectos.com/${PUBKEY}`
    const ownInbox = `wss://inbox.flectos.com/${ownerB}`
    const custom = `wss://custom.example/${PUBKEY}`
    useAuthStore.setState({ publicKey: ownerB })
    useRelayStore.setState({ relays: [oldInbox, 'wss://chosen.example', custom] })
    useSettingsStore.setState({ inboxHost: 'wss://inbox.flectos.com/',
      dmRelayExtras: [oldInbox, `wss://INBOX.FLECTOS.COM/${PUBKEY}/?source=old`, ownInbox, 'wss://extra.example'] })
    authEvent.mockResolvedValue({ pubkey: ownerB, id: 'signature-B' })
    const expected = ['wss://chosen.example', custom, ownInbox, 'wss://extra.example']
    expect(selectedPushRelays()).toEqual(expected)
    expect(await subscribeToPush('nsec')).toBe(true)
    expect(bodies()[0].relays).toEqual(expected)
  })

  it('aborts a pending signature after switching identity', async () => {
    let release!: (event: object) => void
    authEvent.mockImplementation(() => new Promise(resolve => { release = resolve }))
    const { subscribeToPush } = await import('../pushClient')
    const pending = subscribeToPush('nsec')
    const { useAuthStore } = await import('../../../store/authStore')
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    useAuthStore.setState({ publicKey: 'b'.repeat(64) })
    release({ pubkey: PUBKEY })
    await expect(pending).rejects.toThrow('identity or relay selection changed')
    expect(bodies()).toHaveLength(0)
  })
})
