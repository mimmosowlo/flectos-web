// Il middleware come punto UNICO in cui le intestazioni di sicurezza si applicano
// (FL-28).
//
// `_headers` non vale per le risposte delle Pages Functions: qui si verifica che
// il middleware le metta su OGNI uscita — il passaggio diretto (che è il caso di
// `/api/*` e `/blossom/*`), il redirect dei deep link e la pagina localizzata —
// perché è questo che rende impossibile dimenticarsene aggiungendo un `return`
// domani.
import { describe, it, expect, vi } from 'vitest'
import { onRequest } from '../_middleware'

/** Contesto minimo: `next()` risponde come una Function qualunque. */
function contesto(percorso: string, risposta: Response = new Response('{"ok":true}', {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})) {
  return {
    request: new Request(`https://flectos.com${percorso}`, { method: 'GET' }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    next: vi.fn(async () => risposta) as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    env: {} as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    params: {}, data: {}, waitUntil: vi.fn(), passThroughOnException: vi.fn(),
  }
}

describe('il middleware mette le intestazioni su ogni uscita', () => {
  it('passaggio diretto (/api/*): nosniff presente, corpo intatto', async () => {
    const res = await onRequest(contesto('/api/prova') as never)
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=31536000')
    await expect(res.text()).resolves.toBe('{"ok":true}')
  })

  it('passaggio diretto di un blob (/blossom/<hash>): i CORS restano', async () => {
    const blob = new Response('byte', {
      status: 200,
      headers: { 'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*' },
    })
    const res = await onRequest(contesto('/blossom/' + 'a'.repeat(64), blob) as never)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })

  it('redirect dei deep link: 302 con le intestazioni', async () => {
    const res = await onRequest(contesto('/privacy') as never)
    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toBe('https://flectos.com/#/privacy')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })

  it('pagina localizzata: la CSP dell\'app NON viene sostituita', async () => {
    const html = new Response('<!doctype html><html></html>', {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'",
      },
    })
    const ctx = contesto('/it/', html)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(ctx as any).env = { ASSETS: { fetch: vi.fn(async () => html) } }

    const res = await onRequest(ctx as never)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/html')
    // Se qui comparisse `default-src 'none'` l'app non eseguirebbe piu' niente.
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'self'; script-src 'self'")
  })
})
