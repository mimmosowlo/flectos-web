import './self-shim'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NavigationRoute } from 'workbox-routing'

// Override usati SOLO dalle prove di sensibilità: puntano a copie mutate senza
// toccare il working tree. In esecuzione normale restano il modulo e l'HTML reali.
const routing = await import(process.env.VERIFY_ROUTING_MODULE ?? '../routing')
const { NAVIGATION_DENYLIST, isInfrastructurePath, shouldHandleStatic } = routing

// La classe è quella realmente installata: non una copia della logica.
const route = new NavigationRoute(() => Promise.resolve(new Response('index')), { denylist: NAVIGATION_DENYLIST })

// RouteMatchCallbackOptions richiede event, request, url, sameOrigin.
function opzioni(path: string, mode: RequestMode = 'navigate') {
  return {
    event: undefined as unknown as ExtendableEvent,
    request: { mode } as unknown as Request,
    url: new URL(path, 'https://flectos-staging.pages.dev'),
    sameOrigin: true,
  }
}

function naviga(path: string): boolean {
  return Boolean(route.match(opzioni(path)))
}

describe('routing service worker: perimetro infrastrutturale', () => {
  it('serve le normali rotte SPA', () => {
    expect(naviga('/')).toBe(true)
    expect(naviga('/settings')).toBe(true)
    expect(naviga('/chat/abc')).toBe(true)
  })

  it('non serve il callback Access con la SPA', () => {
    expect(naviga('/cdn-cgi/access/authorized?nonce=synthetic&state=synthetic')).toBe(false)
  })

  it('non serve il login Access con la SPA', () => {
    expect(naviga('/cdn-cgi/access/login')).toBe(false)
  })

  it('non serve altri percorsi /cdn-cgi/', () => {
    expect(naviga('/cdn-cgi/trace')).toBe(false)
    expect(naviga('/cdn-cgi/challenge-platform/h/b')).toBe(false)
  })

  it('mantiene le esclusioni API e file', () => {
    expect(naviga('/api/push/vapid-public')).toBe(false)
    expect(naviga('/manifest.json')).toBe(false)
    expect(naviga('/assets/index-abc.js')).toBe(false)
  })

  it('non intercetta richieste non-navigate', () => {
    expect(route.match(opzioni('/settings', 'cors'))).toBe(false)
  })
})

describe('routing service worker: regola statica same-origin', () => {
  it('esclude i percorsi infrastrutturali anche non-navigate', () => {
    expect(isInfrastructurePath('/cdn-cgi/access/authorized')).toBe(true)
    expect(shouldHandleStatic({ sameOrigin: true, mode: 'cors', pathname: '/cdn-cgi/access/authorized' })).toBe(false)
    expect(shouldHandleStatic({ sameOrigin: true, mode: 'no-cors', pathname: '/cdn-cgi/trace' })).toBe(false)
  })

  it('continua a gestire asset e file statici', () => {
    expect(shouldHandleStatic({ sameOrigin: true, mode: 'cors', pathname: '/icons/icon-192.png' })).toBe(true)
    expect(shouldHandleStatic({ sameOrigin: true, mode: 'cors', pathname: '/icons/badge-96.png' })).toBe(true)
    expect(shouldHandleStatic({ sameOrigin: true, mode: 'no-cors', pathname: '/favicon.ico' })).toBe(true)
  })

  it('non gestisce navigazioni né richieste cross-origin', () => {
    expect(shouldHandleStatic({ sameOrigin: true, mode: 'navigate', pathname: '/' })).toBe(false)
    expect(shouldHandleStatic({ sameOrigin: false, mode: 'cors', pathname: '/manifest.json' })).toBe(false)
  })

  it('esclude /share-target dalla regola statica', () => {
    expect(shouldHandleStatic({ sameOrigin: true, mode: 'cors', pathname: '/share-target' })).toBe(false)
    expect(shouldHandleStatic({ sameOrigin: true, mode: 'no-cors', pathname: '/share-target/' })).toBe(false)
  })
})

describe('manifest protetto da Access', () => {
  it('l’HTML collega il manifest con credenziali', () => {
    const html = readFileSync(resolve(process.cwd(), process.env.VERIFY_MANIFEST_HTML ?? 'index.html'), 'utf8')
    const link = html.match(/<link[^>]+rel="manifest"[^>]*>/)?.[0] ?? ''
    expect(link).toContain('href="/manifest.json"')
    expect(link).toContain('crossorigin="use-credentials"')
  })
})
