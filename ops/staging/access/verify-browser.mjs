#!/usr/bin/env node
// Verifica AUTENTICATA dello staging, eseguita nel browser dell'utente.
//
// Perché serve l'utente: l'accesso passa dall'identità Access approvata. Questo
// script NON chiede né stampa credenziali, cookie o token: apre una finestra
// Chromium temporanea (profilo usa-e-getta), attende che TU completi il login,
// poi esegue i controlli dentro la sessione autenticata.
//
// Uso:
//   node ops/staging/access/verify-browser.mjs
//   node ops/staging/access/verify-browser.mjs --timeout 600
//
// Output: riepilogo a video + JSON in ops/staging/private/ (0600), senza cookie.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../../..')
const PRIVATE = resolve(ROOT, 'ops/staging/private')
const SITO = 'https://flectos-staging.pages.dev'
const ROTTE_PAUSA = [
  '/api/entitlement/reserve',
  '/api/entitlement/renew',
  '/api/nip05/reserve',
  '/api/nip05/renew',
]
const ENDPOINT_LETTURA = '/api/push/vapid-public'
const HOST_VIETATI = ['flectos.com', 'inbox.flectos.com']

const argTimeout = process.argv.indexOf('--timeout')
const ATTESA_LOGIN_MS = (argTimeout !== -1 ? Number(process.argv[argTimeout + 1]) : 300) * 1000

const esiti = []
let problemi = 0
function esito(ok, nome, dettaglio = '') {
  if (!ok) problemi += 1
  esiti.push({ ok, nome, dettaglio })
  console.log(`${ok ? '[ OK ]' : '[FAIL]'} ${nome.padEnd(44)} ${dettaglio}`)
}

const browser = await chromium.launch({ headless: false })
const context = await browser.newContext()
const pagina = await context.newPage()

const richieste = []
const websocket = []
const erroriConsole = []
context.on('request', (r) => richieste.push(r.url()))
// I WebSocket non compaiono in Resource Timing: Playwright li espone qui.
pagina.on('websocket', (ws) => websocket.push(ws.url()))
pagina.on('console', (m) => { if (m.type() === 'error') erroriConsole.push(m.text().slice(0, 160)) })
pagina.on('pageerror', (e) => erroriConsole.push(`pageerror: ${String(e.message).slice(0, 160)}`))

console.log(`\nApro ${SITO}`)
console.log(`Completa il login Access nella finestra. Attendo fino a ${ATTESA_LOGIN_MS / 1000}s…\n`)
try {
  await pagina.goto(SITO, { waitUntil: 'domcontentloaded', timeout: 60_000 })
} catch (e) {
  console.error('\n✘ Navigazione interrotta: la finestra è stata chiusa o il browser è terminato.')
  console.error(`  ${String(e.message).split('\n')[0]}`)
  console.error('  Rilanciare lo script e completare il login senza chiudere la finestra.')
  await browser.close().catch(() => {})
  process.exit(2)
}

// Attende che si esca dal dominio Access e che la SPA abbia contenuto.
const inizio = Date.now()
let entrato = false
while (Date.now() - inizio < ATTESA_LOGIN_MS) {
  const u = new URL(pagina.url())
  if (!u.hostname.endsWith('cloudflareaccess.com')) {
    const pieno = await pagina.evaluate(() => {
      const root = document.querySelector('#root')
      return Boolean(document.readyState === 'complete' && root && root.childElementCount > 0)
    }).catch(() => false)
    if (pieno) { entrato = true; break }
  }
  await new Promise((r) => setTimeout(r, 2000))
}

if (!entrato) {
  console.error('\n✘ Login non completato entro il tempo. Nessun controllo eseguito.')
  await browser.close()
  process.exit(2)
}

console.log(`Login rilevato su ${new URL(pagina.url()).host}\n`)

// --- controlli -----------------------------------------------------------------
const cookies = await context.cookies()
const haCookieAccess = cookies.some((c) => c.name === 'CF_Authorization')
esito(haCookieAccess, 'sessione Access presente', haCookieAccess ? 'cookie CF_Authorization (valore non letto)' : 'assente')

const spa = await pagina.evaluate(() => ({
  titolo: document.title,
  rootFigli: document.querySelector('#root')?.childElementCount ?? 0,
  sw: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
}))
esito(spa.rootFigli > 0, 'SPA montata dietro Access', `titolo "${spa.titolo}", ${spa.rootFigli} nodi`)
esito(true, 'service worker attivo', spa.sw ? 'sì' : 'no (informativo)')

// Endpoint di lettura: dimostra che le chiamate same-origin non vengono bloccate.
const lettura = await pagina.evaluate(async (rotta) => {
  const r = await fetch(rotta, { credentials: 'same-origin' })
  return { status: r.status, tipo: r.headers.get('content-type') || '' }
}, ENDPOINT_LETTURA)
esito(
  lettura.status === 200 && /application\/json/i.test(lettura.tipo),
  'fetch same-origin JSON',
  `${ENDPOINT_LETTURA} → ${lettura.status} ${lettura.tipo.slice(0, 30)}`,
)

// Le quattro rotte in pausa: 503 prima di leggere il body, dopo il login.
const pausa = await pagina.evaluate(async (rotte) => {
  const out = []
  for (const rotta of rotte) {
    const r = await fetch(rotta, { method: 'POST', body: 'not-json', credentials: 'same-origin' })
    let corpo = ''
    try { corpo = (await r.text()).slice(0, 300) } catch { /* ignore */ }
    out.push({ rotta, status: r.status, retry: r.headers.get('retry-after'), corpo })
  }
  return out
}, ROTTE_PAUSA)

for (const r of pausa) {
  const giusto = r.status === 503 && /INVOICE_CREATION_PAUSED/.test(r.corpo) && r.retry === '120'
  esito(giusto, `pausa ${r.rotta}`, `${r.status} retry=${r.retry} ${/INVOICE_CREATION_PAUSED/.test(r.corpo) ? 'INVOICE_CREATION_PAUSED' : r.corpo.slice(0, 60)}`)
}

// Nessuna richiesta verso host di produzione.
const hostVisti = [...richieste, ...websocket]
  .map((u) => { try { return new URL(u).hostname.toLowerCase() } catch { return '' } })
  .filter(Boolean)
const versoProduzione = [...new Set(
  hostVisti.filter((h) => HOST_VIETATI.includes(h) || h.endsWith('.flectos.com')),
)]
esito(versoProduzione.length === 0, 'nessun host di produzione (HTTP+WS)', versoProduzione.join(', ') || '0')

const buildId = await pagina.evaluate(
  () => document.querySelector('meta[name="flectos-build-id"]')?.content ?? null,
).catch(() => null)
esito(typeof buildId === 'string' && buildId.length >= 8, 'build id del deployment', String(buildId))

// Errori console: informativi, non bloccanti.
esito(true, 'errori console (informativo)', String(erroriConsole.length))
if (erroriConsole.length) console.log('        primi:', erroriConsole.slice(0, 5).join(' | '))

// --- report --------------------------------------------------------------------
mkdirSync(PRIVATE, { recursive: true, mode: 0o700 })
const file = resolve(PRIVATE, `verify-browser-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
const report = {
  format: 'flectos-staging-auth-verify-v1',
  when: new Date().toISOString(),
  url: pagina.url(),
  buildId,
  cookieAccess: haCookieAccess, // solo booleano
  spa: { titolo: spa.titolo, rootFigli: spa.rootFigli, serviceWorker: spa.sw },
  lettura,
  pausa: pausa.map(({ rotta, status, retry, corpo }) => ({ rotta, status, retry, haCodicePausa: /INVOICE_CREATION_PAUSED/.test(corpo) })),
  versoProduzione,
  websocket: {
    totale: websocket.length,
    host: [...new Set(websocket.map((u) => { try { return new URL(u).hostname } catch { return '' } }).filter(Boolean))],
    nonCoperti: ['WebSocket aperti prima del listener', 'richieste originate da service worker'],
  },
  erroriConsole: erroriConsole.length,
  esiti,
}
writeFileSync(file, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })

console.log(`\n${problemi === 0 ? 'VERIFICA AUTENTICATA OK' : `VERIFICA: ${problemi} problemi`}`)
console.log(`Report: ${file}`)
await browser.close()
process.exit(problemi === 0 ? 0 : 1)
