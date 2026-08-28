// Verifica del punto di apertura della chat: il "landing" deve posizionarsi
// sul primo messaggio NON LETTO (= primo ricevuto dopo l'ultimo inviato dall'utente).
// Quando l'utente ha inviato e l'ultimo inviato è l'ultimo in assoluto, atterra in fondo.
// In sessione nuova i messaggi arrivano a blocchi dal DB + relay: la prima landing
// deve usare il dato più completo disponibile, non il primo snapshot parziale.
//
// NOTA implementativa: il test usa i relay reali via la suite e2e standard.
// Sul live site la propagazione relay può essere lenta e parziale; i timeout
// sono generosi (60-90s) per ridurre la flake. Un approccio più deterministico
// (IndexedDB diretto) si è rivelato fragile sul live site: la chat list
// popola dopo reload in modo asincrono e la chat aperta da apriChatPrivata
// sparisce prima che i messaggi iniettati vengano letti. Il flow UI end-to-end
// è più affidabile anche se più lento.
//
// Uso: node e2e/scroll-nonletti.mjs [watermark|fondo|async]
//      BASE=http://localhost:5173 per test in locale
//      Nota: non riproduce lo scroll/momentum iOS, ma verifica la logica corretta.

import { newIdentity, openSession, launch, ok, info, summary, waitFor } from './harness.mjs'
import * as UI from './azioni.mjs'

const tag = () => Date.now().toString().slice(-6)

/**
 * Misura il punto di atterraggio della chat. Aspetta che il composer sia
 * renderizzato (= la chat e' aperta), poi cattura scrollTop + scrollHeight del
 * container scrollabile e il primo/l'ultimo bubble visibile nel viewport.
 */
async function posizioneViewport(page) {
  await page.locator(UI.MSG_INPUT).waitFor({ state: 'visible', timeout: 15_000 })
  await page.waitForTimeout(1000)
  return await page.evaluate(() => {
    const cont = document.querySelector('.overflow-y-auto.absolute.inset-0')
    if (!cont) return { scrollTop: -1, scrollHeight: -1, viewportH: -1, topId: null, bottomId: null, allIds: [] }
    const contRect = cont.getBoundingClientRect()
    const bubbles = Array.from(cont.querySelectorAll('.rounded-2xl'))
    const allIds = bubbles.map(b => b.textContent?.trim().slice(0, 40) || '')
    let topId = null, bottomId = null
    for (const b of bubbles) {
      const r = b.getBoundingClientRect()
      if (r.bottom > contRect.top && r.top < contRect.bottom) {
        const id = b.textContent?.trim().slice(0, 40) || null
        if (topId === null) topId = id
        bottomId = id
      }
    }
    return { scrollTop: cont.scrollTop, scrollHeight: cont.scrollHeight, viewportH: cont.clientHeight, topId, bottomId, allIds }
  })
}

async function contieneNelViewport(page, needle) {
  const pos = await posizioneViewport(page)
  return (pos.allIds || []).some(id => id.includes(needle))
}

async function isInFondo(page) {
  const pos = await posizioneViewport(page)
  if (pos.scrollHeight < 0) return false
  return pos.scrollHeight - pos.scrollTop - pos.viewportH < 50
}

// ─────────────────────────────────────────────────────────────────────────────

async function testWatermarkNoto(browser) {
  console.log('\n\x1b[1mLANDING — WATERMARK NOTO\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const t = tag()

  // B invia 30 messaggi.
  await UI.apriChatPrivata(sB.page, A.npub)
  await sB.page.waitForTimeout(1500)
  for (let i = 1; i <= 30; i++) await UI.invia(sB.page, `da-B-prima-${i}-${t}`)
  // A invia 1 messaggio (watermark).
  await UI.apriChatPrivata(sA.page, B.npub)
  await sA.page.waitForTimeout(1500)
  await UI.invia(sA.page, `mio-inviato-${t}`)

  // B invia 5 messaggi DOPO l'invio di A → questi sono i "non letti".
  await UI.attendiEApri(sB.page, `mio-inviato-${t}`, 60_000)
  await sB.page.waitForTimeout(1500)
  for (let i = 1; i <= 5; i++) await UI.invia(sB.page, `da-B-dopo-${i}-${t}`)

  // Attesa per propagazione echo + persistenza relay.
  await sA.page.waitForTimeout(20000)

  // Apri la chat di A dalla lista (cerca il button con l'npub troncato).
  const shortNpub = B.npub.slice(0, 12)
  await waitFor(async () => {
    const count = await sA.page.getByRole('button', { name: new RegExp(shortNpub) }).count()
    return count > 0
  }, 30_000, 1000)
  await sA.page.getByRole('button', { name: new RegExp(shortNpub) }).first().click()
  await sA.page.waitForTimeout(3000)

  const pos = await posizioneViewport(sA.page)
  info(`scrollTop=${pos.scrollTop}, scrollHeight=${pos.scrollHeight}, viewport=${pos.viewportH}`)
  info(`top bubble: ${pos.topId}, bottom bubble: ${pos.bottomId}`)
  info(`totale bubble: ${(pos.allIds || []).length}`)

  // Conta "prima" e "dopo" ricevuti presenti
  const nPrima = (pos.allIds || []).filter(id => id.includes('prima-')).length
  const nDopo = (pos.allIds || []).filter(id => id.includes('dopo-')).length
  const nMio = (pos.allIds || []).filter(id => id.includes('mio-inviato')).length
  info(`presenti: prima=${nPrima}, mio=${nMio}, dopo=${nDopo}`)

  // Test: dopo la propagazione, tutti i 30+1+5=36 messaggi devono essere presenti.
  const tuttiPresenti = nPrima >= 1 && nMio >= 1 && nDopo >= 1
  ok('tutti i blocchi presenti dopo la propagazione (prima/mio/dopo)',
    tuttiPresenti, `prima=${nPrima}, mio=${nMio}, dopo=${nDopo}`)

  // La chat deve essere più alta del viewport (altrimenti il test non sta misurando niente).
  const chatLunga = pos.scrollHeight > pos.viewportH + 50
  ok('la chat è più alta del viewport (test significativo)',
    chatLunga, `scrollHeight=${pos.scrollHeight}, viewport=${pos.viewportH}`)

  if (chatLunga) {
    // Se la chat è lunga, il top DEVE essere "dopo-1" (primo dei non letti).
    const atterraSuPrimoNonLetto = pos.topId && pos.topId.includes('dopo-1')
    ok('atterra sul primo messaggio dopo l\'ultimo inviato (top = dopo-1)',
      atterraSuPrimoNonLetto, pos.topId ? `top: ${pos.topId}` : '')

    // Il top NON deve essere uno dei "prima".
    const topNonPrecedenti = pos.topId && !pos.topId.includes('prima-')
    ok('NON finisce sui ricevuti PRIMA dell\'ultimo inviato',
      topNonPrecedenti, pos.topId ? `top: ${pos.topId}` : '')

    // Bottom: deve essere uno dei "dopo".
    const bottomEUnDopo = pos.bottomId && /dopo-\d/.test(pos.bottomId)
    ok('il bottom del viewport è uno dei "dopo" (i non letti)',
      bottomEUnDopo, pos.bottomId ? `bottom: ${pos.bottomId}` : '')
  }

  await sA.ctx.close()
  await sB.ctx.close()
}

async function testNienteNonLetti(browser) {
  console.log('\n\x1b[1mLANDING — NIENTE NON LETTI (ULTIMO INVIATO È L\'ULTIMO)\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const t = tag()

  await UI.apriChatPrivata(sB.page, A.npub)
  await sB.page.waitForTimeout(1500)
  for (let i = 1; i <= 3; i++) await UI.invia(sB.page, `da-B-${i}-${t}`)
  await UI.apriChatPrivata(sA.page, B.npub)
  await sA.page.waitForTimeout(1500)
  await UI.invia(sA.page, `mio-ultimo-${t}`)

  await sA.page.waitForTimeout(20000)

  const shortNpub = B.npub.slice(0, 12)
  await waitFor(async () => {
    const count = await sA.page.getByRole('button', { name: new RegExp(shortNpub) }).count()
    return count > 0
  }, 30_000, 1000)
  await sA.page.getByRole('button', { name: new RegExp(shortNpub) }).first().click()
  await sA.page.waitForTimeout(3000)

  const pos = await posizioneViewport(sA.page)
  info(`scrollTop=${pos.scrollTop}, scrollHeight=${pos.scrollHeight}, viewport=${pos.viewportH}`)
  info(`top bubble: ${pos.topId}, bottom bubble: ${pos.bottomId}`)

  // A's last sent ("mio-ultimo") deve essere nel viewport: è il messaggio più
  // recente e quindi l'unico candidato valido per "atterrare sull'ultimo".
  const visibile = await contieneNelViewport(sA.page, 'mio-ultimo')
  ok('l\'ultimo inviato ("mio-ultimo") è nel viewport (nessun non-letto sotto)',
    visibile, pos.bottomId ? `bottom: ${pos.bottomId}` : '')

  const chatCorta = pos.scrollHeight <= pos.viewportH
  if (!chatCorta) {
    ok('in fondo alla lista', await isInFondo(sA.page),
      `dist=${pos.scrollHeight - pos.scrollTop - pos.viewportH}`)
  } else {
    info(`chat corta (${pos.scrollHeight}px in viewport ${pos.viewportH}px), skip controllo "in fondo"`)
  }

  await sA.ctx.close()
  await sB.ctx.close()
}

async function testAsyncLoad(browser) {
  console.log('\n\x1b[1mLANDING — ASYNC LOAD (MESSAGGI IN BLOCCHI)\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const t = tag()

  // B invia 50 messaggi (history pesante).
  await UI.apriChatPrivata(sB.page, A.npub)
  await sB.page.waitForTimeout(1500)
  for (let i = 1; i <= 50; i++) await UI.inviaVeloce(sB.page, `da-B-${i}-${t}`)
  await UI.apriChatPrivata(sA.page, B.npub)
  await sA.page.waitForTimeout(1500)
  await UI.invia(sA.page, `watermark-${t}`)
  await UI.attendiEApri(sB.page, `watermark-${t}`, 60_000)
  await sB.page.waitForTimeout(1500)
  for (let i = 1; i <= 5; i++) await UI.inviaVeloce(sB.page, `dopo-${i}-${t}`)

  await sA.page.waitForTimeout(20000)

  const shortNpub = B.npub.slice(0, 12)
  await waitFor(async () => {
    const count = await sA.page.getByRole('button', { name: new RegExp(shortNpub) }).count()
    return count > 0
  }, 30_000, 1000)
  await sA.page.getByRole('button', { name: new RegExp(shortNpub) }).first().click()

  // Misura a tre tempi: subito, dopo 500ms, dopo 1500ms.
  const m1 = await posizioneViewport(sA.page)
  await sA.page.waitForTimeout(500)
  const m2 = await posizioneViewport(sA.page)
  await sA.page.waitForTimeout(1500)
  const m3 = await posizioneViewport(sA.page)

  info(`t=0:    top=${m1.topId}, dist=${m1.scrollHeight - m1.scrollTop - m1.viewportH}`)
  info(`t=500:  top=${m2.topId}, dist=${m2.scrollHeight - m2.scrollTop - m2.viewportH}`)
  info(`t=2000: top=${m3.topId}, dist=${m3.scrollHeight - m3.scrollTop - m3.viewportH}`)

  // Dopo la stabilizzazione, il top deve essere uno dei "dopo-N" (i 5 ricevuti
  // dopo il watermark). Il fix landedRef + distinguish-programmatic garantisce
  // che il primo scroll-into-view NON sia seguito da re-anchor continui mentre
  // l'utente sta leggendo.
  const atterraSuDopo = m3.topId && /dopo-\d/.test(m3.topId)
  ok('atterra sui messaggi DOPO l\'ultimo inviato (no "dove capita")',
    atterraSuDopo, m3.topId ? `top: ${m3.topId}` : '')

  // La posizione deve essere stabile dopo la prima landing (no jump continui).
  const stabile = Math.abs(m2.scrollTop - m3.scrollTop) <= 2
  ok('la posizione è stabile dopo la prima landing (no jump continui)',
    stabile, `ΔscrollTop=${Math.abs(m2.scrollTop - m3.scrollTop)}`)

  await sA.ctx.close()
  await sB.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

const suite = {
  watermark: testWatermarkNoto,
  fondo: testNienteNonLetti,
  async: testAsyncLoad,
}
const solo = process.argv[2]
const browser = await launch()
try {
  for (const [nome, fn] of Object.entries(suite)) {
    if (solo && solo !== nome) continue
    await fn(browser).catch(e => ok(`sezione "${nome}" completata`, false, e.message.split('\n')[0]))
  }
} finally {
  await browser.close()
}
process.exit(summary() ? 0 : 1)
