// Revisione Gemini su f598cde8: il rate-limit del mirror stava dentro
// `if (!alreadyOwns)`. Bastava caricare un blob qualsiasi e poi chiedere mirror
// infiniti con lo stesso `x`, verso URL a scelta: il server scaricava senza freno.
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
      tags: [['x', 'b'.repeat(64)]],
    },
  }),
}))
vi.mock('../lib/blossom/uploadPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/blossom/uploadPolicy')>()),
  blobUploadAllowance: async () => ({ alreadyOwns: true, isFree: false, quotaBytes: 0, usage: 0, cap: 100 * 1024 * 1024, exhausted: false }),
}))
afterEach(() => vi.unstubAllGlobals())

function db() {
  const h = sqliteD1(), dir = new URL('../../migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) h.sqlite.exec(readFileSync(new URL(f, dir), 'utf8'))
  return h
}

it('anche per un blob già posseduto il mirror rispetta il rate-limit', async () => {
  const h = db()
  try {
    const remoto = vi.fn().mockResolvedValue(new Response('x', { status: 404 }))
    vi.stubGlobal('fetch', remoto)
    const stati: number[] = []
    for (let i = 0; i < 20; i++) {
      stati.push((await onRequest({
        request: new Request('https://example.com/blossom/mirror', { method: 'PUT', body: JSON.stringify({ url: `https://example.org/f${i}` }) }),
        env: { DB: h.db, BLOSSOM_RATE_MAX: '5', BLOSSOM_BUCKET: { put: vi.fn(), head: vi.fn().mockResolvedValue(null) } },
      } as never)).status)
    }
    expect(stati.filter(s => s === 429).length).toBe(15)
    expect(remoto).toHaveBeenCalledTimes(5)
  } finally { h.sqlite.close() }
})

it('un host che non risponde non tiene appesa la richiesta', async () => {
  const h = db()
  try {
    // Solo il timer delle intestazioni (10 s) viene accorciato; gli altri restano
    // veri. Con i fake timer il tempo correva avanti prima che la fetch partisse.
    const vero = globalThis.setTimeout
    vi.stubGlobal('setTimeout', ((cb: () => void, ms?: number) => vero(cb, ms === 10_000 ? 20 : ms)) as typeof setTimeout)
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_, rej) => {
      init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))
    })))
    const r = await onRequest({
      request: new Request('https://example.com/blossom/mirror', { method: 'PUT', body: JSON.stringify({ url: 'https://example.org/lento' }) }),
      env: { DB: h.db, BLOSSOM_RATE_MAX: '5', BLOSSOM_BUCKET: { put: vi.fn(), head: vi.fn().mockResolvedValue(null) } },
    } as never)
    expect(r.status).toBe(502)
    expect(r.headers.get('X-Reason')).toBe('upstream_timeout')
  } finally { h.sqlite.close() }
})
