// Verifica della landing pubblica sul sito vero (non sui mockup).
//
// Rilancia le misure dell'audit dopo ogni modifica: overflow orizzontale, dove
// cade la CTA, tap target sotto i 44px, contrasti calcolati, errori di console e
// richieste fallite. È il modo per non far tornare di soppiatto i difetti che
// l'audit aveva trovato (bordi a 1,24:1, header in collisione a 320px, link
// morti).
//
// Uso:
//   cd <repo>
//   npx vite --port 5177 &
//   node docs/landing/verifica-sito.mjs [url]
//
// Gli screenshot finiscono in docs/landing/schermate/sito-*.png (cartella non
// versionata). I contrasti su sfondi a gradiente risultano falsati verso il
// basso: il rilevatore legge `background-color`, non `background-image`. Le
// pillole viola sono verificate a mano e documentate nel componente.

import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const URL_ = process.argv[2] || 'http://127.0.0.1:5177/'
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schermate')
fs.mkdirSync(OUT, { recursive: true })

const SOGLIE = { target: 44, testo: 4.5 }

const browser = await chromium.launch()
const report = {}

async function shot(name, colorScheme, viewport) {
  const ctx = await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 2, locale: 'it-IT' })
  const page = await ctx.newPage()
  const errs = []
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)) })
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 200)))
  const failed = []
  page.on('response', (r) => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()) })

  await page.goto(URL_, { waitUntil: 'networkidle' })
  await page.waitForTimeout(900)
  // Scorre la pagina per far scattare gli ingressi delle sezioni.
  const h = await page.evaluate(() => document.querySelector('div.overflow-y-auto')?.scrollHeight || 0)
  for (let y = 0; y < h; y += 500) {
    await page.evaluate((v) => { const el = document.querySelector('div.overflow-y-auto'); if (el) el.scrollTop = v }, y)
    await page.waitForTimeout(90)
  }
  await page.evaluate(() => { const el = document.querySelector('div.overflow-y-auto'); if (el) el.scrollTop = 0 })
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${OUT}/sito-${name}.png` })

  const data = await page.evaluate((soglie) => {
    const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    const parse = (s) => { const m = String(s).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 } }
    const contrast = (f, b) => { const a = lum(f), c = lum(b); const [x, y] = a > c ? [a, c] : [c, a]; return +((x + 0.05) / (y + 0.05)).toFixed(2) }
    const effBg = (el) => { let n = el; while (n && n !== document.documentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.85) return c.rgb; n = n.parentElement } return [255, 255, 255] }

    const testi = []
    document.querySelectorAll('h1,h2,h3,p,a,span,li,button,summary,code,dt,dd').forEach((el) => {
      const t = (el.textContent || '').trim()
      if (!t || t.length > 120) return
      if (el.children.length > 0 && !['A', 'BUTTON', 'SUMMARY', 'SPAN', 'CODE'].includes(el.tagName)) return
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) < 0.2) return
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) return
      const fg = parse(cs.color)
      if (!fg) return
      testi.push({ tag: el.tagName, testo: t.slice(0, 45), size: cs.fontSize, contrasto: contrast(fg.rgb, effBg(el)) })
    })

    const target = [...document.querySelectorAll('a,button,summary')]
      // `sr-only` è la skip-link: 1x1 finché non riceve il focus, per definizione.
      .filter((e) => getComputedStyle(e).display !== 'none' && !e.className.includes('sr-only'))
      .map((e) => {
        const r = e.getBoundingClientRect()
        return { label: (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28), w: Math.round(r.width), h: Math.round(r.height) }
      })

    const hero = document.querySelector('main section')
    const cta = [...(hero ? hero.querySelectorAll('a') : [])].find((a) => a.textContent.trim() === 'Inizia gratis')
    const scroller = document.querySelector('div.overflow-y-auto')

    return {
      vw: innerWidth,
      vh: innerHeight,
      altezza: scroller ? scroller.scrollHeight : 0,
      overflow: document.documentElement.scrollWidth > innerWidth || (scroller ? scroller.scrollWidth > scroller.clientWidth : false),
      ctaTop: cta ? Math.round(cta.getBoundingClientRect().top) : null,
      font: [...document.fonts].filter((f) => f.status === 'loaded').length,
      titoli: [...document.querySelectorAll('h1,h2')].map((h) => h.tagName + ': ' + h.textContent.trim().slice(0, 36)),
      targetPiccoli: target.filter((t) => t.h < soglie.target),
      contrastiBassi: testi.filter((t) => t.contrasto < soglie.testo),
    }
  }, SOGLIE)

  report[name] = { ...data, errs, failed: failed.slice(0, 5) }
  await ctx.close()
}

await shot('desktop-chiaro', 'light', { width: 1440, height: 900 })
await shot('desktop-scuro', 'dark', { width: 1440, height: 900 })
await shot('telefono-chiaro', 'light', { width: 390, height: 844 })
await shot('telefono-piccolo', 'light', { width: 320, height: 568 })
await shot('telefono-scuro', 'dark', { width: 390, height: 844 })

await browser.close()

let problemi = 0
for (const [k, v] of Object.entries(report)) {
  const hard = v.overflow || v.errs.length || v.failed.length || v.targetPiccoli.length
  if (hard) problemi++
  console.log(`\n== ${k} | vw ${v.vw} | altezza ${v.altezza}px | font ${v.font}`)
  console.log(`   overflow: ${v.overflow} | CTA in hero a y=${v.ctaTop}/${v.vh}`)
  console.log(`   titoli: ${v.titoli.join(' · ')}`)
  console.log(`   tap target < ${SOGLIE.target}px: ${v.targetPiccoli.length ? v.targetPiccoli.map((t) => `${t.label}(${t.w}x${t.h})`).join(' ') : 'nessuno'}`)
  console.log(`   contrasti < ${SOGLIE.testo}:1: ${v.contrastiBassi.length ? v.contrastiBassi.map((t) => `${t.contrasto} ${t.tag} ${t.size} "${t.testo}"`).join(' | ') : 'nessuno'}`)
  console.log(`   errori console: ${v.errs.length ? v.errs.join(' | ') : 'nessuno'} | richieste fallite: ${v.failed.length ? v.failed.join(' | ') : 'nessuna'}`)
}
console.log(`\nEsito: ${problemi === 0 ? 'nessun problema bloccante' : problemi + ' viste con problemi bloccanti'}`)
