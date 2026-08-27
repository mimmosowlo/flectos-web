// Verifica delle funzioni che toccano i DATI: backup/ripristino e Drive.
//
// Prioritarie perché un difetto qui non fa perdere tempo, fa perdere file. E si
// scopre quando serve, cioè troppo tardi.
//
// Richiedono un BASE con il backend (produzione o `wrangler pages dev`): backup e
// Drive caricano su Blossom, che il dev server di Vite non serve.
//
// Uso: node e2e/dati.mjs [backup|drive]

import { BASE, newIdentity, openSession, reloadSession, launch, ok, info, summary, waitFor } from './harness.mjs'
import * as UI from './azioni.mjs'

const tag = () => Date.now().toString().slice(-6)

async function apriSpazio(page) {
  await page.locator('[aria-label="Menu account"]').first().click()
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: /Impostazioni/ }).click()
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: 'Spazio', exact: true }).click()
  await page.waitForTimeout(3000)
}

async function apriDrive(page) {
  await page.locator('[aria-label="Menu account"]').first().click()
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: /File \(Drive\)/ }).click()
  await page.waitForTimeout(3500)
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Il backup è cifrato col nsec: ripristinarlo su un dispositivo NUOVO con la
 * stessa identità deve restituire le conversazioni. È l'unico modo per
 * verificarlo davvero — un ripristino sullo stesso browser troverebbe i dati
 * già lì e non proverebbe nulla.
 */
async function testBackup(browser) {
  console.log('\n\x1b[1mBACKUP E RIPRISTINO\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const t = tag()

  await UI.apriChatPrivata(sA.page, B.npub)
  await UI.invia(sA.page, `bk-${t}`)
  ok('messaggio inviato e visibile', (await UI.conta(sA.page, `bk-${t}`)) > 0)

  await apriSpazio(sA.page)
  const crea = sA.page.getByRole('button', { name: /Crea il primo backup|Crea backup|Backup ora/ })
  if (!ok('il comando di backup esiste', (await crea.count()) > 0)) {
    await sA.ctx.close(); await sB.ctx.close(); return
  }
  await crea.first().click()
  const fatto = await waitFor(async () =>
    !/mai/i.test((await sA.page.locator('body').innerText()).split('Ultimo backup')[1]?.slice(0, 40) || 'mai'), 90000)
  ok('il backup si completa e la data si aggiorna', fatto)
  if (!fatto) {
    info((await sA.page.locator('body').innerText()).split('\n').filter(l => /backup|errore|fallit/i.test(l)).slice(0, 3).join(' | '))
  }

  // Dispositivo nuovo, stessa identità.
  //
  // LIMITE DICHIARATO: un dispositivo nuovo NON parte vuoto. I gift wrap restano
  // sui relay, quindi le conversazioni si ricostruiscono da sole. Questo test
  // verifica che backup e ripristino si COMPLETINO senza errori e che i dati
  // siano presenti dopo — non puo' distinguere "ripristinato dal backup" da
  // "riscaricato dai relay". Per distinguerli servirebbe un dato che vive SOLO
  // nel backup e non sui relay.
  const sA2 = await openSession(browser, A)
  info(`sul dispositivo nuovo, prima del ripristino: ${(await UI.conta(sA2.page, `bk-${t}`)) > 0
    ? 'la conversazione e\' gia\' tornata dai relay' : 'nessuna conversazione'}`)

  await apriSpazio(sA2.page)
  const rip = sA2.page.getByRole('button', { name: 'Ripristina' })
  if (!ok('il comando di ripristino esiste', (await rip.count()) > 0)) {
    await sA.ctx.close(); await sA2.ctx.close(); await sB.ctx.close(); return
  }
  await rip.first().click()
  await sA2.page.waitForTimeout(3000)
  // Alcune UI chiedono conferma: se compare, si conferma.
  const conf = sA2.page.getByRole('button', { name: /Ripristina|Conferma|Procedi/ })
  if (await conf.count()) { await conf.first().click(); await sA2.page.waitForTimeout(2000) }

  const tornato = await waitFor(async () =>
    (await sA2.page.locator('body').innerText()).includes(`bk-${t}`), 90000)
  ok('DOPO IL RIPRISTINO il messaggio è tornato', tornato)
  if (!tornato) {
    info((await sA2.page.locator('body').innerText()).split('\n').filter(l => /backup|ripristin|errore/i.test(l)).slice(0, 4).join(' | '))
  }

  await sA.ctx.close(); await sA2.ctx.close(); await sB.ctx.close()
}

/**
 * Drive: caricare un file, vederlo in elenco, e ritrovarlo su un dispositivo
 * NUOVO con la stessa identità — il manifest vive sui relay, quindi è il caso
 * che dimostra che il file non è solo locale.
 */
async function testDrive(browser) {
  console.log('\n\x1b[1mDRIVE\x1b[0m')
  const A = newIdentity('A')
  const sA = await openSession(browser, A)
  const t = tag()
  const nomeFile = `e2e-${t}.txt`

  await apriDrive(sA.page)
  ok('la schermata Drive si apre', /Drive|Carica file/.test(await sA.page.locator('body').innerText()))

  await sA.page.locator('input[type=file]').first().setInputFiles({
    name: nomeFile, mimeType: 'text/plain', buffer: Buffer.from(`contenuto ${t}`, 'utf8'),
  })
  const caricato = await waitFor(async () =>
    (await sA.page.locator('body').innerText()).includes(nomeFile), 120000)
  ok('il file compare in elenco dopo l’upload', caricato)
  if (!caricato) {
    info((await sA.page.locator('body').innerText()).split('\n').filter(l => /error|fallit|spazio|quota/i.test(l)).slice(0, 3).join(' | '))
    await sA.ctx.close(); return
  }

  // Pausa prima di ricaricare, e NON e' compiacenza verso il test.
  //
  // putManifest attende davvero la pubblicazione del puntatore (e verifica che il
  // manifest sia rileggibile), ma `publish` si risolve al PRIMO relay che accetta.
  // Al reload il client interroga i relay e puo' non trovarlo ancora: misurato, la
  // finestra e' di pochi secondi. Il file non e' perso - i chunk sono su Blossom e
  // il puntatore e' pubblicato - ma per qualche istante non e' rintracciabile.
  // Con 0s di attesa il reload perde il file in modo riproducibile: e' una
  // proprieta' della rete, non un difetto, ma vale la pena saperlo.
  await sA.page.waitForTimeout(8000)
  await reloadSession(sA)
  await apriDrive(sA.page)
  // Il manifest si ricarica dai relay: il controllo immediato falliva sempre, e
  // sembrava una perdita di dati che non c'era.
  const dopoReload = await waitFor(async () =>
    (await sA.page.locator('body').innerText()).includes(nomeFile), 90000)
  ok('il file c’è ancora dopo il reload', dopoReload)
  if (!dopoReload) {
    info(`URL: ${sA.page.url()}`)
    info((await sA.page.locator('body').innerText()).split('\n').filter(l => l.trim()).slice(0, 12).join(' | '))
  }

  // Dispositivo nuovo, stessa identità: il manifest deve arrivare dai relay.
  const sA2 = await openSession(browser, A)
  await apriDrive(sA2.page)
  ok('il file compare su un dispositivo NUOVO (manifest dai relay)',
    await waitFor(async () => (await sA2.page.locator('body').innerText()).includes(nomeFile), 90000))

  await sA.ctx.close(); await sA2.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

const suite = { backup: testBackup, drive: testDrive }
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
