// Verifica dei percorsi di ACCESSO alternativi alla nsec incollata a mano.
//
// La passkey si prova con l'autenticatore virtuale di Chrome (CDP WebAuthn): un
// dispositivo finto che risponde come un Face ID/impronta sempre approvati. È
// l'unico modo per esercitare da qui un percorso che altrimenti richiede
// hardware — e che protegge la chiave usata per cifrare il database locale.
//
// Uso: node e2e/accesso.mjs [passkey|nopasskey|gate]

import { BASE, launch, ok, info, summary, waitFor } from './harness.mjs'

/** Contesto con un autenticatore biometrico virtuale sempre consenziente. */
async function contestoConPasskey(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',        // "internal" = biometria del dispositivo
      hasResidentKey: true,         // discoverable: serve al login senza username
      hasUserVerification: true,
      isUserVerified: true,         // approva sempre, come un Face ID riuscito
      automaticPresenceSimulation: true,
      // PRF e' il cuore del meccanismo: da quel valore si deriva la chiave AES che
      // cifra la nsec. Senza, enrollPasskey fallisce con "PRF non supportato" e il
      // percorso non e' testabile affatto.
      hasPrf: true,
    },
  })
  return { ctx, page, cdp, authenticatorId, errors }
}

/** Percorso "Nuova identità" fino alla schermata di salvataggio della chiave. */
async function generaIdentita(page) {
  await page.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
  await page.waitForTimeout(2000)
  await page.getByRole('button', { name: 'Nuova', exact: true }).first().click()
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: 'Genera nuova identità' }).click()
  await page.waitForTimeout(4000)
  await page.locator('input[type=checkbox]').first().check()
  await page.waitForTimeout(500)
}

/** Legge la nsec mostrata (serve per confrontare l'identità dopo lo sblocco). */
async function leggiNsec(page) {
  await page.getByRole('button', { name: 'Mostra' }).click()
  await page.waitForTimeout(1200)
  const testo = await page.locator('body').innerText()
  return (testo.match(/nsec1[0-9a-z]{20,}/) || [null])[0]
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Il caso completo: creo un'identità protetta da passkey, chiudo tutto, e rientro
 * a sessione fredda usando SOLO la biometria. È il percorso che sostituisce il
 * "reinserisci la nsec" per chi ha attivato la passkey.
 */
async function testPasskey(browser) {
  console.log('\n\x1b[1mPASSKEY — creazione e rientro a sessione fredda\x1b[0m')
  const s = await contestoConPasskey(browser)

  await generaIdentita(s.page)
  const nsec = await leggiNsec(s.page)
  ok('la schermata mostra la nsec da salvare', !!nsec)

  await s.page.getByRole('button', { name: /Proteggi con biometria e entra/ }).click()
  const entrato = await waitFor(async () =>
    (await s.page.locator('textarea, [aria-label="Avvia nuova conversazione"]').count()) > 0 ||
    /Nessuna conversazione/.test(await s.page.locator('body').innerText()), 45000)
  ok('l’attivazione della passkey porta dentro l’app', entrato)
  if (!entrato) {
    info((await s.page.locator('body').innerText()).split('\n').filter(l => /passkey|error|fallit/i.test(l)).slice(0, 3).join(' | '))
    await s.ctx.close(); return
  }

  const npubDentro = ((await s.page.locator('body').innerText()).match(/npub1[0-9a-z]{6,}/) || [''])[0]
  info(`identità entrata: ${npubDentro}`)

  // Sessione fredda: reload completo. Senza passkey qui chiederebbe la nsec.
  await s.page.goto(`${BASE}/#/`, { waitUntil: 'networkidle' })
  await s.page.reload({ waitUntil: 'networkidle' })
  await s.page.waitForTimeout(3500)
  const corpo = await s.page.locator('body').innerText()
  const chiedeNsec = /Reinserisci la chiave privata/.test(corpo)
  info(chiedeNsec ? 'a freddo chiede la chiave (con opzione biometrica)' : 'a freddo non chiede nulla')

  const sblocca = s.page.getByRole('button', { name: /biometri|passkey|Sblocca/i })
  if ((await sblocca.count()) > 0) {
    await sblocca.first().click()
    await s.page.waitForTimeout(6000)
  }
  const dentro = await waitFor(async () =>
    !/Reinserisci la chiave privata/.test(await s.page.locator('body').innerText()), 45000)
  ok('si rientra a sessione fredda senza incollare la nsec', dentro)
  ok('è la STESSA identità', (await s.page.locator('body').innerText()).includes(npubDentro.slice(0, 14)))

  await s.ctx.close()
}

/**
 * L'alternativa deve restare percorribile: chi non vuole la passkey entra lo
 * stesso. Una funzione di sicurezza che diventa obbligatoria e' un problema di
 * usabilita', non un miglioramento.
 */
async function testSenzaPasskey(browser) {
  console.log('\n\x1b[1mACCESSO SENZA PASSKEY\x1b[0m')
  const s = await contestoConPasskey(browser)

  await generaIdentita(s.page)
  await s.page.getByRole('button', { name: 'Entra senza passkey' }).click()
  ok('si entra anche rifiutando la passkey', await waitFor(async () =>
    /Nessuna conversazione|Inizia una chat/.test(await s.page.locator('body').innerText()), 45000))

  await s.page.goto(`${BASE}/#/`, { waitUntil: 'networkidle' })
  await s.page.reload({ waitUntil: 'networkidle' })
  await s.page.waitForTimeout(3500)
  ok('a sessione fredda chiede la chiave, come deve',
    /Reinserisci la chiave privata/.test(await s.page.locator('body').innerText()))

  await s.ctx.close()
}

/**
 * Il gate sul salvataggio della chiave: finché non si dichiara di averla messa
 * al sicuro, non si entra. Protegge dal caso peggiore — identità creata e persa
 * subito, senza modo di recuperarla.
 */
async function testGateBackup(browser) {
  console.log('\n\x1b[1mGATE SUL SALVATAGGIO DELLA CHIAVE\x1b[0m')
  const s = await contestoConPasskey(browser)

  await s.page.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
  await s.page.waitForTimeout(2000)
  await s.page.getByRole('button', { name: 'Nuova', exact: true }).first().click()
  await s.page.waitForTimeout(1500)
  await s.page.getByRole('button', { name: 'Genera nuova identità' }).click()
  await s.page.waitForTimeout(4000)

  const senzaSpunta = s.page.getByRole('button', { name: 'Entra senza passkey' })
  ok('senza la spunta, l’ingresso è bloccato', await senzaSpunta.isDisabled().catch(() => false))
  const biometrico = s.page.getByRole('button', { name: /Proteggi con biometria/ })
  ok('anche il percorso biometrico è bloccato', await biometrico.isDisabled().catch(() => false))

  await s.page.locator('input[type=checkbox]').first().check()
  await s.page.waitForTimeout(800)
  ok('con la spunta l’ingresso si sblocca', !(await senzaSpunta.isDisabled().catch(() => true)))

  await s.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

const suite = { passkey: testPasskey, nopasskey: testSenzaPasskey, gate: testGateBackup }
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
