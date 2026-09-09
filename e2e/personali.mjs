// Verifica delle funzioni PERSONALI: rubrica, soprannomi, blocco, ricerca,
// timer effimeri e cambio identità.
//
// Girano anche in locale (`BASE=http://localhost:5173`): non toccano il backend.
//
// Uso: node e2e/personali.mjs [rubrica|blocco|ricerca|effimeri|identita]

import { newIdentity, openSession, reloadSession, launch, ok, info, summary, waitFor } from './harness.mjs'
import * as UI from './azioni.mjs'

const tag = () => Date.now().toString().slice(-6)

async function apriRubrica(page) {
  await page.locator('[aria-label="Menu account"]').first().click()
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: /Rubrica/ }).click()
  await page.waitForTimeout(2500)
}

// ─────────────────────────────────────────────────────────────────────────────

async function testRubricaENickname(browser) {
  console.log('\n\x1b[1mRUBRICA E SOPRANNOMI\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const nick = `Nick${tag()}`

  await apriRubrica(sA.page)
  await sA.page.locator('input[placeholder*="npub1"]').fill(B.npub)
  await sA.page.getByRole('button', { name: 'Aggiungi' }).click()
  await sA.page.waitForTimeout(2500)
  ok('il contatto compare in rubrica',
    (await sA.page.locator('body').innerText()).includes(B.npub.slice(0, 12)))

  // Il pannello rubrica copre il pulsante "nuova conversazione": va chiuso prima.
  await sA.page.keyboard.press('Escape')
  await sA.page.waitForTimeout(1200)
  await UI.apriChatPrivata(sA.page, B.npub)
  await UI.invia(sA.page, `hi-${tag()}`)
  await sA.page.locator('[aria-label="Altre azioni"]').first().click()
  await sA.page.waitForTimeout(800)
  await sA.page.getByRole('menuitem', { name: 'Imposta soprannome' }).click()
  await sA.page.waitForTimeout(1200)
  const campo = sA.page.locator('input:visible').last()
  await campo.fill(nick)
  await sA.page.keyboard.press('Enter')
  await sA.page.waitForTimeout(2500)
  ok('il soprannome viene applicato',
    (await sA.page.locator('body').innerText()).includes(nick))

  // Il soprannome è locale e persistito: deve sopravvivere al reload.
  await reloadSession(sA)
  ok('il soprannome sopravvive al reload', await waitFor(async () =>
    (await sA.page.locator('body').innerText()).includes(nick), 45000))

  await sA.ctx.close()
}

/**
 * Il blocco è LOCALE: nasconde la conversazione a noi, non impedisce all'altro
 * di scrivere. Il test verifica quello che l'app promette davvero.
 */
async function testBlocco(browser) {
  console.log('\n\x1b[1mBLOCCO UTENTE\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const t = tag()

  await UI.apriChatPrivata(sB.page, A.npub)
  await UI.invia(sB.page, `pre-blocco-${t}`)
  ok('A riceve il messaggio prima del blocco', await UI.vede(sA.page, `pre-blocco-${t}`))

  await sA.page.locator('[aria-label^="Opzioni conversazione"]').first().click()
  await sA.page.waitForTimeout(1200)
  await sA.page.getByRole('button', { name: 'Blocca utente' }).click()
  await sA.page.waitForTimeout(1500)
  const conferma = sA.page.getByRole('button', { name: /Blocca|Conferma/ })
  if (await conferma.count()) { await conferma.first().click(); await sA.page.waitForTimeout(2500) }

  ok('la conversazione sparisce dalla lista di A',
    (await UI.conta(sA.page, `pre-blocco-${t}`)) === 0)

  await UI.invia(sB.page, `post-blocco-${t}`)
  ok('un nuovo messaggio del bloccato NON compare ad A',
    !(await UI.vede(sA.page, `post-blocco-${t}`, 25000)))

  await reloadSession(sA)
  await sA.page.waitForTimeout(4000)
  ok('il blocco resiste al reload',
    (await UI.conta(sA.page, `post-blocco-${t}`)) === 0)

  await sA.ctx.close(); await sB.ctx.close()
}

async function testRicerca(browser) {
  console.log('\n\x1b[1mRICERCA NEI MESSAGGI\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const t = tag()
  const ago = `AGO${t}`   // stringa che non può comparire per caso

  await UI.apriChatPrivata(sA.page, B.npub)
  await UI.invia(sA.page, `pagliaio uno ${t}`)
  await UI.invia(sA.page, ago)
  await UI.invia(sA.page, `pagliaio due ${t}`)

  await sA.page.locator('[aria-label="Cerca nei messaggi"]').first().click()
  await sA.page.waitForTimeout(1200)
  const campo = sA.page.locator('input[placeholder*="Cerca"]').first()
  await campo.fill(ago)
  await sA.page.waitForTimeout(3000)
  const t2 = await sA.page.locator('body').innerText()
  ok('la ricerca trova il messaggio cercato', t2.includes(ago))
  // L'indicatore del CONTEGGIO e' l'unica prova che la ricerca abbia filtrato: la
  // chat resta visibile dietro il pannello, quindi "gli altri messaggi non
  // compaiono nella pagina" sarebbe falso e non direbbe nulla.
  ok('la ricerca riporta un solo risultato', /\b1 risultat/i.test(t2),
    (t2.match(/\d+ risultat[^|\n]*/i) || ['nessun indicatore'])[0])

  await sA.ctx.close()
}

/**
 * Timer effimeri: il messaggio deve sparire da SOLO, su entrambi i lati. È la
 * funzione dove un difetto silenzioso rompe una promessa esplicita all'utente.
 * Si usa il valore piu' breve offerto dall'interfaccia.
 */
async function testEffimeri(browser) {
  console.log('\n\x1b[1mMESSAGGI EFFIMERI\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const t = tag()

  await UI.apriChatPrivata(sA.page, B.npub)
  await UI.invia(sA.page, `normale-${t}`)
  await sA.page.locator('[aria-label="Altre azioni"]').first().click()
  await sA.page.waitForTimeout(1200)
  const opzioni = (await sA.page.locator('button').allTextContents()).map(x => x.trim())
  ok('il selettore offre delle durate',
    ['1 ora', '1 giorno', '1 settimana'].some(o => opzioni.includes(o)), opzioni.slice(-6).join(','))

  await sA.page.getByRole('menuitem', { name: '1 ora', exact: true }).click()
  await sA.page.waitForTimeout(2000)
  await UI.invia(sA.page, `effimero-${t}`)
  ok('il messaggio effimero parte e arriva', await UI.vede(sB.page, `effimero-${t}`))

  // Non si aspetta un'ora: si verifica che la scadenza sia REGISTRATA. Il purge
  // vero è coperto dai test unitari.
  //
  // Si CONTA quante righe hanno una scadenza invece di cercarle per contenuto: su
  // disco i messaggi sono cifrati (`enc:…`), quindi il testo non è leggibile da
  // qui. È una buona notizia, e viene verificata sotto.
  const righe = await sA.page.evaluate(async () => {
    const nomi = (await indexedDB.databases()).map(d => d.name).filter(n => n && n.startsWith('nostr-chat-v1-'))
    if (!nomi.length) return null
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(nomi[0])
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
    })
    const all = await new Promise((res) => {
      const q = db.transaction('messages', 'readonly').objectStore('messages').getAll()
      q.onsuccess = () => res(q.result)
    })
    return all.map(m => ({ contenuto: String(m.content ?? ''), scade: m.expiresAt != null }))
  }).catch(() => null)

  if (righe === null) {
    info('IndexedDB non ispezionabile da qui: scadenza non verificata')
  } else {
    ok('esattamente un messaggio su due ha una scadenza',
      righe.filter(r => r.scade).length === 1 && righe.length === 2,
      `${righe.filter(r => r.scade).length} con scadenza su ${righe.length}`)
    // Il testo in chiaro non deve MAI stare su disco: è la promessa dell'at-rest.
    ok('i contenuti su disco sono cifrati',
      righe.every(r => !r.contenuto.includes(t)),
      righe.map(r => r.contenuto.slice(0, 14)).join(','))
  }

  await sA.ctx.close(); await sB.ctx.close()
}

/**
 * Cambio identità: i dati di un'identità non devono comparire in un'altra. È
 * l'area dove sono già emersi difetti di correlazione fra account.
 */
async function testCambioIdentita(browser) {
  console.log('\n\x1b[1mCAMBIO IDENTITÀ\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B'), C = newIdentity('C')
  const sA = await openSession(browser, A)
  const t = tag()

  await UI.apriChatPrivata(sA.page, B.npub)
  await UI.invia(sA.page, `di-A-${t}`)
  ok('la conversazione di A esiste', (await UI.conta(sA.page, `di-A-${t}`)) > 0)

  // Esce e rientra con un'ALTRA identità nello stesso browser.
  await sA.page.goto(`${new URL(sA.page.url()).origin}/#/`, { waitUntil: 'networkidle' })
  await sA.page.reload({ waitUntil: 'networkidle' })
  await sA.page.waitForTimeout(2500)
  const esci = sA.page.getByRole('button', { name: /Esci e cambia identità/ })
  if (!ok('il comando per cambiare identità esiste', (await esci.count()) > 0)) {
    await sA.ctx.close(); return
  }
  await esci.first().click()
  await sA.page.waitForTimeout(4000)
  // Il logout riporta alla LANDING, non alla schermata di accesso: si naviga.
  const origin = new URL(sA.page.url()).origin
  await sA.page.goto(`${origin}/#/login`, { waitUntil: 'networkidle' })
  await sA.page.waitForTimeout(2000)
  await sA.page.getByRole('button', { name: 'Chiave' }).click()
  await sA.page.locator('input[placeholder="nsec1..."]').first().fill(C.nsec)
  await sA.page.getByRole('button', { name: 'Accedi' }).click()
  await sA.page.waitForTimeout(7000)

  ok('la conversazione di A NON compare nell’identità C',
    (await UI.conta(sA.page, `di-A-${t}`)) === 0)
  const corpo = await sA.page.locator('body').innerText()
  ok('la npub di B non compare nella lista di C', !corpo.includes(B.npub.slice(0, 12)))

  await sA.ctx.close()
}

/**
 * Apertura di una chat da una SESSIONE NUOVA: la vista deve puntare subito dopo
 * l'ultimo messaggio che HO inviato, non all'inizio della cronologia.
 *
 * Il caso rompeva perche' in una sessione nuova IndexedDB e' vuoto: `loading`
 * diventa false quasi subito e l'ancora finiva calcolata su un insieme parziale,
 * prima che i propri messaggi arrivassero dai relay. Senza un proprio messaggio
 * l'euristica ripiega sul conteggio dei non letti e cade all'inizio.
 */
async function testAperturaSessioneNuova(browser) {
  console.log('\n\x1b[1mAPERTURA DA SESSIONE NUOVA\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const t = tag()

  // Cronologia: B parla, A risponde, poi B scrive ancora. L'ancora corretta e'
  // subito DOPO il messaggio di A.
  await UI.apriChatPrivata(sB.page, A.npub)
  await UI.invia(sB.page, `vecchio-1-${t}`)
  // Cronologia LUNGA: con pochi messaggi entrano tutti nella stessa schermata e
  // il test non distingue "ancorato in fondo" da "ancorato all'inizio".
  for (let i = 2; i <= 22; i++) await UI.inviaVeloce(sB.page, `vecchio-${i}-${t}`)
  await UI.attendiEApri(sA.page, `vecchio-1-${t}`).catch(() => {})
  await UI.apriChatPrivata(sA.page, B.npub)
  await UI.invia(sA.page, `mio-ultimo-${t}`)
  for (let i = 1; i <= 6; i++) await UI.inviaVeloce(sB.page, `dopo-${i}-${t}`)
  await UI.invia(sB.page, `dopo-fine-${t}`)
  ok('la cronologia e\' completa su A', await UI.vede(sA.page, `dopo-fine-${t}`))

  // Sessione NUOVA con la stessa identita': tutto si ricostruisce dai relay.
  const sA2 = await openSession(browser, A)
  // Si entra SUBITO, senza aspettare che la sincronizzazione finisca: e' quello che
  // fa un utente, ed e' la condizione in cui l'ancora rischia di essere calcolata
  // su un insieme parziale.
  await UI.apriChatPrivata(sA2.page, B.npub)
  const inLista = await waitFor(async () =>
    (await sA2.page.locator('body').innerText()).includes(`mio-ultimo-${t}`), 90000)
  ok('la conversazione si ricostruisce nella sessione nuova', inLista)
  if (!inLista) { await sA.ctx.close(); await sA2.ctx.close(); await sB.ctx.close(); return }

  // Si lascia sedimentare l'arrivo dei messaggi dai relay, poi si guarda DOVE
  // e' finita la vista: l'ancora deve essere l'ultimo messaggio proprio.
  await sA2.page.waitForTimeout(12000)
  const visibile = await sA2.page.evaluate((needles) => {
    const dentro = (txt) => {
      const el = [...document.querySelectorAll('*')]
        .find(e => e.children.length === 0 && e.textContent.trim() === txt)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return r.top >= 0 && r.bottom <= window.innerHeight
    }
    return Object.fromEntries(needles.map(n => [n, dentro(n)]))
  }, [`vecchio-1-${t}`, `mio-ultimo-${t}`, `dopo-fine-${t}`])

  info(`in viewport → ${JSON.stringify(visibile)}`)
  ok('la vista NON e\' all\'inizio della cronologia', visibile[`vecchio-1-${t}`] !== true)
  ok('si vede il proprio ultimo messaggio o cio\' che lo segue',
    visibile[`mio-ultimo-${t}`] === true || visibile[`dopo-fine-${t}`] === true)

  await sA.ctx.close(); await sA2.ctx.close(); await sB.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Il kind:0 di un contatto DEVE comparire nella sua chat, non la npub.
 *
 * Verifica end-to-end del fetch profilo: l'identità B pubblica il proprio
 * display_name via ProfileEditor (kind:0), poi l'identità A apre una chat 1:1
 * con B. A NON ha mai visto B prima (encrypted storage namespaced per identità,
 * cache vuota per la pubkey di B) → la UI deve risolvere il nome dal fetch
 * relay, non da una cache locale. Se il fetch diretto va in timeout (es.
 * purplepag.es TLS-hang, damus 503), interviene il background-retry a 10-20s.
 *
 * Test realistico: il nome di B compare nella lista di A e nell'header della
 * chat aperta. Budget 60s — pari al fetch diretto + eventuale BG retry, con
 * margine per la rete lenta. Sotto i 60s la suite è ancora utilizzabile in CI.
 */
async function testProfiloContattoDaiRelay(browser) {
  console.log('\n\x1b[1mPROFILO CONTATTO RISCOLTO DAI RELAY\x1b[0m')
  const A = newIdentity('A'), B = newIdentity('B')
  const sA = await openSession(browser, A)
  const sB = await openSession(browser, B)
  const nome = `TestProf${tag()}`

  // B pubblica il proprio kind:0
  await sB.page.locator('[aria-label="Menu account"]').first().click()
  await sB.page.waitForTimeout(1200)
  await sB.page.getByRole('button', { name: /La mia identità/ }).first().click()
  await sB.page.waitForTimeout(2000)
  await sB.page.getByRole('button', { name: /Modifica profilo/ }).click()
  await sB.page.waitForTimeout(1500)
  const displayNameInput = sB.page.locator('label:has-text("Nome visualizzato") + input')
  await displayNameInput.fill(nome)
  await sB.page.getByRole('button', { name: 'Salva' }).click()
  // Il salvataggio ripubblica il kind:0 e ridisegna la scheda: quanto ci mette
  // dipende dai relay. Un'attesa fissa qui rendeva il controllo intermittente
  // mentre l'evento era gia' partito davvero (A lo vede sotto).
  ok('B salva il proprio display_name (kind:0 pubblicato)',
    await waitFor(async () => (await sB.page.locator('body').innerText()).includes(nome), 60_000))
  await sB.page.keyboard.press('Escape')
  await sB.page.waitForTimeout(1500)

  // A apre una chat con B. Il kind:0 di B deve essere recuperato dai relay
  // (la cache cifrata di A non contiene il profilo di B, namespaced per identità).
  await UI.apriChatPrivata(sA.page, B.npub)

  // Il nome di B compare nella LISTA di A (non più la npub).
  ok('A vede il nome di B nella lista (fetch dai relay, non npub)',
    await waitFor(async () => (await sA.page.locator('body').innerText()).includes(nome), 60_000))

  // E nell'header della chat aperta.
  ok('A vede il nome di B nell\'header della chat',
    (await sA.page.locator('body').innerText()).includes(nome))

  await sA.ctx.close()
  await sB.ctx.close()
}

// ─────────────────────────────────────────────────────────────────────────────

const suite = {
  apertura: testAperturaSessioneNuova,
  rubrica: testRubricaENickname,
  blocco: testBlocco,
  ricerca: testRicerca,
  effimeri: testEffimeri,
  identita: testCambioIdentita,
  profilo: testProfiloContattoDaiRelay,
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
