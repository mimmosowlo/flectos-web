import { afterEach, describe, expect, it, vi } from 'vitest'
const { buildAuthEvent } = vi.hoisted(() => ({ buildAuthEvent: vi.fn() }))
vi.mock('../signedHttp', () => ({ buildAuthEvent, signedPost: vi.fn() }))
import { getNameStatus, listMyNames } from '../nip05Register'

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })
describe('authenticated name confirmation transport', () => {
  it('rejects a signed list for an unexpected identity instead of confirming its active name', async () => {
    vi.stubGlobal('location', { origin: 'https://test.invalid' })
    buildAuthEvent.mockResolvedValue({ pubkey: 'owner-b' })
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ pubkey: 'owner-b', names: [{ name: 'alice', status: 'active' }] })))
    vi.stubGlobal('fetch', fetcher)
    await expect(listMyNames('nip46', { expectedPubkey: 'owner-a' })).rejects.toThrow('Name owner changed')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('does not issue a GET after an uncancellable signer finishes in a cancelled lifecycle', async () => {
    vi.stubGlobal('location', { origin: 'https://test.invalid' })
    let resolve!: (auth: object) => void
    buildAuthEvent.mockReturnValue(new Promise(yes => { resolve = yes }))
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const abort = new AbortController()
    const request = listMyNames('nip46', { signal: abort.signal, expectedPubkey: 'owner-a' })
    const result = expect(request).rejects.toMatchObject({ name: 'AbortError' })
    abort.abort(); resolve({ pubkey: 'owner-a' })
    await result
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('passes the cancellation signal through both public and authenticated fetches', async () => {
    vi.stubGlobal('location', { origin: 'https://test.invalid' })
    buildAuthEvent.mockResolvedValue({ pubkey: 'owner-a' })
    const fetcher = vi.fn().mockImplementation(async (url: string) => new Response(JSON.stringify(url.includes('/names')
      ? { pubkey: 'owner-a', names: [] } : { name: 'alice', status: 'taken' })))
    vi.stubGlobal('fetch', fetcher)
    const abort = new AbortController()
    await getNameStatus('alice', abort.signal)
    await listMyNames('nip46', { signal: abort.signal, expectedPubkey: 'owner-a' })
    expect(fetcher.mock.calls.every(([, options]) => options.signal === abort.signal)).toBe(true)
  })
})
