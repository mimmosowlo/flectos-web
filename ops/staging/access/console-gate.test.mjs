// Test del gate di `verify-console.js` in una VM Node con browser e rete
// simulati. Nessuna richiesta reale, nessun cookie.
//
// `window` COINCIDE con l'oggetto globale, come nel browser: così `fetch`
// globale è lo stesso sostituito dagli hook e il percorso di cattura viene
// realmente esercitato (il harness precedente usava oggetti distinti).
//
// Per le prove di sensibilità: VERIFY_CONSOLE_SRC=/percorso/copia.js

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const QUI = dirname(fileURLToPath(import.meta.url))
const SORGENTE_BASE = readFileSync(process.env.VERIFY_CONSOLE_SRC ?? resolve(QUI, 'verify-console.js'), 'utf8')

// Il file dichiara il buildId atteso del deployment. Il harness lo sostituisce
// con quello dello scenario, così la guardia è esercitata davvero.
function sorgente(atteso) {
  return SORGENTE_BASE.replace(/const BUILD_ID_ATTESO = '[^']*'/, `const BUILD_ID_ATTESO = '${atteso}'`)
}

const BASE = {
  host: 'flectos-staging.pages.dev',
  protocollo: 'https:',
  root: 3,
  buildId: '1792790745667-soeezwit',
  readStatus: 200,
  readType: 'application/json; charset=utf-8',
  readBody: '{"ok":true}',
  retry: '120',
  pausaStatus: 503,
  pausaBody: '{"error":"INVOICE_CREATION_PAUSED"}',
  performance: [],
  manifestLink: 'use-credentials',
}

const ROTTE = new Set([
  '/api/entitlement/reserve', '/api/entitlement/renew', '/api/nip05/reserve', '/api/nip05/renew',
])

function risposta({ status, tipo = 'application/json', retry = null, corpo = '' }) {
  return {
    status,
    headers: {
      get: (k) => {
        const n = k.toLowerCase()
        if (n === 'content-type') return tipo
        if (n === 'retry-after') return retry
        return null
      },
    },
    text: async () => corpo,
  }
}

async function esegui(over = {}) {
  const s = { ...BASE, ...over }
  const chiamate = []
  const wsCostruiti = []
  const xhrAperti = []
  const eventSourceAperti = []
  const beaconInviati = []

  let ctx
  const fetchMock = async (input, init) => {
    const url = typeof input === 'string'
      ? input
      : (input && typeof input.href === 'string' ? input.href : input && typeof input.url === 'string' ? input.url : String(input))
    chiamate.push({ api: 'fetch', url, init })

    const relativa = url.startsWith('/') ? url : new URL(url, `https://${s.host}/`).pathname
    if (relativa === '/api/push/vapid-public') {
      if (s.erroreLettura) throw new Error('network-down')
      if (s.durante) await s.durante({ ctx })
      return risposta({ status: s.readStatus, tipo: s.readType, corpo: s.readBody })
    }
    if (ROTTE.has(relativa)) {
      return risposta({ status: s.pausaStatus, tipo: 'application/json', retry: s.retry, corpo: s.pausaBody })
    }
    return risposta({ status: 200, tipo: 'text/plain', corpo: 'ok' })
  }

  class WebSocketMock {
    constructor(url) { wsCostruiti.push(String(url)); this.url = String(url) }
  }
  class XHRMock {
    open(method, url) { xhrAperti.push({ method, url: String(url) }) }
  }
  class EventSourceMock {
    constructor(url) { eventSourceAperti.push(String(url)) }
  }
  const sendBeacon = (url) => { beaconInviati.push(String(url)); return true }

  const document = {
    title: s.titolo ?? 'Flectos',
    querySelector(sel) {
      if (sel.includes('flectos-build-id')) return s.buildId ? { content: s.buildId } : null
      if (sel === '#root') return { childElementCount: s.root }
      if (sel.includes('manifest')) {
        return s.manifestLink
          ? { getAttribute: () => '/manifest.json', crossOrigin: s.manifestLink }
          : null
      }
      return null
    },
  }

  ctx = {
    document,
    location: {
      origin: `${s.protocollo}//${s.host}`,
      hostname: s.host,
      href: `${s.protocollo}//${s.host}/`,
      protocol: s.protocollo,
    },
    performance: { getEntriesByType: () => s.performance },
    navigator: { serviceWorker: { controller: {} }, sendBeacon },
    URL,
    JSON,
    console: { log() {} },
    fetch: fetchMock,
    WebSocket: WebSocketMock,
    XMLHttpRequest: XHRMock,
    EventSource: EventSourceMock,
  }
  ctx.window = ctx
  ctx.globalThis = ctx

  const originali = {
    fetch: ctx.fetch,
    ws: ctx.WebSocket,
    xhr: ctx.XMLHttpRequest.prototype.open,
    beacon: ctx.navigator.sendBeacon,
    es: ctx.EventSource,
  }

  const r = await vm.runInNewContext(sorgente(s.atteso ?? s.buildId), ctx)
  return { r, ctx, originali, chiamate, wsCostruiti, xhrAperti, eventSourceAperti, beaconInviati }
}

function hookRipristinati({ ctx, originali }) {
  return ctx.fetch === originali.fetch &&
    ctx.WebSocket === originali.ws &&
    ctx.XMLHttpRequest.prototype.open === originali.xhr &&
    ctx.navigator.sendBeacon === originali.beacon &&
    ctx.EventSource === originali.es
}

// --- gate già corretto ---------------------------------------------------------
test('gate: scenario positivo e hook ripristinati', async () => {
  const out = await esegui()
  assert.equal(out.r.esito, true)
  assert.equal(out.chiamate.length, 5)
  assert.equal(hookRipristinati(out), true)
})

test('gate: SPA vuota viene respinta', async () => {
  const { r } = await esegui({ root: 0 })
  assert.equal(r.controlli.spaMontata, false)
  assert.equal(r.esito, false)
})

test('gate: HTML al posto del JSON viene respinto', async () => {
  const { r } = await esegui({ readType: 'text/html', readBody: '<!doctype html><html></html>' })
  assert.equal(r.controlli.letturaJson, false)
  assert.equal(r.esito, false)
})

test('gate: JSON malformato viene respinto', async () => {
  const { r } = await esegui({ readBody: '{non-json' })
  assert.equal(r.controlli.letturaJson, false)
  assert.equal(r.esito, false)
})

test('gate: host di produzione in Resource Timing viene respinto', async () => {
  const { r } = await esegui({ performance: [{ name: 'https://inbox.flectos.com/x' }] })
  assert.equal(r.controlli.nessunHostProduzione, false)
  assert.equal(r.esito, false)
  assert.equal([...r.hostVietati].join(','), 'inbox.flectos.com')
})

test('gate: Retry-After assente o pausa non 503 viene respinta', async () => {
  const senzaRetry = await esegui({ retry: null })
  assert.equal(senzaRetry.r.controlli.pausaQuattroRotte, false)
  assert.equal(senzaRetry.r.esito, false)

  const non503 = await esegui({ pausaStatus: 200 })
  assert.equal(non503.r.controlli.pausaQuattroRotte, false)
  assert.equal(non503.r.esito, false)
})

test('gate: build id assente viene respinto PRIMA della rete', async () => {
  const out = await esegui({ buildId: null, atteso: BASE.buildId })
  assert.equal(out.r.esito, false)
  assert.equal(out.r.motivo, 'buildId-inatteso')
  assert.equal(out.chiamate.length, 0)
  assert.equal(out.r.richiesteEseguite, 0)
  assert.equal(hookRipristinati(out), true)
})

// --- P2: guardia dell'origine PRIMA di rete e hook ----------------------------
const ORIGINI_RIFIUTATE = [
  ['produzione', 'flectos.com'],
  ['inbox di produzione', 'inbox.flectos.com'],
  ['host estraneo', 'evil.test'],
  ['suffisso ingannevole', 'flectos-staging.pages.dev.evil.test'],
]

for (const [nome, host] of ORIGINI_RIFIUTATE) {
  test(`origine rifiutata (${nome}): zero richieste, zero hook, esito negativo`, async () => {
    const out = await esegui({ host })
    assert.equal(out.r.esito, false, `esito per ${host}`)
    assert.equal(out.r.motivo, 'origine-non-ammessa')
    assert.equal(out.chiamate.length, 0, `richieste eseguite per ${host}`)
    assert.equal(out.wsCostruiti.length, 0)
    assert.equal(out.xhrAperti.length, 0)
    assert.equal(out.eventSourceAperti.length, 0)
    assert.equal(out.beaconInviati.length, 0)
    assert.equal(hookRipristinati(out), true, `hook modificati per ${host}`)
    assert.equal(out.ctx.fetch, out.originali.fetch)
  })
}

test('origine rifiutata (HTTP su host staging): zero richieste e nessun hook', async () => {
  const out = await esegui({ protocollo: 'http:' })
  assert.equal(out.r.esito, false)
  assert.equal(out.r.motivo, 'origine-non-ammessa')
  assert.equal(out.chiamate.length, 0)
  assert.equal(hookRipristinati(out), true)
})

test('origine ammessa: hostname principale e deployment staging', async () => {
  const principale = await esegui()
  assert.equal(principale.r.esito, true)

  const deployment = await esegui({ host: 'cbe6fcc8.flectos-staging.pages.dev' })
  assert.equal(deployment.r.esito, true)
  assert.equal(deployment.r.controlli.origineStaging, true)
})

// --- P3: normalizzazione degli input degli hook -------------------------------
async function conDisturbo(input, tipo = 'fetch') {
  const out = await esegui({
    durante: async ({ ctx }) => {
      if (tipo === 'fetch') await ctx.fetch(input)
      if (tipo === 'ws') new ctx.WebSocket(input)
      if (tipo === 'xhr') new ctx.XMLHttpRequest().open('POST', input)
      if (tipo === 'beacon') ctx.navigator.sendBeacon(input, 'x')
      if (tipo === 'es') new ctx.EventSource(input)
    },
  })
  return out
}

test('hook: fetch con stringa verso host vietato viene rilevata (Resource Timing vuota)', async () => {
  const out = await conDisturbo('https://inbox.flectos.com/synthetic')
  assert.equal([...out.r.hostVietati].join(','), 'inbox.flectos.com')
  assert.equal(out.r.esito, false)
})

test('hook: fetch con oggetto URL verso host vietato viene rilevata', async () => {
  const out = await conDisturbo(new URL('https://inbox.flectos.com/synthetic'))
  assert.equal([...out.r.hostVietati].join(','), 'inbox.flectos.com')
  assert.equal(out.r.esito, false)
})

test('hook: fetch con oggetto Request verso host vietato viene rilevata', async () => {
  const out = await conDisturbo({ url: 'https://inbox.flectos.com/synthetic' })
  assert.equal([...out.r.hostVietati].join(','), 'inbox.flectos.com')
  assert.equal(out.r.esito, false)
})

test('hook: URL relativo viene risolto sull’origine staging, non marcato vietato', async () => {
  const out = await conDisturbo('/relativo')
  assert.equal([...out.r.hostVietati].join(','), '')
  assert.equal(out.r.esito, true)
  assert.ok([...out.r.rete.coperti.hookLive].includes('flectos-staging.pages.dev'))
})

test('hook: WebSocket live verso host vietato viene rilevato', async () => {
  const out = await conDisturbo('wss://inbox.flectos.com/x', 'ws')
  assert.equal([...out.r.hostVietati].join(','), 'inbox.flectos.com')
  assert.equal(out.r.esito, false)
})

test('hook: XHR, sendBeacon ed EventSource verso host vietato vengono rilevati', async () => {
  const xhr = await conDisturbo('https://inbox.flectos.com/x', 'xhr')
  assert.equal([...xhr.r.hostVietati].join(','), 'inbox.flectos.com')

  const beacon = await conDisturbo(new URL('https://inbox.flectos.com/x'), 'beacon')
  assert.equal([...beacon.r.hostVietati].join(','), 'inbox.flectos.com')

  const es = await conDisturbo('https://inbox.flectos.com/x', 'es')
  assert.equal([...es.r.hostVietati].join(','), 'inbox.flectos.com')
})

// --- comportamento e ripristino ----------------------------------------------
test('hook: argomenti inoltrati invariati e valore di ritorno preservato', async () => {
  const out = await esegui()
  const lettura = out.chiamate.find((c) => c.url === '/api/push/vapid-public')
  assert.equal(lettura.init.credentials, 'same-origin')
  const post = out.chiamate.find((c) => c.url === '/api/entitlement/reserve')
  assert.equal(post.init.method, 'POST')
  assert.equal(post.init.body, 'not-json')
  // La lettura ha prodotto il risultato atteso: il valore di ritorno è passato.
  assert.equal(out.r.lettura.status, 200)
})

test('hook: eccezione di rete propagata e hook ripristinati', async () => {
  const out = await esegui({ erroreLettura: true })
  assert.equal(out.r.esito, false)
  assert.match(String(out.r.eccezione), /network-down/)
  assert.equal(hookRipristinati(out), true)
})

// --- guardia del buildId ------------------------------------------------------
test('guardia buildId: valore diverso → zero richieste, nessun hook, esito negativo', async () => {
  const out = await esegui({ buildId: 'deployment-vecchio', atteso: BASE.buildId })
  assert.equal(out.r.esito, false)
  assert.equal(out.r.motivo, 'buildId-inatteso')
  assert.equal(out.r.richiesteEseguite, 0)
  assert.equal(out.chiamate.length, 0)
  assert.equal(out.wsCostruiti.length, 0)
  assert.equal(hookRipristinati(out), true)
  assert.equal(out.r.buildId, 'deployment-vecchio')
  assert.equal(out.r.buildIdAtteso, BASE.buildId)
})

test('manifest: attributo crossorigin assente → esito negativo', async () => {
  const out = await esegui({ manifestLink: null })
  assert.equal(out.r.controlli.manifestConCredenziali, false)
  assert.equal(out.r.esito, false)
  assert.equal(out.r.manifest.attributoPresente, false)
})

test('manifest: attributo presente ma richiesta reale non dichiarata verificata', async () => {
  const out = await esegui()
  assert.equal(out.r.manifest.attributoPresente, true)
  assert.match(out.r.manifest.richiestaReale, /DevTools/)
  assert.equal(out.r.rete.isolamentoCompleto, false)
})
