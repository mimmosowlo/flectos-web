import { describe, it, expect, vi, afterEach } from 'vitest'
import { isDesktop, getBackendOrigin, backendFetch, type FlectosDesktopBridge } from '../bridge'

function makeMockBridge(overrides?: Partial<FlectosDesktopBridge>): FlectosDesktopBridge {
  return {
    isDesktop: true,
    platform: 'linux',
    version: '0.1.0',
    backendOrigin: 'https://flectos.com',
    hasCustomTitlebar: false,
    backendFetch: vi.fn().mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      body: '{"ok":true}',
    }),
    keychain: {
      getStatus: vi.fn(),
      saveKey: vi.fn(),
      unlockKey: vi.fn(),
      revealKey: vi.fn(),
      deleteKey: vi.fn(),
      listStoredPubkeys: vi.fn(),
      unlockWithPin: vi.fn(),
      lockNow: vi.fn(),
      setPin: vi.fn(),
      removePin: vi.fn(),
      setAutoLockMinutes: vi.fn(),
      resetVault: vi.fn(),
      onLockStateChanged: vi.fn(() => () => {}),
    },
    notifications: {
      show: vi.fn(),
      close: vi.fn(),
      onOpenConversation: vi.fn(() => () => {}),
    },
    setBadgeCount: vi.fn(),
    setLocale: vi.fn(),
    setTheme: vi.fn(),
    settings: {
      get: vi.fn(),
      setAutoLaunch: vi.fn(),
      setMinimizeToTray: vi.fn(),
      setCheckUpdates: vi.fn(),
      setBackendOrigin: vi.fn(),
    },
    updater: {
      checkNow: vi.fn(),
      openDownload: vi.fn(),
      onUpdateAvailable: vi.fn(() => () => {}),
    },
    passkey: {
      start: vi.fn(),
      complete: vi.fn(),
      cancel: vi.fn(),
    },
    ...overrides,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('desktop bridge', () => {
  it('detects web environment when bridge is absent', () => {
    vi.stubGlobal('window', { location: { origin: 'https://web.example' } })
    expect(isDesktop()).toBe(false)
    expect(getBackendOrigin()).toBe('https://web.example')
  })

  it('detects desktop environment and returns configured backendOrigin', () => {
    const bridge = makeMockBridge({ backendOrigin: 'https://staging.flectos.example' })
    vi.stubGlobal('window', { flectosDesktop: bridge, location: { origin: 'app://flectos' } })
    expect(isDesktop()).toBe(true)
    expect(getBackendOrigin()).toBe('https://staging.flectos.example')
  })

  it('uses global fetch on web', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response('{"web":true}', { status: 200 }))
    vi.stubGlobal('fetch', mockFetch)
    vi.stubGlobal('window', { location: { origin: 'https://flectos.com' } })

    const res = await backendFetch('https://flectos.com/api/nip05/policy', {
      headers: { Accept: 'application/json' },
    })
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ web: true })
  })

  it('proxies backend /api/ and /.well-known/ calls through bridge on desktop', async () => {
    const mockFetch = vi.fn()
    const bridge = makeMockBridge()
    vi.stubGlobal('fetch', mockFetch)
    vi.stubGlobal('window', { flectosDesktop: bridge, location: { origin: 'app://flectos' } })

    const res1 = await backendFetch('https://flectos.com/api/nip05/status?name=alice', {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-Ignored': 'nope' },
    })
    expect(res1.status).toBe(200)
    expect(await res1.json()).toEqual({ ok: true })
    expect(mockFetch).not.toHaveBeenCalled()
    expect(bridge.backendFetch).toHaveBeenCalledWith({
      path: '/api/nip05/status?name=alice',
      method: 'GET',
      headers: { accept: 'application/json' },
      expectedOrigin: 'https://flectos.com',
    })

    await backendFetch('https://flectos.com/.well-known/nostr.json?name=alice')
    expect(bridge.backendFetch).toHaveBeenCalledTimes(2)
  })

  it('leaves third-party and /blossom requests on standard fetch on desktop', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }))
    const bridge = makeMockBridge()
    vi.stubGlobal('fetch', mockFetch)
    vi.stubGlobal('window', { flectosDesktop: bridge, location: { origin: 'app://flectos' } })

    await backendFetch('https://other.example/api/foo')
    await backendFetch('https://flectos.com/blossom/upload')
    expect(bridge.backendFetch).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })
})
