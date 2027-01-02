import { afterEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import { onRequest as uploadHandler } from '../blossom/upload'
import { onRequest as hashHandler } from '../blossom/[hash]'
import { onRequest as mirrorHandler } from '../blossom/mirror'
import { checkRelayUrlSsrf, checkUrlSsrf } from '../lib/blossom/ssrf'
import { handleCron } from '../lib/cron'
import { fetchRecentGiftWrapIds } from '../lib/push/relayScan'
import { fetchDmRelayList } from '../lib/relayQuery'
import { runPushTick } from '../lib/push/tick'
import { onRequest as middlewareHandler } from '../_middleware'

const NOW = Math.floor(Date.now() / 1000)

function makeDb() {
  const h = sqliteD1()
  const dir = new URL('../../migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    h.sqlite.exec(readFileSync(new URL(f, dir), 'utf8'))
  }
  return h
}

function makeAuthHeader(sk: Uint8Array, verb: 'upload' | 'delete', xHash: string, host = 'example.com') {
  const ev = finalizeEvent(
    {
      kind: 24242,
      created_at: NOW,
      tags: [
        ['t', verb],
        ['x', xHash],
        ['server', host],
        ['expiration', String(NOW + 300)],
      ],
      content: `${verb} blob`,
    },
    sk,
  )
  return { header: `Nostr ${btoa(JSON.stringify(ev))}`, event: ev }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Wave 1A hardening (CF-03, CF-05, DIST-03)', () => {
  it('HEAD /blossom/upload is read-only and enforces IP rate limiting', async () => {
    const h = makeDb()
    const sk = generateSecretKey()
    const hash = 'a'.repeat(64)
    const { header, event } = makeAuthHeader(sk, 'upload', hash)
    try {
      const req = () =>
        uploadHandler({
          request: new Request('https://example.com/blossom/upload', {
            method: 'HEAD',
            headers: {
              Authorization: header,
              'X-SHA-256': hash,
              'X-Content-Length': '1024',
              'CF-Connecting-IP': '203.0.113.9',
            },
          }),
          env: { DB: h.db },
        } as never)

      const first = await req()
      expect(first.status).toBe(200)
      const ent = h.sqlite.prepare('SELECT * FROM entitlements WHERE pubkey_hex = ?').all(event.pubkey)
      expect(ent).toHaveLength(0)

      let lastStatus = 200
      for (let i = 0; i < 120; i++) {
        lastStatus = (await req()).status
      }
      expect(lastStatus).toBe(429)
    } finally {
      h.sqlite.close()
    }
  })

  it('PUT /blossom/upload short-circuits already-owned existing blob without R2 put', async () => {
    const h = makeDb()
    const sk = generateSecretKey()
    const hash = 'b'.repeat(64)
    const { header, event } = makeAuthHeader(sk, 'upload', hash)
    const key = `objects/${hash}/11111111-1111-1111-1111-111111111111`
    h.sqlite.prepare("INSERT INTO blob_objects(object_key,sha256,state,staging_pubkey,created_at) VALUES(?,?,'staging',?,?)").run(key, hash, event.pubkey, NOW)
    h.sqlite.prepare('INSERT INTO blob_heads(sha256,object_key) VALUES(?,?)').run(hash, key)
    h.sqlite.prepare('INSERT INTO blobs(sha256,pubkey_hex,size,type,created_at) VALUES(?,?,12,?,?)').run(hash, event.pubkey, 'application/octet-stream', NOW)

    const put = vi.fn()
    const head = vi.fn().mockResolvedValue({ size: 12, httpMetadata: { contentType: 'application/octet-stream' } })
    try {
      const res = await uploadHandler({
        request: new Request('https://example.com/blossom/upload', {
          method: 'PUT',
          headers: {
            Authorization: header,
            'Content-Type': 'application/octet-stream',
            'Content-Length': '12',
          },
          body: new Uint8Array(12),
        }),
        env: { DB: h.db, BLOSSOM_BUCKET: { put, head } },
      } as never)

      expect(res.status).toBe(201)
      expect(head).toHaveBeenCalledWith(key)
      expect(put).not.toHaveBeenCalled()
    } finally {
      h.sqlite.close()
    }
  })

  it('blocks flectos.com self-domain only when blockSelfDomain is enabled', () => {
    expect(checkUrlSsrf('https://flectos.com/api/health', { blockSelfDomain: true })).toEqual({
      ok: false,
      reason: 'self_domain',
    })
    expect(checkUrlSsrf('https://ln.flectos.com/x', { blockSelfDomain: true })).toEqual({
      ok: false,
      reason: 'self_domain',
    })
    expect(checkUrlSsrf('https://example.org/file', { blockSelfDomain: true })).toEqual({ ok: true })
    expect(checkRelayUrlSsrf('wss://inbox.flectos.com/' + 'a'.repeat(64))).toEqual({ ok: true })
  })

  it('DELETE /blossom/[hash] and PUT /blossom/mirror reject replayed BUD-11 auth events', async () => {
    const h = makeDb()
    const sk = generateSecretKey()
    const hash = 'c'.repeat(64)
    const delAuth = makeAuthHeader(sk, 'delete', hash)
    const mirAuth = makeAuthHeader(sk, 'upload', hash)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not found', { status: 404 })))

    try {
      const delReq = () =>
        hashHandler({
          request: new Request(`https://example.com/blossom/${hash}`, {
            method: 'DELETE',
            headers: { Authorization: delAuth.header },
          }),
          params: { hash },
          env: { DB: h.db, BLOSSOM_BUCKET: { delete: vi.fn(), head: vi.fn() } },
        } as never)

      expect((await delReq()).status).toBe(404)
      expect((await delReq()).status).toBe(401)

      const mirReq = () =>
        mirrorHandler({
          request: new Request('https://example.com/blossom/mirror', {
            method: 'PUT',
            headers: { Authorization: mirAuth.header, 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://example.org/blob' }),
          }),
          env: { DB: h.db, BLOSSOM_BUCKET: { put: vi.fn(), head: vi.fn().mockResolvedValue(null) } },
        } as never)

      expect((await mirReq()).status).toBe(502)
      const replay = await mirReq()
      expect(replay.status).toBe(401)
      expect(replay.headers.get('X-Reason')).toBe('auth_replay')
    } finally {
      h.sqlite.close()
    }
  })

  it('handleCron rejects GET with 405 and prunes blossom_upload_log on POST', async () => {
    const h = makeDb()
    const pk = 'd'.repeat(64)
    h.sqlite.prepare('INSERT INTO blossom_upload_log(pubkey_hex, ts) VALUES(?, ?)').run(pk, NOW - 48 * 3600)
    h.sqlite.prepare('INSERT INTO blossom_upload_log(pubkey_hex, ts) VALUES(?, ?)').run(pk, NOW)
    try {
      const getRes = await handleCron(
        new Request('https://example.com/api/cron', { method: 'GET', headers: { Authorization: 'Bearer secret' } }),
        { DB: h.db, CRON_SECRET: 'secret' } as never,
      )
      expect(getRes.status).toBe(405)
      expect(getRes.headers.get('Allow')).toBe('POST')

      const postRes = await handleCron(
        new Request('https://example.com/api/cron', { method: 'POST', headers: { Authorization: 'Bearer secret' } }),
        { DB: h.db, CRON_SECRET: 'secret' } as never,
      )
      expect(postRes.status).toBe(200)
      const body = (await postRes.json()) as { blossom_rate_pruned: number }
      expect(body.blossom_rate_pruned).toBe(1)
      const remaining = h.sqlite.prepare('SELECT COUNT(*) AS n FROM blossom_upload_log').get() as { n: number }
      expect(remaining.n).toBe(1)
    } finally {
      h.sqlite.close()
    }
  })

  it('fetchRecentGiftWrapIds rejects invalid pubkey and caps relays/limit', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchRecentGiftWrapIds(['wss://relay.example'], 'not-hex')).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()

    const relays = Array.from({ length: 12 }, (_, i) => `wss://r${i}.example.com`)
    fetchMock.mockResolvedValue({ webSocket: null })
    await fetchRecentGiftWrapIds(relays, 'a'.repeat(64), 100, 999)
    expect(fetchMock).toHaveBeenCalledTimes(8)
  })

  it('fetchDmRelayList caps queryRelays to 8 and filters SSRF relay tags', async () => {
    const sk = generateSecretKey()
    const dmEvent = finalizeEvent(
      {
        kind: 10050,
        created_at: NOW,
        tags: [
          ['relay', 'wss://127.0.0.1:8080'],
          ['relay', 'wss://192.168.1.5'],
          ['relay', 'ws://insecure.example.com'],
          ...Array.from({ length: 10 }, (_, i) => ['relay', `wss://dm${i}.example.com`]),
        ],
        content: '',
      },
      sk,
    )

    const fetchMock = vi.fn().mockImplementation(async () => {
      const listeners = new Map<string, ((ev: { data?: string }) => void)[]>()
      const ws = {
        accept: () => {},
        close: () => {},
        addEventListener: (type: string, cb: (ev: { data?: string }) => void) => {
          listeners.set(type, [...(listeners.get(type) ?? []), cb])
        },
        send: (raw: string) => {
          const [, subId] = JSON.parse(raw) as [string, string]
          for (const cb of listeners.get('message') ?? []) {
            cb({ data: JSON.stringify(['EVENT', subId, dmEvent]) })
            cb({ data: JSON.stringify(['EOSE', subId]) })
          }
        },
      }
      return { webSocket: ws }
    })
    vi.stubGlobal('fetch', fetchMock)

    const queryRelays = Array.from({ length: 12 }, (_, i) => `wss://q${i}.example.com`)
    const result = await fetchDmRelayList(queryRelays, dmEvent.pubkey, 500)
    expect(fetchMock).toHaveBeenCalledTimes(8)
    expect(result).toHaveLength(8)
    expect(result.every((u) => u.startsWith('wss://dm'))).toBe(true)
  })

  it('runPushTick enforces default 36 subrequest budget and restores last_polled_at for deferred devices', async () => {
    const h = makeDb()
    try {
      for (let i = 1; i <= 25; i++) {
        const pk = i.toString(16).padStart(64, '0')
        h.sqlite
          .prepare(`INSERT INTO push_relay_snapshots(pubkey_hex,relays_json,updated_at) VALUES(?,'["wss://chosen.example"]',?)`)
          .run(pk, NOW)
        h.sqlite
          .prepare(`INSERT INTO push_subs(pubkey_hex,endpoint,p256dh,auth,created_at) VALUES(?,?,'key','auth',?)`)
          .run(pk, `https://push.example/${i}`, NOW)
      }

      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        if (url.startsWith('https://push.example/')) return new Response(null, { status: 201 })
        const listeners = new Map<string, ((ev: { data?: string }) => void)[]>()
        const ws = {
          accept: () => {},
          close: () => {},
          addEventListener: (type: string, cb: (ev: { data?: string }) => void) => {
            listeners.set(type, [...(listeners.get(type) ?? []), cb])
          },
          send: (raw: string) => {
            const [, subId] = JSON.parse(raw) as [string, string]
            for (const cb of listeners.get('message') ?? []) {
              cb({ data: JSON.stringify(['EVENT', subId, { kind: 1059, id: 'e'.repeat(64) }]) })
              cb({ data: JSON.stringify(['EOSE', subId]) })
            }
          },
        }
        return { webSocket: ws }
      })
      vi.stubGlobal('fetch', fetchMock)

      // Generate a real VAPID keypair or skip webpush send by using FCM-less stub:
      const res = await runPushTick(h.db, { VAPID_PUBLIC: 'pub', VAPID_PRIVATE: 'priv' } as never, NOW)
      expect(res.push_deferred).toBeGreaterThan(0)
      const deferredRows = h.sqlite
        .prepare('SELECT COUNT(*) AS n FROM push_poll_schedule WHERE last_polled_at = 0')
        .get() as { n: number }
      expect(deferredRows.n).toBeGreaterThan(0)
    } finally {
      h.sqlite.close()
    }
  })

  it('fetchRecentGiftWrapIds ignores non-hex event ids and stops at limit', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => {
      const listeners = new Map<string, ((ev: { data?: string }) => void)[]>()
      const ws = {
        accept: () => {},
        close: () => {},
        addEventListener: (type: string, cb: (ev: { data?: string }) => void) => {
          listeners.set(type, [...(listeners.get(type) ?? []), cb])
        },
        send: (raw: string) => {
          const [, subId] = JSON.parse(raw) as [string, string]
          for (const cb of listeners.get('message') ?? []) {
            cb({ data: JSON.stringify(['EVENT', subId, { kind: 1059, id: 'bad-id' }]) })
            cb({ data: JSON.stringify(['EVENT', subId, { kind: 1059, id: '1'.repeat(64) }]) })
            cb({ data: JSON.stringify(['EVENT', subId, { kind: 1059, id: '2'.repeat(64) }]) })
            cb({ data: JSON.stringify(['EVENT', subId, { kind: 1059, id: '3'.repeat(64) }]) })
          }
        },
      }
      return { webSocket: ws }
    })
    vi.stubGlobal('fetch', fetchMock)

    const ids = await fetchRecentGiftWrapIds(['wss://relay.example.com'], 'a'.repeat(64), 500, 2)
    expect(ids).toEqual(['1'.repeat(64), '2'.repeat(64)])
  })

  it('runPushTick consumes subrequest budget at most once per actual send and 0 for already-seen ids', async () => {
    const h = makeDb()
    try {
      const eventId = 'e'.repeat(64)
      for (let i = 1; i <= 4; i++) {
        const pk = i.toString(16).padStart(64, '0')
        h.sqlite
          .prepare(`INSERT INTO push_relay_snapshots(pubkey_hex,relays_json,updated_at) VALUES(?,'["wss://chosen.example"]',?)`)
          .run(pk, NOW)
        // First 2 users already saw the eventId → 0 send subrequests consumed.
        const seen = i <= 2 ? JSON.stringify([eventId]) : null
        h.sqlite
          .prepare(`INSERT INTO push_subs(pubkey_hex,endpoint,p256dh,auth,seen_ids,created_at) VALUES(?,?,'key','auth',?,?)`)
          .run(pk, `https://push.example/${i}`, seen, NOW)
      }

      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        if (url.startsWith('https://push.example/')) return new Response(null, { status: 201 })
        const listeners = new Map<string, ((ev: { data?: string }) => void)[]>()
        const ws = {
          accept: () => {},
          close: () => {},
          addEventListener: (type: string, cb: (ev: { data?: string }) => void) => {
            listeners.set(type, [...(listeners.get(type) ?? []), cb])
          },
          send: (raw: string) => {
            const [, subId] = JSON.parse(raw) as [string, string]
            for (const cb of listeners.get('message') ?? []) {
              cb({ data: JSON.stringify(['EVENT', subId, { kind: 1059, id: eventId }]) })
              cb({ data: JSON.stringify(['EOSE', subId]) })
            }
          },
        }
        return { webSocket: ws }
      })
      vi.stubGlobal('fetch', fetchMock)

      // 4 relay scans (1 each) + at most 2 sends = 6 total subrequests.
      const res = await runPushTick(h.db, { VAPID_PUBLIC: 'pub', VAPID_PRIVATE: 'priv' } as never, NOW, { maxSubrequests: 6 })
      expect(res.push_pubkeys).toBe(4)
      expect(res.push_deferred).toBe(0)
    } finally {
      h.sqlite.close()
    }
  })

  it('middleware redirects /repo and /repo/ to /#/beta with X-Robots-Tag noindex, nofollow', async () => {
    for (const path of ['/repo', '/repo/']) {
      const res = await middlewareHandler({
        request: new Request(`https://flectos.com${path}?src=test`, { method: 'GET' }),
        next: () => new Response('next', { status: 200 }),
        env: {},
      } as never)
      expect(res.status).toBe(302)
      expect(res.headers.get('Location')).toBe('https://flectos.com/#/beta?src=test')
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    }
  })
})
