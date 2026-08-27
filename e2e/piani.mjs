// Verifica dei PIANI (entitlement) e dell'INBOX RELAY.
//
// Deliberatamente SENZA effetti collaterali: non crea prenotazioni.
//
// `POST /api/entitlement/reserve` su un tier a pagamento crea un invoice VERO sul
// nodo phoenixd e scrive una riga pending nel D1 di produzione. Gli invoice
// scadono e le righe hanno un TTL, ma un test che gira a ogni deploy lascerebbe
// spazzatura su infrastruttura reale. Qui si verifica tutto CIO' CHE SI PUO'
// verificare senza comprare: stato per un'identita' nuova, catalogo dei prezzi,
// e gli stati d'errore — simulati intercettando le richieste, non provocandoli.
//
// Uso: node e2e/piani.mjs [inbox|errore|catalogo]

import { BASE, newIdentity, openSession, launch, ok, info, summary, waitFor } from './harness.mjs'

async function apriRete(page) {
  await page.locator('[aria-label="Menu account"]').first().click()
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: /Impostazioni/ }).click()
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: 'Rete', exact: true }).click()
  await page.waitForTimeout(3500)
}

// ─────────────────────────────────────────────────────────────────────────────

async function testInboxNonAttiva(browser) {
  console.log('\n\x1b[1mINBOX — identità senza piano\x1b[0m')
  const s = await openSession(browser, newIdentity('I'))
  await apriRete(s.page)
  const t = await s.page.locator('body').innerText()

  ok('la sezione Inbox relay è presente', /INBOX RELAY/i.test(t))
  ok('lo stato è “Non attiva”', /Non attiva/.test(t))
  ok('il pulsante propone l’attivazione', /Attiv[ao] l.inbox/i.test(t))
  ok('NON dichiara un piano attivo', !/Piano attivo/i.test(t))

  // I relay di default, letti dalla schermata invece che dall'indicatore.
  ok('quattro relay di default', /Relay attivi \(4\)/.test(t), (t.match(/Relay attivi \(\d+\)/) || [''])[0])
  ok('relay.snort.social non è più in lista', !/snort\.social/.test(t))

  await s.ctx.close()
}

/**
 * Il caso corretto stamattina, e che nessuno aveva mai visto fallire davvero.
 *
 * Quando la verifica del piano NON riesce (rete assente, server giù), l'app deve
 * distinguere "non lo so" da "non hai il piano". Prima le due cose collassavano
 * nello stesso stato e a chi il piano l'aveva già pagato veniva riproposto
 * l'acquisto.
 *
 * Si simula bloccando la richiesta: nessun effetto collaterale, e si esercita un
 * ramo che in produzione non si raggiunge a comando.
 */
async function testVerificaFallita(browser) {
  console.log('\n\x1b[1mINBOX — quando la verifica del piano non riesce\x1b[0m')
  const s = await openSession(browser, newIdentity('E'))

  await s.page.route('**/api/entitlement/status', (route) => route.abort('failed'))
  await apriRete(s.page)
  const t = await s.page.locator('body').innerText()

  ok('dice che non è stato possibile verificare',
    /Impossibile verificare il piano|Non verificabile/i.test(t),
    t.split('\n').filter(l => /piano|inbox/i.test(l)).slice(0, 3).join(' | '))
  ok('NON dichiara “Non attiva” come se fosse un fatto', !/>\s*Non attiva/.test(t) || /Non verificabile/.test(t))
  ok('NON propone l’acquisto con lo stato ignoto', !/Attiv[ao] l.inbox/i.test(t))
  ok('offre invece di riprovare', /Riprova/i.test(t))

  await s.page.unroute('**/api/entitlement/status')
  await s.ctx.close()
}

/**
 * Il catalogo dei prezzi arriva dal server: nessun prezzo è cablato nel client.
 * Si apre il modale d'acquisto e si verifica che le opzioni si popolino — senza
 * cliccare nulla che prenoti.
 */
async function testCatalogo(browser) {
  console.log('\n\x1b[1mCATALOGO PREZZI (nessun acquisto)\x1b[0m')
  const s = await openSession(browser, newIdentity('C'))

  let chiamato = false
  s.page.on('response', (r) => { if (/\/api\/entitlement\/tiers/.test(r.url())) chiamato = true })

  await apriRete(s.page)
  await s.page.getByRole('button', { name: /Attiv[ao] l.inbox/i }).first().click()
  await s.page.waitForTimeout(5000)

  const t = await s.page.locator('body').innerText()
  ok('il client interroga il catalogo del server', chiamato)
  ok('il modale mostra delle opzioni con un prezzo',
    /sat|€|\bmese\b|\banno\b/i.test(t),
    t.split('\n').filter(l => /sat|mese|anno|piano/i.test(l)).slice(0, 4).join(' | '))
  ok('nessun prezzo a zero mostrato come acquistabile', !/\b0\s*sat\b/i.test(t))

  // Si chiude senza toccare nulla: nessuna prenotazione, nessun invoice.
  await s.page.keyboard.press('Escape')
  await s.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

const suite = { inbox: testInboxNonAttiva, errore: testVerificaFallita, catalogo: testCatalogo }
const solo = process.argv[2]

if (/localhost|127\.0\.0\.1/.test(BASE)) {
  console.log('Queste verifiche richiedono un BASE con il backend (produzione o wrangler pages dev).')
  process.exit(0)
}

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
