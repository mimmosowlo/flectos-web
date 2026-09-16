// Copertina Open Graph (public/og-cover.png).
//
// La cover non è un'immagine disegnata a mano: è la landing resa a 1200×630.
// Marchio, font, gradienti e colori vengono dal prodotto: logo.svg, i quattro
// pesi di Inter in public/fonts/, il gradiente .dark .hero-glow di src/index.css
// e i token landing.* di tailwind.config.ts. Se cambia uno di quelli, si rilancia
// questo script e la cover torna coerente; nessun PNG opaco da ritoccare.
//
// Uso:
//   node docs/landing/copertina.mjs
//   node docs/landing/copertina.mjs --prova   (scrive solo in schermate/, non
//                                              tocca public/og-cover.png)

import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Percorsi relativi allo script: si lancia da qualunque cartella.
const dir = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(dir, '../..')
const prova = process.argv.includes('--prova')
const dest = prova ? `${dir}/schermate/og-cover-prova.png` : `${repo}/public/og-cover.png`

const FONT = `${repo}/public/fonts`
const perFont = (f) => fs.readFileSync(`${FONT}/${f}`).toString('base64')
const fontCss = `
  @font-face { font-family: 'Inter'; font-weight: 400; font-style: normal;
    src: url(data:font/woff2;base64,${perFont('Inter-Regular.woff2')}) format('woff2'); }
  @font-face { font-family: 'Inter'; font-weight: 500; font-style: normal;
    src: url(data:font/woff2;base64,${perFont('Inter-Medium.woff2')}) format('woff2'); }
  @font-face { font-family: 'Inter'; font-weight: 600; font-style: normal;
    src: url(data:font/woff2;base64,${perFont('Inter-SemiBold.woff2')}) format('woff2'); }
  @font-face { font-family: 'Inter'; font-weight: 700; font-style: normal;
    src: url(data:font/woff2;base64,${perFont('Inter-Bold.woff2')}) format('woff2'); }
`

// ── Il marchio ──────────────────────────────────────────────────────────────
// Gli anelli orbitali di src/assets/logo.svg, senza il riquadro arrotondato e
// senza il wordmark inciso nell'SVG: su un fondo nero il riquadro si vedrebbe
// come un bordo e il wordmark sarebbe una seconda scritta accanto al titolo.
// Geometria e colori sono quelli del file (ellissi rx210/ry110 ruotate 28° e
// -32°, nodi, nucleo, slash del segnale).
//
// Il viewBox è il riquadro ESATTO della geometria, calcolato con i tratti inclusi
// (x 314→720, y 290→620; il riquadro nero arrotondato del file parte da 0, quindi
// resta fuori), più 18 unità di margine per non toccare il bordo. Sbagliarlo non è
// innocuo: con un riquadro più stretto l'anello bianco e il nodo viola vengono
// tagliati ai lati, e il rapporto sbagliato stira il marchio.
const MARCHIO = `
<svg class="marchio" viewBox="296 272 442 366" fill="none" aria-hidden="true">
  <ellipse cx="512" cy="430" rx="210" ry="110" transform="rotate(28 512 430)" stroke="#F5F5F7" stroke-width="28" fill="none"/>
  <ellipse cx="512" cy="430" rx="210" ry="110" transform="rotate(-32 512 430)" stroke="#A855F7" stroke-width="24" fill="none" opacity="0.95"/>
  <circle cx="512" cy="430" r="78" stroke="#F5F5F7" stroke-width="24" fill="none"/>
  <circle cx="512" cy="430" r="22" fill="#F5F5F7"/>
  <circle cx="346" cy="314" r="24" fill="#F5F5F7"/>
  <circle cx="692" cy="466" r="28" fill="#A855F7"/>
  <circle cx="430" cy="600" r="20" fill="#F5F5F7"/>
  <path d="M420 455 C470 360, 560 325, 645 340 C570 355, 500 405, 452 490" stroke="#A855F7" stroke-width="20" stroke-linecap="round" fill="none"/>
</svg>`

// I tre punti. Non ripetono il sottotitolo: ognuno è una cosa che si può
// verificare da soli (la scheda Rete, il tipo di identità, il prezzo).
const PUNTI = ['Nessun account, nessun numero', 'Niente cookie né statistiche', 'Gratis, senza pubblicità']

const html = `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><style>
${fontCss}
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { width: 1200px; height: 630px; overflow: hidden;
    font-family: 'Inter', system-ui, sans-serif; -webkit-font-smoothing: antialiased; }

  /* Stesso gradiente dell'hero in tema scuro: src/index.css, .dark .hero-glow.
     Il viola in alto a destra è quello che nella pagina fa da alone. */
  .tela { position: relative; width: 1200px; height: 630px;
    background: radial-gradient(130% 130% at 78% -10%, #160c22 0%, #050505 60%); }

  /* Gli stessi anelli del marchio, in grande e spenti: è il motivo ricorrente
     della pagina, non una decorazione nuova. */
  .sfondo { position: absolute; right: -90px; top: -140px; width: 900px; height: 900px; opacity: 0.5; }

  .contenuto { position: relative; height: 100%; display: flex; flex-direction: column;
    justify-content: center; align-items: flex-start; padding: 0 0 0 84px; }

  .riga-marchio { display: flex; align-items: center; gap: 22px; margin-bottom: 18px; }
  .marchio { width: 138px; height: 114px; } /* 442:366 = 1,208, il rapporto vero, non stirato */
  .wordmark { font-weight: 700; font-size: 40px; letter-spacing: 0.06em; color: #F5F5F7; }

  h1 { font-weight: 700; font-size: 86px; line-height: 1.04; letter-spacing: -0.035em;
    color: #F5F5F7; }
  h1 .viola { color: #A855F7; }
  h1 .punto { color: #A855F7; }

  .sottotitolo { margin-top: 18px; font-weight: 400; font-size: 28px; line-height: 1.33;
    color: #C9C3D4; max-width: 24ch; }

  ul { list-style: none; margin-top: 28px; display: flex; flex-direction: column; gap: 14px; }
  li { display: flex; align-items: center; gap: 15px; font-weight: 500; font-size: 27px; color: #E7E3EF; }
  li svg { width: 36px; height: 36px; flex: none; }

  /* L'indirizzo in basso a destra: la cover deve dire dove si va. */
  .dominio { position: absolute; right: 84px; bottom: 64px; font-weight: 600;
    font-size: 28px; color: #A855F7; }

  .bordo-viola { position: absolute; inset: 0; border: 1px solid #2a1c3d; }
</style></head>
<body><div class="tela">
  <svg class="sfondo" viewBox="0 0 600 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <ellipse cx="440" cy="120" rx="230" ry="120" transform="rotate(28 440 120)" stroke="#A855F7" stroke-width="1" fill="none"/>
    <ellipse cx="440" cy="120" rx="230" ry="120" transform="rotate(-30 440 120)" stroke="#A855F7" stroke-width="1" fill="none" opacity="0.5"/>
    <circle cx="440" cy="120" r="3" fill="#A855F7"/>
    <circle cx="260" cy="60" r="2.5" fill="#A855F7" opacity="0.6"/>
    <circle cx="570" cy="180" r="2.5" fill="#A855F7"/>
  </svg>
  <div class="contenuto">
    <div class="riga-marchio">${MARCHIO}<span class="wordmark">FLECTOS</span></div>
    <h1>Parla libero.<br><span class="viola">Resta privato</span><span class="punto">.</span></h1>
    <p class="sottotitolo">Messaggistica privata cifrata: chat, file e chiamate.</p>
    <ul>
      ${PUNTI.map((t) => `<li>
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <ellipse cx="12" cy="12" rx="9" ry="4.5" transform="rotate(28 12 12)" stroke="#A855F7" stroke-width="1.6"/>
          <ellipse cx="12" cy="12" rx="9" ry="4.5" transform="rotate(-32 12 12)" stroke="#A855F7" stroke-width="1.6" opacity="0.6"/>
          <circle cx="12" cy="12" r="2" fill="#A855F7"/>
        </svg><span>${t}</span></li>`).join('')}
    </ul>
  </div>
  <div class="dominio">flectos.com</div>
  <div class="bordo-viola"></div>
</div></body></html>`

const browser = await chromium.launch()
const ctx = await browser.newContext({
  viewport: { width: 1200, height: 630 },
  deviceScaleFactor: 1, // l'og:image dichiara 1200×630: si esporta 1:1, senza ricampionare
  colorScheme: 'dark',
  locale: 'it-IT',
  reducedMotion: 'reduce', // nessuna animazione: la cover è un fotogramma fermo
})
const page = await ctx.newPage()
const errs = []
page.on('pageerror', (e) => errs.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)) })

// Misure sui PIXEL, non su getComputedStyle. Lo sfondo della cover è un
// gradiente: `background-color` è trasparente, quindi il metodo che
// verifica-sito.mjs usa sulla landing (e che l'audit segnala come falsato verso
// il basso) qui non è applicabile. Si legge il PNG appena scritto.
//
// La soglia fra inchiostro e fondo è quella di Otsu (massima varianza fra le due
// classi), non una percentuale fissa: con una percentuale fissa i pixel di
// antialias finiscono nell'inchiostro e il contrasto risulta inventato: misurato
// il 16/09/2026: soglia al 62° percentile → inchiostro #9a78bb, 5,48:1, mentre il
// colore scritto nel CSS è #F5F5F7. Con Otsu la misura riproduce il valore del
// CSS al centesimo (#e7e3ef su #050505 = 16,14:1), che è il comportamento atteso.
function analizza(pixels) {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
  const lum = ([r, g, b]) => 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  if (pixels.length < 32) return null

  const lums = pixels.map(lum)
  const ord = [...lums].sort((a, b) => a - b)
  // Otsu: soglia che massimizza la varianza fra le due classi.
  let somma = 0
  for (const v of ord) somma += v
  let best = -1, soglia = ord[0]
  let sommaBassa = 0
  for (let k = 1; k < ord.length; k++) {
    sommaBassa += ord[k - 1]
    const n1 = k, n2 = ord.length - k
    const m1 = sommaBassa / n1
    const m2 = (somma - sommaBassa) / n2
    const varianza = n1 * n2 * (m1 - m2) * (m1 - m2)
    if (varianza > best) { best = varianza; soglia = (ord[k - 1] + ord[k]) / 2 }
  }

  const inchiostro = pixels.filter((p) => lum(p) > soglia).sort((a, b) => lum(b) - lum(a))
  const fondo = pixels.filter((p) => lum(p) <= soglia).sort((a, b) => lum(a) - lum(b))
  if (!inchiostro.length || !fondo.length) return null

  // Il 5% più estremo di ciascuna classe: scarta l'antialias senza prendere un
  // singolo pixel come rappresentativo.
  const estremo = (arr) => arr.slice(0, Math.max(1, Math.round(arr.length * 0.05)))
  const media = (arr) => [0, 1, 2].map((k) => arr.reduce((s, p) => s + p[k], 0) / arr.length)
  const ink = media(estremo(inchiostro))
  const sfondo = media(estremo(fondo))
  const cr = (a, b) => { const x = lum(a), y = lum(b); const [hi, lo] = x > y ? [x, y] : [y, x]; return +((hi + 0.05) / (lo + 0.05)).toFixed(2) }
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')

  return {
    inchiostro: hex(ink),
    sfondo: hex(sfondo),
    contrasto: cr(ink, sfondo),
    pixelInchiostro: inchiostro.length,
  }
}

// Nel titolo convivono due colori (bianco e viola) e il secondo è il più debole
// della cover: una misura sola per tutta la fascia riporterà sempre il bianco,
// che è oltre il 60% dei pixel d'inchiostro. Il viola si separa per differenza
// fra canali (nel viola il blu sovrasta il verde di oltre 60), non per luminanza.
function analizzaViola(pixels) {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
  const lum = ([r, g, b]) => 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  const contrasto = (a, b) => { const x = lum(a), y = lum(b); const [hi, lo] = x > y ? [x, y] : [y, x]; return +((hi + 0.05) / (lo + 0.05)).toFixed(2) }
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
  const media = (arr) => [0, 1, 2].map((k) => arr.reduce((s, p) => s + p[k], 0) / arr.length)

  const viola = pixels.filter((p) => p[2] - p[1] > 60)
  if (viola.length < 32) return null
  // Il fondo sotto il titolo è nero: il 5% più scuro di tutta la fascia.
  const scuri = [...pixels].sort((a, b) => lum(a) - lum(b)).slice(0, Math.max(1, Math.round(pixels.length * 0.05)))
  const ink = media([...viola].sort((a, b) => lum(b) - lum(a)).slice(0, Math.max(1, Math.round(viola.length * 0.05))))
  const sfondo = media(scuri)
  return { inchiostro: hex(ink), sfondo: hex(sfondo), contrasto: contrasto(ink, sfondo), pixelInchiostro: viola.length }
}

await page.setContent(html, { waitUntil: 'load' })
await page.evaluate(() => document.fonts.ready)
fs.mkdirSync(path.dirname(dest), { recursive: true })
await page.screenshot({ path: dest })

// Il margine del contenuto si misura sul DOM, non sui pixel. Gli elementi
// decorativi (anelli di sfondo, bordo #2a1c3d a inset:0) escono dai bordi di
// proposito e con overflow:hidden vengono tagliati: un controllo sui pixel non
// li distinguerebbe dal testo, provato il 16/09/2026: il bordo decorativo
// dava "margine 3px" su un'immagine in cui il testo ne ha 84.
const misure = await page.evaluate(() => {
  const tela = document.querySelector('.tela')
  const b = tela.getBoundingClientRect()
  const fuori = []
  const margini = []
  let margineMinimo = Infinity
  for (const el of document.querySelectorAll('h1, .sottotitolo, li, .dominio, .riga-marchio')) {
    const a = el.getBoundingClientRect()
    const m = {
      nome: (el.className || el.tagName).toString().slice(0, 20),
      alto: Math.round(a.top - b.top), basso: Math.round(b.bottom - a.bottom),
      sinistra: Math.round(a.left - b.left), destra: Math.round(b.right - a.right),
    }
    if (Math.min(m.alto, m.basso, m.sinistra, m.destra) < 0) fuori.push(m.nome)
    margineMinimo = Math.min(margineMinimo, m.alto, m.basso, m.sinistra, m.destra)
    margini.push(m)
  }
  const rettangoli = {}
  for (const [nome, sel] of Object.entries({
    titolo: 'h1', sottotitolo: '.sottotitolo', bullet: 'ul', dominio: '.dominio', marchio: '.riga-marchio',
  })) {
    const r = document.querySelector(sel).getBoundingClientRect()
    rettangoli[nome] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
  }
  return {
    fontInterCaricato: document.fonts.check('700 92px Inter'),
    fuoriDaiBordi: fuori,
    margineMinimo,
    margini,
    rettangoli,
  }
})

// Lettura dei pixel dal PNG appena scritto, senza dipendenze in più: il PNG lo
// decodifica Chromium, lo stesso motore che l'ha disegnato.
const png = await page.evaluate(async (dataUrl) => {
  const img = new Image()
  img.src = dataUrl
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(img, 0, 0)
  return { width: c.width, height: c.height, data: [...g.getImageData(0, 0, c.width, c.height).data] }
}, 'data:image/png;base64,' + fs.readFileSync(dest).toString('base64'))
await browser.close()
const leggi = (r) => {
  const px = []
  for (let y = Math.max(0, r.y); y < Math.min(png.height, r.y + r.h); y++) {
    for (let x = Math.max(0, r.x); x < Math.min(png.width, r.x + r.w); x++) {
      const i = (png.width * y + x) << 2
      px.push([png.data[i], png.data[i + 1], png.data[i + 2]])
    }
  }
  return px
}
// La soglia è in proporzione al lato corto, non in pixel assoluti: un margine di
// 40px su un formato è stretto e su un altro è larghissimo. Il 4% del lato corto è
// il minimo oltre il quale un'anteprima non sembra soffocata.
const MARGINE_MINIMO = Math.round(0.04 * Math.min(png.width, png.height))
const margineStretto = misure.margineMinimo < MARGINE_MINIMO

const contrasti = {}
for (const [nome, r] of Object.entries(misure.rettangoli)) contrasti[nome] = analizza(leggi(r))
// Il secondo colore del titolo, quello debole: senza questa riga il caso peggiore
// della cover non sarebbe coperto da nessuna misura automatica.
contrasti['titolo viola'] = analizzaViola(leggi(misure.rettangoli.titolo))

// L'og:image dichiara 1200×630 in index.html: se il PNG non è quello, le
// anteprime lo ridimensionano o lo tagliano.
const { size } = fs.statSync(dest)
const rel = path.relative(repo, dest)
console.log(`scritta ${rel}: ${png.width}×${png.height}, ${size} byte (${(size / 1024).toFixed(1)} KiB)`)
console.log(`  Inter caricato: ${misure.fontInterCaricato ? 'sì' : 'NO'}`)
console.log(`  elementi di testo fuori dai bordi: ${misure.fuoriDaiBordi.length ? misure.fuoriDaiBordi.join(', ') : 'nessuno'}`)
console.log('  margini del contenuto dal bordo (alto/basso/sinistra/destra):')
for (const m of misure.margini) {
  console.log(`    ${m.nome.padEnd(20)} ${String(m.alto).padStart(4)} /${String(m.basso).padStart(4)} /${String(m.sinistra).padStart(4)} /${String(m.destra).padStart(4)}`)
}
console.log(`  margine minimo: ${misure.margineMinimo}px su ${png.height} (${((misure.margineMinimo / png.height) * 100).toFixed(1)}%), minimo ${MARGINE_MINIMO}px → ${margineStretto ? 'TROPPO STRETTO' : 'ok'}`)
console.log(`  dimensioni dichiarate in index.html: 1200×630 → ${png.width === 1200 && png.height === 630 ? 'combaciano' : 'NON COMBACIANO'}`)
console.log('  contrasti sui pixel (soglia AA 4,5:1 per il testo normale):')
for (const [nome, c] of Object.entries(contrasti)) {
  if (!c) { console.log(`    ${nome.padEnd(12)} n/d (nessun pixel di testo nel ritaglio)`); continue }
  const ok = c.contrasto >= 4.5 ? 'ok' : 'SOTTO'
  console.log(`    ${nome.padEnd(12)} ${String(c.contrasto).padStart(5)}:1  ${ok}   (${c.inchiostro} su ${c.sfondo})`)
}
if (errs.length) console.log('  ERRORI di pagina:', errs.join(' | '))

