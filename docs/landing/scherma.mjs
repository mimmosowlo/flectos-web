import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// percorsi relativi allo script: funziona da qualunque cartella si lanci
const dir = path.dirname(fileURLToPath(import.meta.url))
const out = `${dir}/schermate`
fs.mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const variants = ['oggi', 'a', 'b', 'c', 'd', 'e']

for (const v of variants) {
  const url = `file://${dir}/variante-${v}.html`
  for (const [tag, viewport] of [['desktop', { width: 1440, height: 980 }], ['mobile', { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 })
    const page = await ctx.newPage()
    const errs = []
    page.on('pageerror', e => errs.push(e.message))
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    // scorre tutta la pagina: serve a far scattare gli ingressi della variante D
    const h = await page.evaluate(() => document.body.scrollHeight)
    for (let y = 0; y < h; y += 500) { await page.evaluate(v => window.scrollTo(0, v), y); await page.waitForTimeout(120) }
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${out}/variante-${v}-${tag}.png` })
    await page.screenshot({ path: `${out}/variante-${v}-${tag}-piena.png`, fullPage: true })
    const revealed = await page.evaluate(() => {
      const all = document.querySelectorAll('.reveal')
      return `${document.querySelectorAll('.reveal.in').length}/${all.length}`
    })
    if (errs.length) console.log('ERRORI', v, tag, errs)
    if (v === 'd') console.log('ingressi attivati', tag, revealed)
    await ctx.close()
  }
}

// confronto: una immagine per variante, desktop + telefono affiancati
{
  const ctx = await browser.newContext({ viewport: { width: 1420, height: 1000 }, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  await page.goto(`file://${dir}/confronto.html`, { waitUntil: 'load' })
  await page.waitForTimeout(2000)
  for (const f of page.frames()) { try { await f.waitForLoadState('networkidle') } catch {} }
  const rows = page.locator('.cmp-row')
  const count = await rows.count()
  for (let i = 0; i < count; i++) {
    await rows.nth(i).scrollIntoViewIfNeeded()
    await page.waitForTimeout(1300)
    await rows.nth(i).screenshot({ path: `${out}/confronto-${variants[i]}.png` })
  }
  console.log('righe di confronto:', count)
  await ctx.close()
}

await browser.close()
console.log('schermate pronte')
