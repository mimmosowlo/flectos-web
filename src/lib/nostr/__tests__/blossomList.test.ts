import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Event } from 'nostr-tools'
import {
  MAX_BLOSSOM_SERVERS,
  buildBlossomServerListTemplate,
  buildFallbackBlobUrls,
  isSafePublicHttpsUrl,
  normalizeBlossomServerUrl,
  parseBlossomServerListEvent,
} from '../blossomList'
import { mirrorBlobBlossom } from '../blossom'

vi.mock('../../crypto/workerClient', () => ({
  getCryptoWorker: () => ({
    signEvent: async (t: object) => ({
      ...t,
      id: 'a'.repeat(64),
      pubkey: 'b'.repeat(64),
      sig: 'c'.repeat(128),
    }),
  }),
}))

const VALID_HASH = '1'.repeat(64)

describe('BUD-03 Blossom server list (kind:10063)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it('accepts valid public https server URLs and strips trailing slashes', () => {
    expect(normalizeBlossomServerUrl('https://cdn.example.com/blossom///')).toBe('https://cdn.example.com/blossom')
    expect(isSafePublicHttpsUrl('https://blossom.flectos.com')).toBe(true)
  })

  it('blocks non-https, credentials, query/fragment, localhost, and private IPs', () => {
    const blocked = [
      'http://blossom.example.com',
      'https://user:pass@blossom.example.com',
      'https://blossom.example.com?token=1',
      'https://blossom.example.com#frag',
      'https://localhost',
      'https://api.local',
      'https://svc.internal',
      'https://127.0.0.1',
      'https://10.0.0.5',
      'https://192.168.1.10',
      'https://172.16.0.1',
      'https://100.64.0.1',
      'https://169.254.169.254',
      'https://[::1]',
      'https://[fc00::1]',
      'https://[fe80::1]',
      'https://[::ffff:127.0.0.1]',
      'https://[::ffff:192.168.1.1]',
    ]
    for (const url of blocked) {
      expect(isSafePublicHttpsUrl(url), `expected blocked: ${url}`).toBe(false)
    }
  })

  it('parses kind:10063 deduplicated, filtered, and capped', () => {
    const ev = {
      id: 'a'.repeat(64),
      pubkey: 'b'.repeat(64),
      created_at: 100,
      kind: 10063,
      content: '',
      sig: 'c'.repeat(128),
      tags: [
        ['server', 'http://insecure.example'],
        ['server', 'https://192.168.0.1'],
        ['server', 'https://s1.example/'],
        ['server', 'https://s1.example'],
        ['server', 'https://s2.example'],
        ['server', 'https://s3.example'],
        ['server', 'https://s4.example'],
        ['server', 'https://s5.example'],
        ['server', 'https://s6.example'],
        ['server', 'https://s7.example'],
      ],
    } as Event
    const parsed = parseBlossomServerListEvent(ev)
    expect(parsed).toHaveLength(MAX_BLOSSOM_SERVERS)
    expect(parsed).toEqual([
      'https://s1.example',
      'https://s2.example',
      'https://s3.example',
      'https://s4.example',
      'https://s5.example',
      'https://s6.example',
    ])
  })

  it('builds fallback blob URLs only with valid 64-hex hash and excludes primary', () => {
    expect(buildFallbackBlobUrls('https://s1.example/' + VALID_HASH, 'not-a-hash', ['https://s2.example'])).toEqual([])
    const urls = buildFallbackBlobUrls(
      `https://s1.example/${VALID_HASH}`,
      VALID_HASH.toUpperCase(),
      [
        'https://s1.example',
        'http://bad.example',
        'https://10.0.0.1',
        'https://s2.example/',
        'https://s2.example',
        'https://s3.example/blossom',
      ],
    )
    expect(urls).toEqual([
      `https://s2.example/${VALID_HASH}`,
      `https://s3.example/blossom/${VALID_HASH}`,
    ])
  })

  it('builds valid kind:10063 template', () => {
    const tpl = buildBlossomServerListTemplate(['https://s1.example/', 'http://bad.example', 'https://s1.example'])
    expect(tpl.kind).toBe(10063)
    expect(tpl.content).toBe('')
    expect(tpl.tags).toEqual([['server', 'https://s1.example']])
  })

  it('mirrors via BUD-04 PUT /mirror with BUD-11 server tag and rejects private targets', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: `https://mirror.example/${VALID_HASH}` }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const blocked = await mirrorBlobBlossom(`https://origin.example/${VALID_HASH}`, VALID_HASH, 'https://192.168.1.5', 'nsec')
    expect(blocked).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()

    const mirrored = await mirrorBlobBlossom(`https://origin.example/${VALID_HASH}`, VALID_HASH, 'https://mirror.example/', 'nsec')
    expect(mirrored).toBe(`https://mirror.example/${VALID_HASH}`)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(endpoint).toBe('https://mirror.example/mirror')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(String(init.body))).toEqual({ url: `https://origin.example/${VALID_HASH}` })
    const authHeader = (init.headers as Record<string, string>).Authorization
    const decoded = JSON.parse(atob(authHeader.replace(/^Nostr /, '')))
    expect(decoded.kind).toBe(24242)
    expect(decoded.tags).toContainEqual(['t', 'upload'])
    expect(decoded.tags).toContainEqual(['x', VALID_HASH])
    expect(decoded.tags).toContainEqual(['server', 'mirror.example'])
  })
})
