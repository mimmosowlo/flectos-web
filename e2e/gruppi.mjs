// Verifica sui GRUPPI contro il sito live, su browser reale.
//
// Copre le due domande su cui due verifiche esterne si erano contraddette:
//  - un gruppo "Grande" si crea e raggiunge i membri?
//  - inviare un'immagine in un gruppo produce UN messaggio o due?
//
// Uso: node e2e/gruppi.mjs        (HEADED=1 per vedere il browser)

import { newIdentity, openSession, launch, ok, info, summary, waitFor } from './harness.mjs'

/** Crea un gruppo dalla UI. Ritorna il testo d'errore mostrato, o null. */
async function createGroup(page, { name, members, type }) {
  await page.getByRole('button', { name: 'Nuova chat' }).click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Gruppo', exact: true }).click()
  await page.waitForTimeout(800)
  await page.locator('input[placeholder="Nome del gruppo"]').fill(name)
  await page.getByRole('button', { name: type }).click()
  for (const npub of members) {
    await page.locator('input[placeholder*="npub1"]').fill(npub)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(700)
  }
  await page.getByRole('button', { name: 'Crea', exact: true }).click()
  await page.waitForTimeout(6000)
  // Se la modale è ancora aperta, la creazione è fallita: leggi il messaggio.
  const stillOpen = await page.getByRole('button', { name: 'Crea', exact: true }).isVisible().catch(() => false)
  if (!stillOpen) return null
  const err = await page.locator('body').innerText()
  const line = err.split('\n').find(l => /fallit|errore|non riuscit/i.test(l))
  return line || 'modale ancora aperta, nessun messaggio leggibile'
}

/** Quante conversazioni con questo nome vede la sessione. */
async function seesGroup(page, name) {
  return (await page.getByText(name, { exact: false }).count()) > 0
}

async function testGruppoGrande(browser) {
  console.log('\n\x1b[1mTEST — creazione di un gruppo Grande\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B'), C = newIdentity('C')
  info(`A ${A.npub.slice(0, 20)}…  B ${B.npub.slice(0, 20)}…  C ${C.npub.slice(0, 20)}…`)

  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const sC = await openSession(browser, C)

  const nome = `Grande-${Date.now().toString().slice(-6)}`
  const err = await createGroup(sA.page, { name: nome, members: [B.npub, C.npub], type: 'Grande (>10)' })

  ok('la creazione non riporta errori', err === null, err || '')
  ok('il gruppo si apre su A (non solo in sidebar)', await seesGroup(sA.page, nome))

  const arrivatoB = await waitFor(() => seesGroup(sB.page, nome), 60000)
  const arrivatoC = await waitFor(() => seesGroup(sC.page, nome), 60000)
  ok('B riceve il gruppo entro 60s', arrivatoB)
  ok('C riceve il gruppo entro 60s', arrivatoC)

  if (err) info(`errore mostrato: ${err}`)
  const relErr = sA.errors.filter(e => /relay|publish|websocket/i.test(e)).slice(0, 3)
  if (relErr.length) info(`console A: ${relErr.join(' | ').slice(0, 300)}`)

  await sA.ctx.close(); await sB.ctx.close(); await sC.ctx.close()
}

async function testImmagineDuplicata(browser) {
  console.log('\n\x1b[1mTEST — immagine in un gruppo: uno o due messaggi?\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)

  const nome = `Piccolo-${Date.now().toString().slice(-6)}`
  const err = await createGroup(sA.page, { name: nome, members: [B.npub], type: 'Piccolo (≤10)' })
  if (!ok('gruppo piccolo creato', err === null, err || '')) {
    await sA.ctx.close(); await sB.ctx.close(); return
  }

  await sA.page.getByText(nome, { exact: false }).first().click()
  await sA.page.waitForTimeout(2500)

  // PNG 1x1 valido, come allegato reale.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
  // L'input file e' nel DOM anche se nascosto: setInputFiles non apre il dialogo
  // di sistema, quindi niente filechooser da attendere.
  const fileInputs = sA.page.locator('input[type=file]')
  const n = await fileInputs.count()
  info(`input[type=file] presenti nella schermata: ${n}`)
  await fileInputs.last().setInputFiles({
    name: 'test.png', mimeType: 'image/png', buffer: png,
  })

  // L'upload cifra e carica su Blossom: serve tempo.
  await sA.page.waitForTimeout(20000)

  const bolleA = await sA.page.locator('img[src^="blob:"], button:has-text("Carica immagine")').count()
  ok('su A compare UNA sola immagine', bolleA === 1, `contate ${bolleA}`)

  // B deve APRIRE il gruppo: la bolla esiste solo dentro la chat, non in lista.
  const inListaB = await waitFor(() => seesGroup(sB.page, nome), 60000)
  ok('B vede il gruppo in lista', inListaB)
  if (inListaB) {
    await sB.page.getByText(nome, { exact: false }).first().click()
    await sB.page.waitForTimeout(3000)
  }
  const arrivata = await waitFor(
    async () => (await sB.page.locator('button:has-text("Carica immagine")').count()) > 0, 60000
  )
  if (arrivata) {
    const bolleB = await sB.page.locator('button:has-text("Carica immagine")').count()
    ok('su B compare UNA sola immagine', bolleB === 1, `contate ${bolleB}`)
  } else {
    ok('B riceve l’immagine entro 60s', false)
  }

  await sA.ctx.close(); await sB.ctx.close()
}

const browser = await launch()
try {
  await testGruppoGrande(browser)
  await testImmagineDuplicata(browser)
} finally {
  await browser.close()
}
process.exit(summary() ? 0 : 1)
