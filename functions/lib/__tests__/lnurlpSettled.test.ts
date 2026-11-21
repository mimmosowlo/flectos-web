import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { sqliteD1 } from './sqliteDb'
import { MAX_REQUESTED_RELAYS, requestedRelays } from '../donations'
import { onRequestPost } from '../../api/lnurlp/settled'

const migration = (name: string) => readFileSync(new URL(`../../../migrations/${name}`, import.meta.url), 'utf8')

describe('requestedRelays', () => {
  it('caps the relays a zap request can make the Worker contact', () => {
    const many = Array.from({ length: 300 }, (_, i) => `wss://r${i}.example`)
    const out = requestedRelays({ tags: [['relays', ...many]] })
    expect(out).toHaveLength(MAX_REQUESTED_RELAYS)
    expect(out[0]).toBe('wss://r0.example')
  })

  it('keeps only wss:// URLs, without duplicates', () => {
    expect(requestedRelays({ tags: [['relays', 'wss://a.example', 'https://b.example', 'wss://a.example', 'ws://c.example']] }))
      .toEqual(['wss://a.example'])
    expect(requestedRelays({ tags: [] })).toEqual([])
    expect(requestedRelays({})).toEqual([])
  })
})

describe('POST /api/lnurlp/settled rate limit', () => {
  const hash = 'b'.repeat(64)

  function setup(extraEnv: Record<string, string> = {}) {
    const h = sqliteD1()
    h.sqlite.exec(migration('0006_zap_pending.sql'))
    h.sqlite.exec(migration('0013_rate_limits.sql'))
    const env = { DB: h.db, PHOENIXD_URL: 'https://node.test', PHOENIXD_PASSWORD: 'pw', LNURL_SETTLED_MAX: '3', ...extraEnv }
    const call = async (ip: string) =>
      (await onRequestPost({
        env,
        request: new Request('https://flectos.com/api/lnurlp/settled', {
          method: 'POST',
          headers: { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentHash: hash }),
        }),
      } as never)) as Response
    return { h, call }
  }

  it('refuses an IP past the threshold with 429, without touching the node', async () => {
    const { h, call } = setup()
    try {
      for (let i = 0; i < 3; i++) expect((await call('203.0.113.9')).status).toBe(200)
      const r = await call('203.0.113.9')
      expect(r.status).toBe(429)
      expect(await r.json()).toEqual({ error: 'rate_limited' })
      // un altro IP ha il suo budget
      expect((await call('198.51.100.4')).status).toBe(200)
    } finally { h.sqlite.close() }
  })

  it('never throttles the phoenixd node, so legitimate receipts are not lost', async () => {
    const { h, call } = setup({ PHOENIXD_WEBHOOK_IP: '192.0.2.10' })
    try {
      for (let i = 0; i < 10; i++) expect((await call('192.0.2.10')).status).toBe(200)
      expect(h.sqlite.prepare("SELECT COUNT(*) AS n FROM rate_limit_log WHERE subject='192.0.2.10'").get()!.n).toBe(0)
    } finally { h.sqlite.close() }
  })

  it('validates the hash before spending any budget', async () => {
    const { h } = setup()
    try {
      const r = (await onRequestPost({
        env: { DB: h.db, PHOENIXD_URL: 'https://node.test', PHOENIXD_PASSWORD: 'pw' },
        request: new Request('https://flectos.com/api/lnurlp/settled', { method: 'POST', body: JSON.stringify({ paymentHash: 'nope' }) }),
      } as never)) as Response
      expect(r.status).toBe(400)
      expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM rate_limit_log').get()!.n).toBe(0)
    } finally { h.sqlite.close() }
  })
})
