// W-SEC-2 (audit 2026-12-05): /blossom/mirror contattava l'host remoto PRIMA di
// controllare quota e rate-limit. Qualunque chiave gratuita, anche a quota
// esaurita o oltre il limite, poteva far scaricare al server URL a sua scelta.
import { afterEach, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import { onRequest } from '../blossom/mirror'

vi.mock('../lib/blossom/auth', () => ({
  verifyBlossomAuth: () => ({
    ok: true,
    pubkey: 'a'.repeat(64),
    event: {
      id: crypto.randomUUID().replace(/-/g, '').padEnd(64, '0'),
      tags: [['x', crypto.randomUUID().replace(/-/g, '').padEnd(64, '0')]],
    },
  }),
}))
afterEach(() => vi.unstubAllGlobals())

function db() {
  const h = sqliteD1(), dir = new URL('../../migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) h.sqlite.exec(readFileSync(new URL(f, dir), 'utf8'))
  return h
}
const mirror = (h: ReturnType<typeof db>) => onRequest({
  request: new Request('https://example.com/blossom/mirror', { method: 'PUT', body: JSON.stringify({ url: 'https://example.org/file' }) }),
  env: { DB: h.db, BLOSSOM_RATE_MAX: '5', BLOSSOM_BUCKET: { put: vi.fn(), head: vi.fn().mockResolvedValue(null) } },
} as never)

it('oltre il rate-limit non contatta più l’host remoto', async () => {
  const h = db()
  try {
    const remoto = vi.fn().mockResolvedValue(new Response('x', { status: 404 }))
    vi.stubGlobal('fetch', remoto)
    const stati: number[] = []
    for (let i = 0; i < 40; i++) stati.push((await mirror(h)).status)
    const fermati = stati.filter(s => s === 429).length
    expect(fermati).toBe(35)
    // Ogni richiesta fermata dal rate-limit non ha toccato la rete.
    expect(remoto).toHaveBeenCalledTimes(stati.length - fermati)
  } finally { h.sqlite.close() }
})
