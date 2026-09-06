// Verifica funzionale delle CHIAMATE (NIP-AC) contro un sito live, su browser
// reale, con due identità distinte.
//
// È l'unico posto in cui il livello WebRTC viene esercitato davvero: i test
// unitari usano una PeerConnection finta, quindi verificano la macchina a stati
// ma non che il browser si connetta.
//
// Uso: BASE=https://<deploy> npm run e2e:chiamate      (HEADED=1 per vedere)
//      BASE=... npm run e2e:chiamate -- rifiuto        (una sola sezione)
//
// Sezioni: base | rifiuto | spente | rubrica
//
// PREREQUISITO: il deploy puntato da BASE deve contenere le chiamate. Contro un
// sito che non le ha, i pulsanti non esistono e i test falliscono per il motivo
// sbagliato — la prima asserzione lo dice esplicitamente.
//
// NOTA sui media: il browser parte con sorgenti sintetiche
// (--use-fake-device-for-media-capture) e i permessi già concessi. Non serve
// una webcam, e non se ne accende nessuna.

import { newIdentity, openSession, launch, ok, summary, waitFor } from './harness.mjs'
import * as UI from './azioni.mjs'

// Chiamate accese e aperte a chiunque: il default è "spente" e "solo rubrica",
// e guidare la UI delle Impostazioni a ogni test la renderebbe fragile. Il
// filtro rubrica ha comunque la sua sezione dedicata, dove il default conta.
const APERTE = { callsEnabled: true, videoCallsEnabled: false, callsAllowFrom: 'everyone' }

const pulsanteChiama = (page) => page.getByRole('button', { name: 'Chiamata vocale' })
const modaleInArrivo = (page) => page.getByText('Chiamata in arrivo')

async function apriSessioni(browser, settingsA = APERTE, settingsB = APERTE) {
  const A = newIdentity('A')
  const B = newIdentity('B')
  const sA = await openSession(browser, A, { media: true, settings: settingsA })
  const sB = await openSession(browser, B, { media: true, settings: settingsB, instrumentWebrtc: true })
  return { A, B, sA, sB }
}

// ─────────────────────────────────────────────────────────────────────────────

async function testBase(browser) {
  console.log('\n\x1b[1mCHIAMATA VOCALE — accettata e conclusa\x1b[0m')
  const { A, B, sA, sB } = await apriSessioni(browser)

  await UI.apriChatPrivata(sA.page, B.npub)
  const chiama = pulsanteChiama(sA.page)
  const esiste = await chiama.isVisible().catch(() => false)
  if (!ok('il pulsante di chiamata è nell’header della chat', esiste, 'deploy senza chiamate?')) {
    await sA.ctx.close(); await sB.ctx.close()
    return
  }

  await chiama.click()
  ok('chi chiama vede la schermata di chiamata', await UI.vede(sA.page, 'Sta squillando…', 15000))

  const squilla = await waitFor(async () => (await modaleInArrivo(sB.page).isVisible().catch(() => false)) || null, 45000)
  if (!ok('l’altro riceve lo squillo', squilla !== null)) {
    await sA.ctx.close(); await sB.ctx.close()
    return
  }

  // L'invariante di privacy più importante, verificata su un browser vero e non
  // su una PeerConnection finta: finché non si accetta, chi riceve non ne crea
  // nessuna. Se ne esistesse una, il chiamante avrebbe già l'indirizzo di
  // qualcuno che non ha ancora risposto — e gli basterebbe riagganciare.
  const pcPrimaDellAccept = await sB.page.evaluate(() => window.__pcCount ?? 0)
  ok('nessuna PeerConnection sul chiamato mentre squilla', pcPrimaDellAccept === 0, `create: ${pcPrimaDellAccept}`)

  await sB.page.getByRole('button', { name: 'Rispondi' }).click()

  const pcDopoAccept = await waitFor(
    async () => ((await sB.page.evaluate(() => window.__pcCount ?? 0)) > 0 ? true : null),
    20000,
  )
  ok('la PeerConnection nasce solo dopo "Rispondi"', pcDopoAccept === true)

  const connesse = await waitFor(async () => {
    const a = await sA.page.getByRole('button', { name: 'Termina chiamata' }).isVisible().catch(() => false)
    const b = await sB.page.getByRole('button', { name: 'Termina chiamata' }).isVisible().catch(() => false)
    return a && b ? true : null
  }, 45000)
  ok('entrambi sono in chiamata', connesse === true)

  // Il media è davvero passato? Il timer parte solo quando ICE è connesso.
  const timer = await waitFor(async () => {
    const t = await sA.page.locator('text=/^\\d+:\\d{2}$/').first().isVisible().catch(() => false)
    return t ? true : null
  }, 45000)
  ok('la connessione WebRTC si stabilisce (il timer parte)', timer === true)

  await sA.page.getByRole('button', { name: 'Termina chiamata' }).click()

  // Il testo esatto contiene la durata, che varia: si verifica la forma.
  ok('chi ha chiamato vede la riga in chat', await UI.vedeMotivo(sA.page, /^Chiamata in uscita · \d+:\d{2}$/, 20000))
  // B la chat non l'ha mai aperta: ha solo risposto allo squillo. Va aperta,
  // altrimenti si sta verificando che una riga sia assente da una schermata che
  // non la contiene per costruzione.
  await UI.apriChatPrivata(sB.page, A.npub)
  ok('chi ha risposto vede la riga in chat', await UI.vedeMotivo(sB.page, /^Chiamata in entrata · \d+:\d{2}$/, 20000))

  await sA.ctx.close()
  await sB.ctx.close()
}

async function testRifiuto(browser) {
  console.log('\n\x1b[1mRIFIUTO\x1b[0m')
  const { B, sA, sB } = await apriSessioni(browser)

  await UI.apriChatPrivata(sA.page, B.npub)
  await pulsanteChiama(sA.page).click()

  const squilla = await waitFor(async () => (await modaleInArrivo(sB.page).isVisible().catch(() => false)) || null, 45000)
  if (!ok('lo squillo arriva', squilla !== null)) {
    await sA.ctx.close(); await sB.ctx.close()
    return
  }

  await sB.page.getByRole('button', { name: 'Rifiuta' }).click()
  // L'intento e' proprio questo: la modale sparisce. Verificarlo con una riga
  // in chat significava dipendere da una schermata che B non ha nemmeno aperto.
  ok(
    'chi rifiuta esce dallo squillo',
    await waitFor(async () => !(await modaleInArrivo(sB.page).isVisible().catch(() => false)), 20000),
  )
  ok('chi chiamava viene informato del rifiuto', await UI.vedeMotivo(sA.page, /^Chiamata rifiutata dal destinatario$/, 25000))

  await sA.ctx.close()
  await sB.ctx.close()
}

async function testSpente(browser) {
  console.log('\n\x1b[1mCHIAMATE SPENTE — silenzio totale\x1b[0m')
  // B ha le chiamate spente: non deve squillare NÉ rispondere. Un reject
  // direbbe al chiamante che B è online, ed è esattamente ciò che spegnere le
  // chiamate deve negare.
  const { B, sA, sB } = await apriSessioni(browser, APERTE, { callsEnabled: false })

  await UI.apriChatPrivata(sA.page, B.npub)
  await pulsanteChiama(sA.page).click()

  await sA.page.waitForTimeout(15000)
  const squillato = await modaleInArrivo(sB.page).isVisible().catch(() => false)
  ok('chi ha le chiamate spente non squilla', squillato === false)
  // Con un rifiuto la schermata sarebbe già sparita; senza risposta resta in
  // attesa fino al timeout di 60s.
  ok(
    'chi chiama resta in attesa: nessun rifiuto è tornato indietro',
    await sA.page.getByText('Sta squillando…').isVisible().catch(() => false),
  )

  await sA.ctx.close()
  await sB.ctx.close()
}

async function testRubrica(browser) {
  console.log('\n\x1b[1mFILTRO RUBRICA — il default\x1b[0m')
  // B lascia il default: chiamate accese ma solo dalla rubrica. A non è fra i
  // suoi contatti, quindi non deve succedere niente.
  const { B, sA, sB } = await apriSessioni(browser, APERTE, {
    callsEnabled: true,
    callsAllowFrom: 'contacts',
  })

  await UI.apriChatPrivata(sA.page, B.npub)
  await pulsanteChiama(sA.page).click()

  await sA.page.waitForTimeout(15000)
  const squillato = await modaleInArrivo(sB.page).isVisible().catch(() => false)
  ok('uno sconosciuto non fa squillare chi accetta solo dalla rubrica', squillato === false)

  await sA.ctx.close()
  await sB.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Passaggio voce → video → voce senza riagganciare.
 *
 * Il modello e' unilaterale: A accende la SUA fotocamera, B la riceve e la sua
 * resta spenta. Il cambio viaggia dentro l'SDP di un 25055, quindi qui si
 * verifica proprio quello che nessun test unitario puo' vedere: che due browser
 * veri si rinegozino a chiamata gia' stabilita.
 */
async function testVideoSwitch(browser) {
  console.log('\n\x1b[1mSWITCH VOCE ⇄ VIDEO — a chiamata in corso\x1b[0m')
  // videoCallsEnabled e' SPENTA di default, ed e' giusto cosi': senza, il
  // bottone fotocamera non compare e il video del peer non si mostra. Qui la si
  // accende da entrambe le parti, perche' e' proprio la funzione in prova.
  const conVideo = { ...APERTE, videoCallsEnabled: true }
  const { A, B, sA, sB } = await apriSessioni(browser, conVideo, conVideo)

  await UI.apriChatPrivata(sA.page, B.npub)
  const chiama = pulsanteChiama(sA.page)
  if (!ok('il pulsante di chiamata è nell’header della chat', await chiama.isVisible().catch(() => false))) {
    await sA.ctx.close(); await sB.ctx.close()
    return
  }
  await chiama.click()

  const squilla = await waitFor(async () => (await modaleInArrivo(sB.page).isVisible().catch(() => false)) || null, 45000)
  if (!ok('l’altro riceve lo squillo', squilla !== null)) {
    await sA.ctx.close(); await sB.ctx.close()
    return
  }
  await sB.page.getByRole('button', { name: 'Rispondi' }).click()

  const connesse = await waitFor(async () => {
    const a = await sA.page.getByRole('button', { name: 'Termina chiamata' }).isVisible().catch(() => false)
    const b = await sB.page.getByRole('button', { name: 'Termina chiamata' }).isVisible().catch(() => false)
    return a && b ? true : null
  }, 45000)
  if (!ok('entrambi sono in chiamata', connesse === true)) {
    await sA.ctx.close(); await sB.ctx.close()
    return
  }

  // "Termina chiamata" compare gia' in 'connecting': il bottone fotocamera no,
  // e a ragione — prima che ICE sia connesso non c'e' niente da rinegoziare.
  // Il timer che parte e' il segnale che lo stato e' davvero 'connected'.
  const attiva_ = await waitFor(async () =>
    (await sA.page.locator('text=/^\\d+:\\d{2}$/').first().isVisible().catch(() => false)) || null,
  45000)
  if (!ok('la connessione WebRTC si stabilisce (il timer parte)', attiva_ === true)) {
    await sA.ctx.close(); await sB.ctx.close()
    return
  }

  // Il bottone deve esserci in una chiamata VOCALE: e' l'unico modo di passare
  // al video senza riagganciare, ed e' il motivo di tutta la funzione.
  const attiva = sA.page.getByRole('button', { name: 'Attiva fotocamera' })
  if (!ok('il bottone fotocamera c’è anche in una chiamata vocale', await attiva.isVisible().catch(() => false))) {
    await sA.ctx.close(); await sB.ctx.close()
    return
  }
  await attiva.click()

  // Da questa parte: il bottone racconta lo stato nuovo solo quando la
  // fotocamera si e' aperta davvero.
  ok(
    'chi accende vede il proprio stato cambiare',
    await waitFor(async () =>
      (await sA.page.getByRole('button', { name: 'Spegni fotocamera' }).isVisible().catch(() => false)) || null,
    30000) === true,
  )

  // Dall'altra parte: il video arriva, e l'avviso lo dice invece di far
  // cambiare il layout senza spiegazioni.
  ok(
    'chi riceve viene avvisato che il peer ha attivato la fotocamera',
    await UI.vedeMotivo(sB.page, /ha attivato la fotocamera$/, 30000),
  )

  // La rinegoziazione non deve aver rotto la chiamata: e' il rischio vero.
  ok(
    'la chiamata regge la rinegoziazione',
    await sA.page.getByRole('button', { name: 'Termina chiamata' }).isVisible().catch(() => false),
  )

  // E si torna indietro.
  await sA.page.getByRole('button', { name: 'Spegni fotocamera' }).click()
  ok(
    'si torna alla chiamata vocale',
    await waitFor(async () =>
      (await sA.page.getByRole('button', { name: 'Attiva fotocamera' }).isVisible().catch(() => false)) || null,
    30000) === true,
  )

  await sA.page.getByRole('button', { name: 'Termina chiamata' }).click()

  // Lo storico descrive cosa e' SUCCESSO: la chiamata e' nata e morta vocale,
  // ma del video c'e' stato.
  ok(
    'lo storico registra una videochiamata',
    await UI.vedeMotivo(sA.page, /^Videochiamata in uscita · \d+:\d{2}$/, 20000),
  )

  await sA.ctx.close()
  await sB.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

const SEZIONI = {
  base: testBase,
  rifiuto: testRifiuto,
  spente: testSpente,
  rubrica: testRubrica,
  video: testVideoSwitch,
}

const scelta = process.argv[2]
const daEseguire = scelta ? [scelta] : Object.keys(SEZIONI)

const browser = await launch({ media: true })
try {
  for (const nome of daEseguire) {
    const fn = SEZIONI[nome]
    if (!fn) {
      console.log(`Sezione sconosciuta: ${nome}. Disponibili: ${Object.keys(SEZIONI).join(' | ')}`)
      continue
    }
    await fn(browser)
  }
} finally {
  await browser.close()
}
summary()
