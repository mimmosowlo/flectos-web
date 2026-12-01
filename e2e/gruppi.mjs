// Verifica funzionale dei GRUPPI contro il sito live, su browser reale.
//
// Copre quello che finora veniva delegato ad agenti esterni: consegna incrociata,
// menu del messaggio, citazioni, reazioni, media, inoltro, rimozione di un membro,
// e la cancellazione locale che deve resistere al reload.
//
// Uso: npm run e2e            (HEADED=1 per vedere il browser)
//      npm run e2e -- piccolo (una sola sezione: relay|piccolo|inoltro|rimozione|grande|media)

import { BASE, newIdentity, openSession, reloadSession, launch, ok, info, summary, waitFor } from './harness.mjs'
import * as UI from './azioni.mjs'

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
const tag = () => Date.now().toString().slice(-6)

// ─────────────────────────────────────────────────────────────────────────────

async function testRelay(browser) {
  console.log('\n\x1b[1mRELAY\x1b[0m')
  const s = await openSession(browser, newIdentity('R'))
  const st = await UI.statoRelay(s.page)
  ok('l’indicatore relay è leggibile', st !== null)
  if (st) {
    info(`${st.connessi}/${st.totali} connessi`)
    ok('i relay di default sono 4 (snort ritirato)', st.totali === 4, `totali ${st.totali}`)
    ok('almeno 3 su 4 connessi', st.connessi >= 3, `connessi ${st.connessi}`)
  }
  const snort = s.errors.filter(e => /snort\.social/.test(e))
  ok('nessun errore da relay.snort.social', snort.length === 0, `${snort.length} errori`)
  await s.ctx.close()
}

async function testGruppoPiccolo(browser) {
  console.log('\n\x1b[1mGRUPPO PICCOLO, A, B, C\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B'), C = newIdentity('C')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const sC = await openSession(browser, C)
  const nome = `P${tag()}`

  const err = await UI.createGroup(sA.page, { name: nome, members: [B.npub, C.npub] })
  if (!ok('gruppo creato senza errori', err === null, err || '')) {
    await sA.ctx.close(); await sB.ctx.close(); await sC.ctx.close(); return
  }
  await UI.apri(sA.page, nome)
  // attendiEApri conferma anche il gruppo: qui si verifica prima che la richiesta
  // compaia davvero, perche' A non e' fra i contatti di B e C.
  ok('B riceve il gruppo', await waitFor(() => UI.inLista(sB.page, nome), 60000))
  await UI.apri(sB.page, nome)
  ok('B deve confermare il gruppo (A non e\' un suo contatto)', await UI.confermaGruppo(sB.page))
  ok('C riceve il gruppo', await UI.attendiEApri(sC.page, nome))

  // Consegna incrociata: B→C è il caso che il fix F3 aveva rotto.
  await UI.invia(sA.page, `da-A-${nome}`)
  ok('A → B', await UI.vede(sB.page, `da-A-${nome}`))
  ok('A → C', await UI.vede(sC.page, `da-A-${nome}`))
  await UI.invia(sB.page, `da-B-${nome}`)
  ok('B → A', await UI.vede(sA.page, `da-B-${nome}`))
  ok('B → C   (il caso rotto da F3)', await UI.vede(sC.page, `da-B-${nome}`))
  await UI.invia(sC.page, `da-C-${nome}`)
  ok('C → A', await UI.vede(sA.page, `da-C-${nome}`))
  ok('C → B', await UI.vede(sB.page, `da-C-${nome}`))

  // Menu del messaggio: le voci devono esserci E fare qualcosa (verificato sotto).
  await UI.menuDi(sA.page, `da-A-${nome}`)
  const voci = await UI.vociMenu(sA.page)
  ok('menu con Rispondi, Inoltra, Elimina',
    ['Rispondi', 'Inoltra', 'Elimina'].every(v => voci.includes(v)), voci.join(','))
  ok('“Elimina per tutti” sui propri messaggi', voci.includes('Elimina per tutti'))
  await sA.page.keyboard.press('Escape'); await sA.page.waitForTimeout(800)
  await UI.menuDi(sA.page, `da-B-${nome}`)
  ok('“Elimina per tutti” NON sui messaggi altrui', !(await UI.vociMenu(sA.page)).includes('Elimina per tutti'))
  await sA.page.keyboard.press('Escape'); await sA.page.waitForTimeout(800)

  // Citazione: il testo citato deve arrivare anche agli ALTRI, non solo a chi risponde.
  await UI.rispondiA(sA.page, `da-B-${nome}`, `risp-${nome}`)
  const vistaB = await UI.vede(sB.page, `risp-${nome}`)
  ok('la risposta arriva a B', vistaB)
  if (vistaB) {
    ok('B vede il testo citato', (await sB.page.locator('body').innerText()).includes(`da-B-${nome}`))
  }

  await UI.reagisci(sA.page, `da-B-${nome}`, '👍')
  ok('la reazione arriva a B', await waitFor(async () => (await sB.page.getByText('👍').count()) > 0, 45000))
  ok('la reazione arriva a C', await waitFor(async () => (await sC.page.getByText('👍').count()) > 0, 45000))

  // Cancellazione locale: deve resistere al reload, che è il fix appena rilasciato.
  await UI.eliminaPerMe(sA.page, `da-A-${nome}`)
  ok('sparisce dalla vista di A', (await UI.conta(sA.page, `da-A-${nome}`)) === 0)
  ok('resta visibile a B', (await UI.conta(sB.page, `da-A-${nome}`)) > 0)
  await reloadSession(sA); await UI.attendiEApri(sA.page, nome)
  ok('DOPO IL RELOAD resta sparito, messaggio PROPRIO',
    (await UI.conta(sA.page, `da-A-${nome}`)) === 0)

  await UI.eliminaPerMe(sA.page, `da-C-${nome}`)
  await reloadSession(sA); await UI.attendiEApri(sA.page, nome)
  ok('DOPO IL RELOAD resta sparito, messaggio ALTRUI',
    (await UI.conta(sA.page, `da-C-${nome}`)) === 0)

  await UI.invia(sA.page, `tutti-${nome}`)
  await UI.vede(sB.page, `tutti-${nome}`)
  await UI.eliminaPerTutti(sA.page, `tutti-${nome}`)
  ok('“elimina per tutti” sparisce da A', (await UI.conta(sA.page, `tutti-${nome}`)) === 0)
  ok('“elimina per tutti” sparisce anche da B',
    await waitFor(async () => (await UI.conta(sB.page, `tutti-${nome}`)) === 0, 45000))

  await sA.ctx.close(); await sB.ctx.close(); await sC.ctx.close()
}

/**
 * La chat 1:1 e' il percorso piu' usato dell'app, e la guardia sui messaggi
 * eliminati in locale ci passa attraverso: va coperta o una modifica a quella
 * guardia resta senza rete.
 */
async function testChatPrivata(browser) {
  console.log('\n\x1b[1mCHAT 1:1\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const t = tag()

  await UI.apriChatPrivata(sA.page, B.npub)
  await UI.invia(sA.page, `dm-A-${t}`)
  ok('A → B', await UI.vede(sB.page, `dm-A-${t}`))
  await UI.attendiEApri(sB.page, `dm-A-${t}`).catch(() => {})
  await UI.apriChatPrivata(sB.page, A.npub)
  await UI.invia(sB.page, `dm-B-${t}`)
  ok('B → A', await UI.vede(sA.page, `dm-B-${t}`))

  await UI.rispondiA(sA.page, `dm-B-${t}`, `dm-risp-${t}`)
  ok('la risposta arriva a B', await UI.vede(sB.page, `dm-risp-${t}`))
  ok('B vede il testo citato', (await sB.page.locator('body').innerText()).includes(`dm-B-${t}`))

  await UI.eliminaPerMe(sA.page, `dm-A-${t}`)
  ok('sparisce dalla vista di A', (await UI.conta(sA.page, `dm-A-${t}`)) === 0)
  ok('resta visibile a B', (await UI.conta(sB.page, `dm-A-${t}`)) > 0)
  await reloadSession(sA)
  await UI.apriChatPrivata(sA.page, B.npub)
  ok('DOPO IL RELOAD resta sparito, messaggio PROPRIO',
    (await UI.conta(sA.page, `dm-A-${t}`)) === 0)
  ok('gli ALTRI messaggi non sono spariti', (await UI.conta(sA.page, `dm-B-${t}`)) > 0)

  await sA.ctx.close(); await sB.ctx.close()
}

async function testInoltro(browser) {
  console.log('\n\x1b[1mINOLTRO\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const g1 = `F1${tag()}`, g2 = `F2${tag()}`

  const e1 = await UI.createGroup(sA.page, { name: g1, members: [B.npub] })
  const e2 = await UI.createGroup(sA.page, { name: g2, members: [B.npub] })
  if (!ok('due gruppi creati', e1 === null && e2 === null, `${e1 || ''} ${e2 || ''}`)) {
    await sA.ctx.close(); await sB.ctx.close(); return
  }
  await UI.apri(sA.page, g1)
  await UI.invia(sA.page, `orig-${g1}`)
  await UI.attendiEApri(sB.page, g2)

  const dest = await UI.destinazioniInoltro(sA.page, `orig-${g1}`)
  ok('il selettore mostra la sezione Gruppi', dest.haGruppi)
  await UI.scegliDestinazione(sA.page, g2)
  // Riaprire g2 su B prima del controllo: sotto carico la sua vista poteva essere
  // rimasta su un'altra conversazione, e il test falliva per posizione, non per
  // consegna mancata.
  await UI.apri(sB.page, g2)
  ok('il messaggio inoltrato arriva a B nel secondo gruppo', await UI.vede(sB.page, `orig-${g1}`))
  ok('il testo inoltrato non cita il gruppo di origine',
    !/[Ii]noltrato da/.test(await sB.page.locator('body').innerText()))

  await sA.ctx.close(); await sB.ctx.close()
}

async function testRimozione(browser) {
  console.log('\n\x1b[1mRIMOZIONE DI UN MEMBRO\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B'), C = newIdentity('C')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const sC = await openSession(browser, C)
  const nome = `R${tag()}`

  if (!ok('gruppo creato', (await UI.createGroup(sA.page, { name: nome, members: [B.npub, C.npub] })) === null)) {
    await sA.ctx.close(); await sB.ctx.close(); await sC.ctx.close(); return
  }
  await UI.apri(sA.page, nome)
  ok('B nel gruppo', await UI.attendiEApri(sB.page, nome))
  ok('C nel gruppo', await UI.attendiEApri(sC.page, nome))
  await UI.invia(sA.page, `pre-${nome}`)
  await UI.vede(sB.page, `pre-${nome}`)

  if (!ok('rimozione eseguita', await UI.rimuoviMembro(sA.page, B.npub))) {
    await sA.ctx.close(); await sB.ctx.close(); await sC.ctx.close(); return
  }

  ok('B vede l’avviso di rimozione', await waitFor(async () =>
    /Non fai più parte di questo gruppo/.test(await sB.page.locator('body').innerText()), 60000))
  ok('B conserva lo storico', (await UI.conta(sB.page, `pre-${nome}`)) > 0)
  ok('B non può più scrivere', (await sB.page.locator(UI.MSG_INPUT).count()) === 0)

  await UI.invia(sA.page, `post-${nome}`)
  ok('il nuovo messaggio NON arriva a B', !(await UI.vede(sB.page, `post-${nome}`, 25000)))
  ok('il nuovo messaggio arriva a C', await UI.vede(sC.page, `post-${nome}`))
  await UI.invia(sC.page, `daC-${nome}`)
  ok('C può ancora scrivere ad A (il gruppo non si rompe)', await UI.vede(sA.page, `daC-${nome}`))

  await reloadSession(sB)
  await sB.page.waitForTimeout(3000)
  const riga = (await sB.page.getByRole('button', { name: new RegExp(nome) }).first()
    .textContent().catch(() => '')) || ''
  info(`riga di B dopo il reload: ${riga.replace(/\s+/g, ' ').trim().slice(0, 60)}`)
  ok('DOPO IL RELOAD il conteggio membri non torna indietro', !/3 membri/.test(riga))

  await sA.ctx.close(); await sB.ctx.close(); await sC.ctx.close()
}

async function testGruppoGrande(browser) {
  console.log('\n\x1b[1mGRUPPO GRANDE\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B'), C = newIdentity('C')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const sC = await openSession(browser, C)
  const nome = `L${tag()}`

  const err = await UI.createGroup(sA.page, { name: nome, members: [B.npub, C.npub], type: 'Grande (>10)' })
  if (!ok('gruppo creato senza errori', err === null, err || '')) {
    await sA.ctx.close(); await sB.ctx.close(); await sC.ctx.close(); return
  }
  await UI.apri(sA.page, nome)
  // I gruppi grandi richiedono un consenso esplicito dell'invitato.
  ok('B riceve e accetta l’invito', await UI.accettaInvito(sB.page, nome))
  ok('C riceve e accetta l’invito', await UI.accettaInvito(sC.page, nome))
  await UI.attendiEApri(sB.page, nome)
  await UI.attendiEApri(sC.page, nome)

  await UI.invia(sA.page, `LA-${nome}`)
  ok('A → B', await UI.vede(sB.page, `LA-${nome}`))
  await UI.invia(sB.page, `LB-${nome}`)
  ok('B → A', await UI.vede(sA.page, `LB-${nome}`))
  ok('B → C', await UI.vede(sC.page, `LB-${nome}`))

  await UI.eliminaPerMe(sA.page, `LB-${nome}`)
  await reloadSession(sA); await UI.attendiEApri(sA.page, nome)
  ok('cancellazione locale che resiste al reload', (await UI.conta(sA.page, `LB-${nome}`)) === 0)

  await sA.ctx.close(); await sB.ctx.close(); await sC.ctx.close()
}

/**
 * ATTENZIONE: richiede un BASE con il backend, cioè la produzione o `wrangler
 * pages dev`. Su `npm run dev` l'upload punta a <origin>/blossom, che il server
 * di sviluppo Vite non serve: fallisce sempre, e non è un difetto dell'app.
 */
async function testMedia(browser) {
  console.log('\n\x1b[1mMEDIA\x1b[0m')
  if (/localhost|127\.0\.0\.1/.test(BASE)) {
    info('saltato: serve un BASE con backend (produzione o wrangler pages dev)')
    return
  }
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const nome = `M${tag()}`

  if (!ok('gruppo creato', (await UI.createGroup(sA.page, { name: nome, members: [B.npub] })) === null)) {
    await sA.ctx.close(); await sB.ctx.close(); return
  }
  await UI.apri(sA.page, nome)
  await sA.page.locator('input[type=file]').last()
    .setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: PNG_1x1 })
  await sA.page.waitForTimeout(22000)

  const suA = await sA.page.locator('img[src^="blob:"], button:has-text("Carica immagine")').count()
  ok('UNA sola immagine sul mittente', suA === 1, `contate ${suA}`)

  const inGruppo = await UI.attendiEApri(sB.page, nome)
  const arrivata = inGruppo && await waitFor(async () =>
    (await sB.page.locator('button:has-text("Carica immagine")').count()) > 0, 60000)
  ok('l’immagine arriva al destinatario', arrivata)
  if (arrivata) {
    const suB = await sB.page.locator('button:has-text("Carica immagine")').count()
    ok('UNA sola immagine sul destinatario', suB === 1, `contate ${suB}`)
  }

  await sA.ctx.close(); await sB.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

const suite = {
  relay: testRelay,
  piccolo: testGruppoPiccolo,
  privata: testChatPrivata,
  inoltro: testInoltro,
  rimozione: testRimozione,
  grande: testGruppoGrande,
  media: testMedia,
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
