// Verifica del COMPOSER su browser reale: bozze separate per gruppo e
// registrazione vocale che non lascia il microfono acceso.
//
// Nasce dall'audit del 2026-12-05:
// - W-UX-3: il testo scritto in un gruppo restava nel composer passando a un
//   altro gruppo (rischio concreto di mandarlo nel gruppo sbagliato);
// - W-UX-2: ogni apertura dell'app firmava una richiesta per le credenziali TURN;
// - W-UX-9: cambiando chat durante una registrazione il microfono restava
//   acceso, e non c'era modo di annullare.
//
// Uso: node e2e/composer.mjs           (BASE=http://localhost:5173 per il dev server)

import { newIdentity, openSession, launch, ok, info, summary } from './harness.mjs'
import * as UI from './azioni.mjs'

const tag = () => Date.now().toString().slice(-6)

/** Tiene traccia di ogni flusso del microfono aperto dalla pagina. */
async function strumentaMicrofono(ctx) {
  await ctx.addInitScript(() => {
    window.__streams = []
    const md = navigator.mediaDevices
    if (!md?.getUserMedia) return
    const originale = md.getUserMedia.bind(md)
    md.getUserMedia = async (c) => {
      const s = await originale(c)
      window.__streams.push(s)
      return s
    }
  })
}

const tracceVive = (page) =>
  page.evaluate(() => window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length)
const flussiAperti = (page) => page.evaluate(() => window.__streams.length)
const testoComposer = (page) => page.locator(UI.MSG_INPUT).inputValue()
const audioNellaChat = (page) => page.locator('audio').count()

async function main() {
  const browser = await launch({ media: true })
  const A = newIdentity('A'), B = newIdentity('B')
  // W-UX-2: aprire l'app non deve chiedere le credenziali TURN (richiesta firmata
  // NIP-98, cioè una firma inattesa con estensione o bunker). Si conta dal primo
  // caricamento: è al login che partiva.
  const turn = []
  const s = await openSession(browser, A, {
    media: true,
    locale: 'it',
    onContext: async (ctx) => {
      await strumentaMicrofono(ctx)
      ctx.on('request', (r) => { if (r.url().includes('/api/turn/credentials')) turn.push(r.url()) })
    },
  })
  const { page } = s

  console.log('\n\x1b[1mAPERTURA\x1b[0m')
  ok('aprire l’app non chiede le credenziali TURN', turn.length === 0, `${turn.length} richieste`)

  const g1 = `Uno${tag()}`
  const err1 = await UI.createGroup(page, { name: g1, members: [B.npub] })
  const g2 = `Due${tag()}`
  const err2 = await UI.createGroup(page, { name: g2, members: [B.npub] })
  if (!ok('due gruppi creati', err1 === null && err2 === null, `${err1 ?? ''} ${err2 ?? ''}`)) {
    await browser.close(); return summary()
  }

  console.log('\n\x1b[1mBOZZE PER GRUPPO\x1b[0m')
  await UI.apri(page, g1)
  await page.locator(UI.MSG_INPUT).fill('bozza-del-primo')
  await UI.apri(page, g2)
  ok('il secondo gruppo parte col composer vuoto', (await testoComposer(page)) === '', `trovato «${await testoComposer(page)}»`)
  await page.locator(UI.MSG_INPUT).fill('bozza-del-secondo')
  await UI.apri(page, g1)
  ok('tornando al primo, ritrova la sua bozza', (await testoComposer(page)) === 'bozza-del-primo', `trovato «${await testoComposer(page)}»`)
  await UI.apri(page, g2)
  ok('e il secondo la sua', (await testoComposer(page)) === 'bozza-del-secondo', `trovato «${await testoComposer(page)}»`)
  await page.locator(UI.MSG_INPUT).fill('')
  await UI.apri(page, g1)
  await page.locator(UI.MSG_INPUT).fill('')

  console.log('\n\x1b[1mVOCALE: ANNULLA\x1b[0m')
  const audioPrima = await audioNellaChat(page)
  await page.getByRole('button', { name: 'Tocca per registrare' }).click()
  await page.waitForTimeout(2200)
  ok('il microfono si accende', (await tracceVive(page)) > 0)
  ok('durante la registrazione si vede il cronometro', await page.getByRole('timer').isVisible().catch(() => false))
  await page.getByRole('button', { name: 'Annulla registrazione' }).click()
  await page.waitForTimeout(1500)
  ok('Annulla spegne il microfono', (await tracceVive(page)) === 0, `${await tracceVive(page)} tracce vive`)
  ok('Annulla non manda niente', (await audioNellaChat(page)) === audioPrima)

  console.log('\n\x1b[1mVOCALE: ANNULLA E SUBITO UNA NUOVA REGISTRAZIONE\x1b[0m')
  // Con flag condivisi la fermata della registrazione annullata leggeva quello
  // della nuova: partiva l'audio annullato e si spegneva il microfono nuovo.
  await page.getByRole('button', { name: 'Tocca per registrare' }).click()
  await page.waitForTimeout(1500)
  // I due tocchi nello STESSO task, come un dito veloce: con due clic di
  // Playwright la fermata della prima arriva prima del secondo clic e la
  // corsa non si vede.
  // Una microtask in mezzo: React ridisegna lì, e senza il pulsante
  // "registra" non c'è ancora. La fermata della prima è un task, arriva dopo.
  const ripartita = await page.evaluate(async () => {
    const per = (n) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === n || b.title === n)
    per('Annulla registrazione')?.click()
    await new Promise((r) => queueMicrotask(r))
    const registra = per('Tocca per registrare')
    registra?.click()
    return !!registra
  })
  ok('il secondo tocco arriva prima che la prima registrazione si fermi', ripartita)
  await page.waitForTimeout(2500)
  ok('la registrazione annullata non parte', (await audioNellaChat(page)) === audioPrima, `${await audioNellaChat(page)} audio, prima ${audioPrima}`)
  ok('e la nuova ha ancora il microfono acceso', (await tracceVive(page)) > 0, `${await tracceVive(page)} tracce vive`)
  await page.getByRole('button', { name: 'Annulla registrazione' }).click().catch(() => {})
  await page.waitForTimeout(1500)

  console.log('\n\x1b[1mVOCALE: CAMBIO CHAT DURANTE LA REGISTRAZIONE\x1b[0m')
  const flussi = await flussiAperti(page)
  await page.getByRole('button', { name: 'Tocca per registrare' }).click()
  await page.waitForTimeout(2200)
  ok('il microfono si riaccende', (await flussiAperti(page)) > flussi && (await tracceVive(page)) > 0)
  await UI.apri(page, g2)
  await page.waitForTimeout(1500)
  ok('cambiando chat il microfono si spegne', (await tracceVive(page)) === 0, `${await tracceVive(page)} tracce vive`)
  await UI.apri(page, g1)
  await page.waitForTimeout(3000)
  ok('e la registrazione interrotta non viene inviata', (await audioNellaChat(page)) === audioPrima)

  const gravi = s.errors.filter((e) => !/relay|websocket|wss:|Failed to load resource/i.test(e))
  if (gravi.length) info(`errori in console: ${gravi.slice(0, 3).join(' | ')}`)
  await browser.close()
  return summary()
}

main().then((tuttoOk) => process.exit(tuttoOk ? 0 : 1)).catch((e) => { console.error(e); process.exit(1) })
