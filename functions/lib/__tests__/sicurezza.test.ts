// Le intestazioni di sicurezza sulle risposte delle Pages Functions (FL-28).
//
// Il finding diceva "_headers may not apply to Pages Functions responses", ed era
// classificato "da misurare". La risposta è nella documentazione Cloudflare —
// non si applicano — quindi si chiude con del codice: la parte da verificare è
// che il codice NON rompa quello che passa di qui. Su `/blossom/*` viaggiano i
// CORS verso i client di terzi e la `Cache-Control` immutabile dei blob: una
// difesa che li sovrascrivesse spegnerebbe gli upload di tutti, e sarebbe un
// guasto travestito da irrobustimento.
import { describe, it, expect } from 'vitest'
import { conHeaderSicurezza } from '../sicurezza'

const HTTPS = new Request('https://flectos.com/api/prova')
const HTTP = new Request('http://localhost:8788/api/prova')

function risposta(body: string | null = '{"ok":true}', headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

describe('intestazioni di sicurezza sulle risposte delle Functions', () => {
  it('aggiunge nosniff, referrer-policy e la CSP per i non-documenti', () => {
    const out = conHeaderSicurezza(risposta(), HTTPS)
    expect(out.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(out.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(out.headers.get('Content-Security-Policy')).toBe("default-src 'none'; base-uri 'none'")
  })

  it('NON sovrascrive cio\' che la rotta ha deciso: i CORS di /blossom sopravvivono', () => {
    // E' il test che conta. Se questa riga cadesse, i client Blossom di terzi non
    // potrebbero piu' scaricare i blob, e il guasto sarebbe invisibile ai test
    // delle rotte (che non passano dal middleware).
    const out = conHeaderSicurezza(
      risposta('blob', { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=31536000, immutable' }),
      HTTPS,
    )
    expect(out.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(out.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable')
    expect(out.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })

  it('non mette la CSP stretta su un documento HTML: azzererebbe l\'app', () => {
    // L'HTML dell'app ha la sua CSP (`script-src 'self'`), che arriva da
    // `public/_headers` via `ASSETS.fetch`. `default-src 'none'` la
    // sostituirebbe e l'app non eseguirebbe piu' niente: schermo bianco.
    const html = new Response('<!doctype html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'self'" },
    })
    const out = conHeaderSicurezza(html, HTTPS)
    expect(out.headers.get('Content-Security-Policy')).toBe("default-src 'self'; script-src 'self'")
  })

  it('HSTS solo su https: su http non ha effetto e sarebbe rumore', () => {
    expect(conHeaderSicurezza(risposta(), HTTPS).headers.get('Strict-Transport-Security')).toContain('max-age=31536000')
    expect(conHeaderSicurezza(risposta(), HTTP).headers.get('Strict-Transport-Security')).toBeNull()
  })

  it('non tocca stato, tipo e corpo della risposta', () => {
    const out = conHeaderSicurezza(risposta('{"ok":true}'), HTTPS)
    expect(out.status).toBe(200)
    expect(out.headers.get('Content-Type')).toBe('application/json')
    return expect(out.text()).resolves.toBe('{"ok":true}')
  })

  it('regge una risposta senza corpo (204) e una di errore', async () => {
    const vuota = conHeaderSicurezza(new Response(null, { status: 204 }), HTTPS)
    expect(vuota.status).toBe(204)
    expect(vuota.headers.get('X-Content-Type-Options')).toBe('nosniff')

    const errore = conHeaderSicurezza(new Response('{"error":"nope"}', { status: 403 }), HTTPS)
    expect(errore.status).toBe(403)
    await expect(errore.text()).resolves.toBe('{"error":"nope"}')
  })

  it('non dichiara una CSP vuota due volte se la rotta ne ha gia\' una', () => {
    const out = conHeaderSicurezza(risposta('x', { 'Content-Security-Policy': "default-src 'none'" }), HTTPS)
    expect(out.headers.get('Content-Security-Policy')).toBe("default-src 'none'")
  })
})
