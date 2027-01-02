import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createNip98AuthEvent: vi.fn(),
}))

vi.mock('../nip96', () => ({
  createNip98AuthEvent: mocks.createNip98AuthEvent,
  createNip98AuthEventNip07: vi.fn(),
}))

import { signedPost } from '../signedHttp'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  mocks.createNip98AuthEvent.mockReset()
})

describe('signedPost atomic backendOrigin (DSK-01)', () => {
  it('signs NIP-98 tag u and sends expectedOrigin using runtime getBackendOrigin()', async () => {
    const backendFetch = vi.fn().mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ok: true }),
    })
    const getBackendOrigin = vi.fn().mockResolvedValue('https://alt.flectos.com')

    vi.stubGlobal('window', {
      location: { origin: 'https://flectos.com' },
      flectosDesktop: {
        isDesktop: true,
        platform: 'linux',
        version: '0.1.0',
        backendOrigin: 'https://stale.flectos.com',
        getBackendOrigin,
        backendFetch,
      },
    })

    mocks.createNip98AuthEvent.mockImplementation(async (url: string, method: string, hash: string) => ({
      kind: 27235,
      tags: [
        ['u', url],
        ['method', method],
        ['payload', hash],
      ],
    }))

    const res = await signedPost<{ ok: boolean }>('/api/nip05/names', { a: 1 }, 'nsec')
    expect(res).toEqual({ ok: true })
    expect(getBackendOrigin).toHaveBeenCalled()
    expect(mocks.createNip98AuthEvent).toHaveBeenCalledWith(
      'https://alt.flectos.com/api/nip05/names',
      'POST',
      expect.any(String),
    )
    expect(backendFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/api/nip05/names',
        method: 'POST',
        expectedOrigin: 'https://alt.flectos.com',
      }),
    )
  })
})
