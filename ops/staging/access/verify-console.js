// Verifica autenticata da CONSOLE del browser, dopo il login Access.
//
// Restituisce un oggetto con controlli SEPARATI e un `esito` che è vero solo se
// TUTTI i controlli richiesti passano. Non legge né stampa cookie o token.
//
// PERIMETRO: prima di installare hook o chiamare la rete si verificano
//   1. origine HTTPS su un hostname staging previsto dal piano;
//   2. buildId dell'HTML uguale a quello atteso per questo deployment.
// Se una delle due non torna, lo snippet termina con zero richieste e nessun
// hook installato.
//
// Copertura di rete: hook installati all'avvio + Resource Timing.
// NON vede i WebSocket aperti prima dell'esecuzione né il traffico generato da
// un service worker: per quelli serve il pannello Network (VERIFY-NETWORK.md).
// `isolamentoCompleto` resta quindi `false` per costruzione.

(async () => {
  // BuildId del deployment staging verificato (24 ottobre 2026).
  const BUILD_ID_ATTESO = '1792854131641-au9r3hv2'

  const quando = new Date().toISOString()
  const origin = location.origin
  const host = location.hostname
  const protocollo = location.protocol
  const ammesso = (h) => h === 'flectos-staging.pages.dev' || h.endsWith('.flectos-staging.pages.dev')
  const origineValida = protocollo === 'https:' && ammesso(host)
  const buildId = document.querySelector('meta[name="flectos-build-id"]')?.content ?? null
  const linkManifest = document.querySelector('link[rel="manifest"]')
  const attributoManifest = linkManifest ? linkManifest.crossOrigin || null : null

  // --- guardia: nessun hook, nessuna richiesta ------------------------------
  if (!origineValida || buildId !== BUILD_ID_ATTESO) {
    const rifiuto = {
      quando,
      origin,
      buildId,
      buildIdAtteso: BUILD_ID_ATTESO,
      esito: false,
      motivo: origineValida ? 'buildId-inatteso' : 'origine-non-ammessa',
      controlli: {
        origineStaging: origineValida,
        buildIdAtteso: buildId === BUILD_ID_ATTESO,
      },
      manifest: {
        href: linkManifest ? linkManifest.getAttribute('href') : null,
        attributoCrossorigin: attributoManifest,
        attributoPresente: attributoManifest === 'use-credentials',
        richiestaReale: 'non eseguita: guardia intervenuta prima della rete',
      },
      lettura: null,
      pausa: [],
      hostVietati: [],
      richiesteEseguite: 0,
      rete: {
        coperti: { hookLive: [], resourceTiming: [] },
        nonCoperti: ['nessuna cattura: guardia intervenuta'],
        isolamentoCompleto: false,
        nota: 'nessuna richiesta eseguita e hook non installati (perimetro)',
      },
      spa: null,
      eccezione: null,
    }
    console.log(JSON.stringify(rifiuto, null, 2))
    // In DevTools `copy` scrive negli appunti: il filtro della Console può
    // nascondere console.log, ma non gli appunti.
    try { if (typeof copy === 'function') copy(JSON.stringify(rifiuto, null, 2)) } catch { /* non DevTools */ }
    return rifiuto
  }

  const ROTTE = [
    '/api/entitlement/reserve',
    '/api/entitlement/renew',
    '/api/nip05/reserve',
    '/api/nip05/renew',
  ]
  const LETTURA = '/api/push/vapid-public'
  const vietato = (h) => h === 'flectos.com' || h.endsWith('.flectos.com')

  // --- normalizzazione input: stringa, URL, Request --------------------------
  const hostDa = (input) => {
    try {
      let u
      if (typeof input === 'string') u = new URL(input, location.href)
      else if (input && typeof input.href === 'string') u = new URL(input.href, location.href) // URL
      else if (input && typeof input.url === 'string') u = new URL(input.url, location.href) // Request
      else return null
      return u.hostname.toLowerCase()
    } catch {
      return null
    }
  }
  const visti = new Set()
  const nota = (input) => {
    const h = hostDa(input)
    if (h) visti.add(h)
  }

  // --- hook (ripristinati a fine verifica, riferimenti ORIGINALI) ------------
  const originali = {
    fetch: window.fetch,
    ws: window.WebSocket,
    xhr: window.XMLHttpRequest?.prototype?.open,
    beacon: navigator.sendBeacon,
    eventSource: window.EventSource,
  }
  if (originali.fetch) {
    window.fetch = function (...args) { nota(args[0]); return originali.fetch.apply(this, args) }
  }
  if (originali.ws) {
    window.WebSocket = new Proxy(originali.ws, {
      construct(target, args, newTarget) { nota(args[0]); return Reflect.construct(target, args, newTarget) },
    })
  }
  if (originali.xhr) {
    window.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      nota(url)
      return originali.xhr.apply(this, [method, url, ...rest])
    }
  }
  if (originali.beacon) {
    navigator.sendBeacon = function (...args) { nota(args[0]); return originali.beacon.apply(navigator, args) }
  }
  if (originali.eventSource) {
    window.EventSource = new Proxy(originali.eventSource, {
      construct(target, args, newTarget) { nota(args[0]); return Reflect.construct(target, args, newTarget) },
    })
  }

  let lettura = null
  const pausa = []
  let eccezione = null
  try {
    const r = await fetch(LETTURA, { credentials: 'same-origin' })
    let json = null
    let testo = ''
    try { testo = await r.text(); json = JSON.parse(testo) } catch { /* non JSON */ }
    lettura = {
      rotta: LETTURA,
      status: r.status,
      contentTipo: (r.headers.get('content-type') || '').slice(0, 40),
      jsonValido: json !== null && typeof json === 'object',
    }

    for (const rotta of ROTTE) {
      const rr = await fetch(rotta, { method: 'POST', body: 'not-json', credentials: 'same-origin' })
      let corpo = ''
      try { corpo = (await rr.text()).slice(0, 300) } catch { /* ignore */ }
      pausa.push({
        rotta,
        status: rr.status,
        retryAfter: rr.headers.get('retry-after'),
        haCodicePausa: /INVOICE_CREATION_PAUSED/.test(corpo),
      })
    }
  } catch (e) {
    eccezione = String(e && e.message ? e.message : e).slice(0, 200)
  } finally {
    if (originali.fetch) window.fetch = originali.fetch
    if (originali.ws) window.WebSocket = originali.ws
    if (originali.xhr) window.XMLHttpRequest.prototype.open = originali.xhr
    if (originali.beacon) navigator.sendBeacon = originali.beacon
    if (originali.eventSource) window.EventSource = originali.eventSource
  }

  // Resource Timing (solo voci disponibili; buffer limitato).
  const daPerformance = [...new Set(
    performance.getEntriesByType('resource')
      .map((e) => { try { return new URL(e.name).hostname.toLowerCase() } catch { return '' } })
      .filter(Boolean),
  )]
  const hostVietati = [...new Set([...daPerformance, ...visti].filter(vietato))]
  const root = document.querySelector('#root')?.childElementCount ?? 0
  const titolo = document.title || ''

  const controlli = {
    origineStaging: true,
    buildIdAtteso: true,
    spaMontata: root > 0 && titolo.length > 0,
    manifestConCredenziali: attributoManifest === 'use-credentials',
    letturaJson: Boolean(lettura && lettura.status === 200 &&
      /application\/json/i.test(lettura.contentTipo) && lettura.jsonValido),
    pausaQuattroRotte: pausa.length === 4 &&
      pausa.every((p) => p.status === 503 && p.retryAfter === '120' && p.haCodicePausa),
    nessunHostProduzione: hostVietati.length === 0,
    nessunaEccezione: eccezione === null,
  }
  const esito = Object.values(controlli).every(Boolean)

  const risultato = {
    quando,
    origin,
    buildId,
    buildIdAtteso: BUILD_ID_ATTESO,
    controlli,
    esito,
    manifest: {
      href: linkManifest ? linkManifest.getAttribute('href') : null,
      attributoCrossorigin: attributoManifest,
      attributoPresente: attributoManifest === 'use-credentials',
      // L'attributo è verificato qui; il fatto che il BROWSER abbia recuperato
      // il manifest va osservato in DevTools (Application → Manifest / Network).
      richiestaReale: 'non verificabile dallo snippet; usare DevTools → Application → Manifest e filtro Network "manifest"',
    },
    lettura,
    pausa,
    hostVietati,
    rete: {
      coperti: { hookLive: [...visti].sort(), resourceTiming: daPerformance.sort() },
      nonCoperti: [
        'WebSocket aperti prima dell\'esecuzione dello snippet',
        'richieste originate da un service worker',
        'traffico di altre schede o worker',
      ],
      // Resource Timing + hook non provano l'assenza universale di traffico.
      isolamentoCompleto: false,
      nota: 'nessun host vietato osservato nella cattura disponibile; la copertura completa richiede il pannello Network con Preserve log (VERIFY-NETWORK.md)',
    },
    spa: { root, titolo, serviceWorker: !!navigator.serviceWorker?.controller },
    eccezione,
  }
  console.log(JSON.stringify(risultato, null, 2))
  try { if (typeof copy === 'function') copy(JSON.stringify(risultato, null, 2)) } catch { /* non DevTools */ }
  return risultato
})()
