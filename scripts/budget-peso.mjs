// Budget di PESO della landing pubblica: impedisce una regressione, non insegue un
// miglioramento.
//
// Perché non Lighthouse: il punteggio di prestazioni mobile oscilla di oltre 15 punti
// sulla stessa build (misurato il 2026-09-20 sulla stessa pagina: 95 su PageSpeed
// Insights, 88 e 77 qui, in run consecutivi). Il peso dei file eager no: a parità di
// sorgente è sempre lo stesso numero, quindi è l'unica cosa su cui un check in CI può
// dire "hai sbagliato" senza mentire.
//
// Cosa misura: apre la landing in un browser vero, registra le richieste che la pagina
// fa davvero e somma i byte gzip dei file eager — gli script e i font. Non guarda il
// punteggio, non misura tempi: solo peso.
//
// Uso:
//   npm run build
//   npm run preview -- --port 4173 &
//   node scripts/budget-peso.mjs --url http://127.0.0.1:4173/ --dist dist
//
// Il browser di Playwright va installato una volta: npx playwright install chromium
// Con CHROME_PATH=/percorso/chrome si usa un Chrome già presente (così il check gira
// anche su una macchina dove Playwright non ha scaricato il suo).
//
// Il Service Worker è BLOCCATO di proposito: il precache che parte in background non
// fa parte del primo caricamento, e senza SW la misura è la stessa a ogni run. Cosa
// scarica il precache si verifica a parte (psi-flectos/verify-sw-cache.js).

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { chromium } from 'playwright'

// ── Soglie ────────────────────────────────────────────────────────────────────────
//
// Tetto = quello che la landing pesa OGGI, non un obiettivo da raggiungere. Alzarlo è
// una decisione, non un fix: se una modifica sfora, la domanda giusta è "cosa ho messo
// nel bundle eager?", non "quanto alzo la soglia?".
//
// Misurato il 2026-09-20 sulla build 371cb68 (10 script + 4 font, gzip livello 9):
//   script eager  255,6 KiB  → soglia 256 KiB (260 dal 2026-12-02, vedi sotto)
//   font eager    183,3 KiB  → soglia 184 KiB
//
// Arrotondate al KiB successivo e non al valore esatto: gzip non promette lo stesso
// byte in uscita su versioni diverse di zlib, e un check che diventa rosso per 30 byte
// di differenza fra due Node non insegna niente a nessuno.
//
// 2026-12-02, alzata da 256 a 260 KiB (decisione dell'utente, scritta qui come la
// regola sopra chiede): nostr-tools 2.23.5 -> 2.26.1 aggiunge circa 4 KiB gzip al
// bundle eager. In cambio corregge un ciclo infinito di nip19.decode su un
// nprofile malformato (un QR basta a bloccare la scheda) e fa rigettare publish()
// quando un relay e' irraggiungibile, invece di contarlo come consegna. Misura
// dopo il bump: script eager 257,4 KiB. Il margine resta stretto di proposito.
const LIMITE_JS_KIB = 260
const LIMITE_FONT_KIB = 184

// ── Argomenti ─────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2)
const arg = (nome, difetto) => {
  const i = args.indexOf(`--${nome}`)
  return i !== -1 && args[i + 1] ? args[i + 1] : difetto
}
const URL_ = arg('url', process.env.BASE || 'http://127.0.0.1:4173/').replace(/\/?$/, '/')
const DIST = path.resolve(arg('dist', 'dist'))
const ETICHETTA = arg('label', '')

const limiteJs = Number(arg('js', LIMITE_JS_KIB))
const limiteFont = Number(arg('font', LIMITE_FONT_KIB))

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`ERRORE: in ${DIST} non c'è index.html: passa --dist <cartella della build>`)
  process.exit(2)
}

/** Aspetta che il server risponda: la CI non ha un `sleep` affidabile. */
async function attendiServer(url, tentativi = 60) {
  for (let i = 0; i < tentativi; i++) {
    try {
      const r = await fetch(url, { redirect: 'manual' })
      if (r.status < 500) return true
    } catch { /* non ancora in ascolto */ }
    await new Promise((r) => setTimeout(r, 500))
  }
  return false
}

;(async () => {
  if (!(await attendiServer(URL_))) {
    console.error(`ERRORE: ${URL_} non risponde. Hai avviato il server della build?`)
    process.exit(2)
  }

  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ['--no-sandbox'],
  })
  // `serviceWorkers: 'block'`: vedi l'intestazione. Il contesto è nuovo, quindi la
  // misura non eredita cache né storage da un run precedente.
  const contesto = await browser.newContext({ serviceWorkers: 'block' })
  const pagina = await contesto.newPage()

  const richieste = []
  pagina.on('response', (r) => richieste.push({ url: r.url(), tipo: r.request().resourceType() }))
  try {
    await pagina.goto(URL_, { waitUntil: 'load', timeout: 60000 })
    await pagina.waitForTimeout(4000) // lascia partire gli import dinamici della landing
  } finally {
    await browser.close()
  }

  // Una richiesta per URL, e solo dal sito: le stesse condizioni a ogni run.
  const base = URL_.replace(/\/$/, '')
  const uniche = new Map()
  for (const r of richieste) {
    const pulito = r.url.split('?')[0]
    if (!pulito.startsWith(base)) continue
    if (r.url.includes('__WB_REVISION__')) continue // precache del SW, non primo caricamento
    uniche.set(pulito, r)
  }

  const perTipo = {}
  const righe = []
  for (const [url, r] of uniche) {
    let rel = url.slice(base.length).split('?')[0]
    if (rel === '' || rel === '/') rel = '/index.html'
    const file = path.join(DIST, rel)
    const esiste = fs.existsSync(file) && fs.statSync(file).isFile()
    const raw = esiste ? fs.statSync(file).size : 0
    const gz = esiste ? zlib.gzipSync(fs.readFileSync(file), { level: 9 }).length : 0
    perTipo[r.tipo] = perTipo[r.tipo] || { n: 0, raw: 0, gz: 0 }
    perTipo[r.tipo].n++
    perTipo[r.tipo].raw += raw
    perTipo[r.tipo].gz += gz
    righe.push({ tipo: r.tipo, rel, raw, gz })
  }

  const scegli = (tipi) => righe.filter((r) => tipi.includes(r.tipo))
  const somma = (v, campo) => v.reduce((a, x) => a + x[campo], 0)
  const kib = (b) => (b / 1024).toFixed(1)

  console.log(`\n=== peso eager della landing ${ETICHETTA ? '— ' + ETICHETTA : ''} (${URL_}) ===`)
  for (const [t, v] of Object.entries(perTipo).sort()) {
    console.log(`  ${t.padEnd(11)} ${String(v.n).padStart(3)} file  ${kib(v.raw).padStart(8)} KiB raw  ${kib(v.gz).padStart(7)} KiB gzip`)
  }

  const js = scegli(['script'])
  const font = scegli(['font'])
  const jsKib = somma(js, 'gz') / 1024
  const fontKib = somma(font, 'gz') / 1024

  console.log(`\n  script eager  ${js.length} file  ${kib(somma(js, 'raw'))} KiB raw  ${jsKib.toFixed(1)} KiB gzip  (tetto ${limiteJs} KiB)`)
  for (const r of js.sort((a, b) => b.gz - a.gz)) {
    console.log(`    ${kib(r.gz).padStart(7)} KiB gzip  ${r.rel}`)
  }
  console.log(`\n  font eager    ${font.length} file  ${kib(somma(font, 'raw'))} KiB raw  ${fontKib.toFixed(1)} KiB gzip  (tetto ${limiteFont} KiB)`)
  for (const r of font.sort((a, b) => b.gz - a.gz)) {
    console.log(`    ${kib(r.gz).padStart(7)} KiB gzip  ${r.rel}`)
  }

  const sforamenti = []
  if (jsKib > limiteJs) sforamenti.push(`script eager ${jsKib.toFixed(1)} KiB > ${limiteJs} KiB (+${(jsKib - limiteJs).toFixed(1)})`)
  if (fontKib > limiteFont) sforamenti.push(`font eager ${fontKib.toFixed(1)} KiB > ${limiteFont} KiB (+${(fontKib - limiteFont).toFixed(1)})`)

  if (sforamenti.length) {
    console.error(`\n✗ BUDGET DI PESO SFORATO\n  ` + sforamenti.join('\n  '))
    console.error(`\n  Il file in più è quasi sempre un import eager che poteva essere lazy,`)
    console.error(`  o un asset che poteva restare fuori dal percorso della landing.`)
    console.error(`  Alzare la soglia è una decisione: va scritta, non fatta in silenzio.`)
    process.exit(1)
  }

  console.log(`\n✓ dentro il budget (script ${jsKib.toFixed(1)}/${limiteJs} KiB, font ${fontKib.toFixed(1)}/${limiteFont} KiB)`)
})()
