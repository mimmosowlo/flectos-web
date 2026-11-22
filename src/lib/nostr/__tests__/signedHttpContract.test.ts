import { afterEach, describe, expect, it, vi } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { reserveName, renewName, revokeName, restoreName, listMyNames } from '../nip05Register'
import { reserveEntitlement } from '../entitlementClient'

const signers = vi.hoisted(() => ({ local: vi.fn(), external: vi.fn(), fresh: vi.fn(), extension: { type: 'extension' } }))
vi.mock('../nip96', () => ({
  createNip98AuthEvent: (...args: unknown[]) => signers.local(...args),
  createNip98AuthEventNip07: (...args: unknown[]) => signers.external(...args),
}))
vi.mock('../remoteSigner', () => ({ getFreshNip46Signer: signers.fresh, getSigner: () => signers.extension }))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('signed purchase request contract', () => {
  it.each(['nsec', 'nip07', 'nip46'] as const)('binds the exact serialized body to the URL using %s', async loginMethod => {
    vi.stubGlobal('location', { origin: 'https://fixture.test' })
    signers.local.mockImplementation(async (url, method, hash) => ({ url, method, hash }))
    signers.external.mockImplementation(async (url, method, signer, hash) => ({ url, method, hash, signer }))
    signers.fresh.mockResolvedValue({ type: 'remote' })
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ names: [] })))
    vi.stubGlobal('fetch', fetcher)
    await reserveName({ name: ' Alice ', pubkey: 'a'.repeat(64), tier: '1y', loginMethod })
    await renewName({ name: ' Alice ', tier: '5y', loginMethod })
    await restoreName({ name: ' Alice ', loginMethod })
    await revokeName({ name: ' Alice ', reason: 'Caffè ☕', loginMethod })
    await reserveEntitlement({ service: 'inbox', tier: 'base_1y', loginMethod })
    await listMyNames(loginMethod)
    expect(fetcher).toHaveBeenCalledTimes(6)
    for (const [url, init] of fetcher.mock.calls as unknown as [string, RequestInit][]) {
      const headers = init.headers as Record<string, string>
      const auth = JSON.parse(atob(headers.Authorization.slice('Nostr '.length)))
      expect(auth.url).toBe(url)
      expect(auth.method).toBe(init.method ?? 'GET')
      expect(auth.hash).toBe(bytesToHex(sha256(new TextEncoder().encode(init.body as string ?? ''))))
      if (loginMethod !== 'nsec') expect(auth.signer.type).toBe(loginMethod === 'nip46' ? 'remote' : 'extension')
    }
    const first = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(first[1].body as string)).toMatchObject({ name: 'alice', pubkey_hex: 'a'.repeat(64) })
    expect(loginMethod === 'nsec' ? signers.local : signers.external).toHaveBeenCalledTimes(6)
    expect(signers.fresh).toHaveBeenCalledTimes(loginMethod === 'nip46' ? 6 : 0)
  })
})

describe('cancelling purchase requests', () => {
  it('does not start a signer for an already cancelled reservation', async () => {
    vi.stubGlobal('location', { origin: 'https://fixture.test' })
    const abort = new AbortController()
    abort.abort()
    const fetcher = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetcher)
    await expect(reserveEntitlement({ service: 'calls', tier: '1m', loginMethod: 'nsec', signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(signers.local).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each(['nsec', 'nip07', 'nip46'] as const)('does not fetch after a cancelled %s signing prompt completes', async loginMethod => {
    vi.stubGlobal('location', { origin: 'https://fixture.test' })
    const abort = new AbortController()
    let finish!: (value: object) => void
    const signing = new Promise<object>(resolve => { finish = resolve })
    signers.local.mockReturnValue(signing)
    signers.external.mockReturnValue(signing)
    signers.fresh.mockResolvedValue({ type: 'remote' })
    const fetcher = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetcher)
    const request = reserveEntitlement({ service: 'calls', tier: '1m', loginMethod, signal: abort.signal })
    abort.abort(); finish({})
    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('passes the lifecycle signal through status and renewal into fetch', async () => {
    const { renewEntitlement, getEntitlementStatus } = await import('../entitlementClient')
    vi.stubGlobal('location', { origin: 'https://fixture.test' })
    signers.local.mockResolvedValue({})
    const fetcher = vi.fn().mockResolvedValue(new Response('{}')).mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetcher)
    const abort = new AbortController()
    await renewEntitlement({ service: 'calls', tier: '1m', loginMethod: 'nsec', signal: abort.signal })
    fetcher.mockResolvedValue(new Response('{}'))
    await getEntitlementStatus({ service: 'calls', loginMethod: 'nsec', signal: abort.signal })
    for (const [, init] of fetcher.mock.calls) expect(init.signal).toBe(abort.signal)
  })
})
