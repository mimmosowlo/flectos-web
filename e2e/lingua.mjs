// Verifica della lingua: rilevamento dal browser e selettore in Impostazioni.
//
// Le reti automatiche (test dei dizionari, test del motore, test anti-regressione)
// dimostrano che il CODICE è coerente. Non dimostrano che l'utente veda la cosa
// giusta: che un browser italiano apra in italiano, che il selettore cambi la
// lingua senza ricaricare, e che la scelta resti dopo un reload. Serve un browser
// vero, e questo è quel controllo.
//
// Uso: BASE=http://localhost:4173 node e2e/lingua.mjs

import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BASE, launch, newIdentity, ok, info, openSession, summary } from './harness.mjs'

// Playwright non crea le cartelle: senza questo la prima esecuzione muore su
// ENOENT al primo screenshot, dopo aver già fatto tutto il lavoro.
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url))
mkdirSync(SHOTS, { recursive: true })

/**
 * Il rumore di AUTH dei relay, già classificato come tale da `main.tsx`
 * (`isRelayAuthNoise`). Un controllo «nessuna eccezione JavaScript» che non lo
 * filtra è più severo dell'app su un errore che l'app ignora di proposito, e
 * diventa rosso o verde a seconda di come rispondono i relay in quel momento:
 * il difetto peggiore per un test.
 */
const RUMORE_RELAY =
  /serviceUrl|before AUTH can work|no challenge was received|auth timed out|auth-required/i

/** Le eccezioni che contano: il rumore di rete noto non è un difetto del codice. */
const eccezioniVere = (tutte) => tutte.filter((e) => !RUMORE_RELAY.test(String(e)))

const browser = await launch()

// ── 1. Rilevamento dalla lingua del browser ─────────────────────────────────
// `lang` sull'elemento radice è la prova: lo scrive il localeStore, quindi se è
// giusto allora rilevamento, store e effetto sul DOM funzionano tutti e tre.
console.log('\n─ Rilevamento dalla lingua del browser')

async function langConBrowser(locale, languages) {
  const ctx = await browser.newContext({ locale })
  // `newContext({ locale })` imposta una lingua sola. Per provare il caso che
  // conta — una lista di preferenze con lingue che non serviamo in mezzo —
  // `navigator.languages` va sovrascritto a mano.
  if (languages) {
    await ctx.addInitScript((l) => {
      Object.defineProperty(navigator, 'languages', { get: () => l })
    }, languages)
  }
  const page = await ctx.newPage()
  await page.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
  const lang = await page.evaluate(() => document.documentElement.lang)
  const visto = await page.evaluate(() => navigator.languages)
  const salvato = await page.evaluate(() => localStorage.getItem('nostr-locale'))
  await ctx.close()
  return { lang, salvato, visto }
}

const it = await langConBrowser('it-IT')
ok('browser italiano → italiano', it.lang === 'it', `lang=${it.lang}`)
info(`niente scelta salvata alla prima visita: ${it.salvato === null ? 'sì' : it.salvato}`)

const de = await langConBrowser('de-DE')
ok('browser tedesco → inglese (ripiego)', de.lang === 'en', `lang=${de.lang}`)

const en = await langConBrowser('en-US')
ok('browser inglese → inglese', en.lang === 'en', `lang=${en.lang}`)

/**
 * Il caso che sbagliano quasi tutti, e il motivo per cui `detectLocale` scorre
 * tutta la lista invece di guardare `languages[0]`: un browser configurato
 * `['de-DE', 'it-IT', 'en-US']` deve vedere italiano. Guardando solo la prima
 * voce finirebbe in inglese, cioè la lingua sbagliata per la sua seconda scelta.
 */
const misto = await langConBrowser('de-DE', ['de-DE', 'it-IT', 'en-US'])
ok(
  'lingue [de, it, en] → italiano (non inglese)',
  misto.lang === 'it',
  `lang=${misto.lang}, languages=${JSON.stringify(misto.visto)}`,
)

const soloNonSupportate = await langConBrowser('ja-JP', ['ja-JP', 'ko-KR'])
ok(
  'nessuna lingua supportata → inglese',
  soloNonSupportate.lang === 'en',
  `lang=${soloNonSupportate.lang}`,
)

// ── 2. Il selettore in Impostazioni ─────────────────────────────────────────
console.log('\n─ Selettore in Impostazioni')

const identity = newIdentity('lingua')
// Lingua seminata: questa sezione seleziona i controlli per nome italiano
// («Menu account», «Impostazioni», tab «Info»), e senza seminarla dipenderebbe
// dalla lingua del sistema che esegue i test.
const s = await openSession(browser, identity, { locale: 'it' })

// Nessuna assunzione sulla lingua di partenza: `openSession` non dichiara una
// lingua, quindi Chromium usa quella del sistema. Su una macchina italiana
// l'app parte in italiano, ed è il comportamento corretto — un test che
// pretendesse l'inglese fallirebbe per il motivo sbagliato. L'unica cosa da
// verificare qui è che la lingua applicata sia una di quelle servite.
const langIniziale = await s.page.evaluate(() => document.documentElement.lang)
ok('la lingua applicata è una di quelle servite', ['en', 'it'].includes(langIniziale), `lang=${langIniziale}`)

// Gli errori di rete non sono errori dell'app: i relay non rispondono da qui, e
// in `vite preview` qualche asset opzionale può mancare. Conta se il
// cambiamento di lingua produce un'ECCEZIONE JavaScript.
const eccezioni = []
s.page.on('pageerror', (e) => eccezioni.push(String(e)))

await s.page.getByRole('button', { name: 'Menu account' }).click()
await s.page.getByRole('button', { name: 'Impostazioni' }).click()
await s.page.waitForTimeout(500)
await s.page.getByRole('tab', { name: 'Info' }).click()
await s.page.waitForTimeout(500)

ok(
  'le due lingue sono offerte con l’endonimo',
  (await s.page.getByRole('radio', { name: 'English' }).count()) === 1 &&
    (await s.page.getByRole('radio', { name: 'Italiano' }).count()) === 1,
)

/** Lo stato osservabile dopo un cambio di lingua. */
const stato = async () => {
  const d = await s.page.evaluate(() => ({
    lang: document.documentElement.lang,
    salvato: localStorage.getItem('nostr-locale'),
    titolo: document.querySelector('section h3')?.textContent ?? '',
  }))
  return d
}

// ── Inglese ─────────────────────────────────────────────────────────────────
await s.page.getByRole('radio', { name: 'English' }).check({ force: true })
await s.page.waitForTimeout(400)

const inInglese = await stato()
ok('inglese: `lang` diventa "en"', inInglese.lang === 'en', `lang=${inInglese.lang}`)
ok('inglese: senza ricaricare la pagina', s.page.url().includes('#/'), `url=${s.page.url()}`)
ok(
  'inglese: la sezione si intitola "Language"',
  await s.page.getByText('Language', { exact: true }).first().isVisible(),
)
ok(
  'inglese: il sottotitolo è tradotto',
  await s.page.getByText('Your choice is saved on this device', { exact: false }).first().isVisible(),
)
ok(
  'inglese: la scelta è salvata',
  !!inInglese.salvato && inInglese.salvato.includes('"locale":"en"'),
  `salvato=${inInglese.salvato}`,
)
await s.page.screenshot({ path: `${SHOTS}lingua-en.png` })

// ── Italiano ────────────────────────────────────────────────────────────────
await s.page.getByRole('radio', { name: 'Italiano' }).check({ force: true })
await s.page.waitForTimeout(400)

const inItaliano = await stato()
ok('italiano: `lang` diventa "it"', inItaliano.lang === 'it', `lang=${inItaliano.lang}`)
ok(
  'italiano: la sezione si intitola "Lingua"',
  await s.page.getByText('Lingua', { exact: true }).first().isVisible(),
)
ok(
  'italiano: il sottotitolo è tradotto',
  await s.page.getByText('La scelta resta su questo dispositivo', { exact: false }).first().isVisible(),
)
ok(
  'italiano: la scelta è salvata',
  !!inItaliano.salvato && inItaliano.salvato.includes('"locale":"it"'),
  `salvato=${inItaliano.salvato}`,
)
await s.page.screenshot({ path: `${SHOTS}lingua-it.png` })

// ── 3. La scelta manuale batte il rilevamento ───────────────────────────────
// Il punto delicato: `isManual` deve impedire che una lingua del browser
// diversa sovrascriva la scelta dell'utente. È il difetto che si vede solo
// dopo, quando qualcuno cambia la lingua del sistema e l'app si riscrive da sola.
await s.page.evaluate(() => window.dispatchEvent(new Event('languagechange')))
await s.page.waitForTimeout(400)
ok(
  'un cambio di lingua del browser non sovrascrive la scelta',
  (await s.page.evaluate(() => document.documentElement.lang)) === 'it',
)

// ── 4. Si torna indietro ────────────────────────────────────────────────────
await s.page.getByRole('radio', { name: 'English' }).check({ force: true })
await s.page.waitForTimeout(400)
ok('si può tornare all’inglese', (await stato()).lang === 'en')

ok('nessuna eccezione JavaScript', eccezioni.length === 0, eccezioni.slice(0, 2).join(' | '))

// ── 5. La landing pubblica ──────────────────────────────────────────────────
// Non serve autenticarsi: è la prima pagina che vede chiunque arrivi.
console.log('\n─ Landing pubblica')

const ctxIt = await browser.newContext({ locale: 'it-IT' })
const landing = await ctxIt.newPage()
const erroriLanding = []
landing.on('pageerror', (e) => erroriLanding.push(String(e)))
await landing.goto(`${BASE}/#/`, { waitUntil: 'networkidle', timeout: 60000 })
await landing.waitForTimeout(800)

ok('browser italiano: la landing è in italiano', await landing.getByText('Parla libero.').isVisible())
ok(
  'il selettore è raggiungibile da chi non è autenticato',
  await landing.getByRole('group', { name: 'Lingua dell’interfaccia' }).isVisible(),
)
// Con un browser italiano la lingua rilevata E quella attiva coincidono:
// non c'è niente da suggerire, quindi l'avviso non compare.
ok('nessun avviso quando la lingua coincide', (await landing.getByRole('status').count()) === 0)

await landing.getByRole('button', { name: 'English' }).click()
await landing.waitForTimeout(500)

ok('cambiando lingua la landing diventa inglese', await landing.getByText('Speak freely.').isVisible())
ok(
  'l’italiano non è più a schermo',
  !(await landing.getByText('Parla libero.').isVisible().catch(() => false)),
)
ok(
  '`lang` segue la lingua scelta',
  (await landing.evaluate(() => document.documentElement.lang)) === 'en',
)

/**
 * Il controllo che vale più di tutti per il testo inline.
 *
 * `[[NIP-17]]` è il marcatore che `Trans` trasforma in un elemento. Se la
 * traduzione dimenticasse una quadra, a schermo comparirebbe `[[NIP-17]]` in
 * mezzo alla frase: un difetto che nessun test sui dizionari vede, perché la
 * chiave esiste ed è lunga giusta.
 */
const testoLanding = await landing.locator('body').innerText()
ok('nessun marcatore [[ rimasto a schermo', !testoLanding.includes('[['), testoLanding.slice(0, 120))
ok('i nomi dei NIP sono resi come elementi', testoLanding.includes('NIP-17'))

await landing.screenshot({ path: `${SHOTS}landing-en.png`, fullPage: false })
ok('nessuna eccezione JavaScript sulla landing', erroriLanding.length === 0, erroriLanding.slice(0, 2).join(' | '))
await ctxIt.close()

// ── 6. Le pagine legali ─────────────────────────────────────────────────────
console.log('\n─ Pagine legali')

const ctxLeg = await browser.newContext({ locale: 'it-IT' })
const legale = await ctxLeg.newPage()
const erroriLegali = []
legale.on('pageerror', (e) => erroriLegali.push(String(e)))

// Il secondo elemento è il TITOLO della pagina, non l'etichetta di navigazione:
// la privacy si intitola «Informativa sulla privacy» e la sicurezza «Segnalare
// una vulnerabilità». Un test che cerca «Privacy» e «Sicurezza» fallirebbe
// trovandoli nella barra di navigazione, cioè per il motivo sbagliato.
for (const [rotta, attesoIt] of [
  ['privacy', 'Informativa sulla privacy'],
  ['terms', 'Termini'],
  ['security', 'Segnalare una vulnerabilità'],
]) {
  await legale.goto(`${BASE}/#/${rotta}`, { waitUntil: 'networkidle', timeout: 60000 })
  await legale.waitForTimeout(400)
  const testo = await legale.locator('body').innerText()
  ok(`${rotta}: si apre in italiano`, testo.includes(attesoIt), testo.slice(0, 80))
  // La clausola che il glossario richiede: senza, l'inglese sembrerebbe
  // vincolante quanto l'italiano su un testo che è ancora una bozza.
  ok(`${rotta}: c'è la clausola di prevalenza dell'italiano`, /fa fede la versione italiana/i.test(testo))
  ok(`${rotta}: nessun marcatore [[ a schermo`, !testo.includes('[['))
  ok(
    `${rotta}: nessun segnaposto {…} non sostituito`,
    !/\{[a-zA-Z_]+\}/.test(testo),
    (testo.match(/\{[a-zA-Z_]+\}/) ?? []).join(' '),
  )
}

// Il selettore deve esserci anche qui: sono pagine pubbliche, e chi non capisce
// la lingua attiva deve poter cambiare senza tornare alla home.
await legale.goto(`${BASE}/#/privacy`, { waitUntil: 'networkidle', timeout: 60000 })
await legale.waitForTimeout(400)
ok(
  'il selettore è presente anche sulle pagine legali',
  await legale.getByRole('group', { name: 'Lingua dell’interfaccia' }).isVisible(),
)

await legale.getByRole('button', { name: 'English' }).click()
await legale.waitForTimeout(500)
const testoEn = await legale.locator('body').innerText()
ok('la privacy passa all’inglese', /the Italian version prevails/i.test(testoEn), testoEn.slice(0, 80))
ok('nessun marcatore [[ nella versione inglese', !testoEn.includes('[['))
ok(
  'nessun segnaposto non sostituito nella versione inglese',
  !/\{[a-zA-Z_]+\}/.test(testoEn),
  (testoEn.match(/\{[a-zA-Z_]+\}/) ?? []).join(' '),
)
await legale.screenshot({ path: `${SHOTS}privacy-en.png` })
ok('nessuna eccezione JavaScript sulle pagine legali', erroriLegali.length === 0, erroriLegali.slice(0, 2).join(' | '))
await ctxLeg.close()

// ── 7. Le altre route pubbliche ─────────────────────────────────────────────
// NIP-05, invito ai gruppi e condivisione di un file. Le ultime due, senza
// parametri validi, mostrano uno STATO D'ERRORE: è testo utente a tutti gli
// effetti, ed è quello che si dimentica più facilmente.
console.log('\n─ Altre route pubbliche')

const ctxPub = await browser.newContext({ locale: 'it-IT' })
const pub = await ctxPub.newPage()
const erroriPub = []
pub.on('pageerror', (e) => erroriPub.push(String(e)))

const senzaResidui = (testo) => !testo.includes('[[') && !/\{[a-zA-Z_]+\}/.test(testo)

for (const [rotta, nota] of [
  ['/nip05', 'registrazione NIP-05'],
  ['/group/join', 'invito a un gruppo senza parametri'],
  ['/s/troppo-corta', 'condivisione con chiave non valida'],
]) {
  await pub.goto(`${BASE}/#${rotta}`, { waitUntil: 'networkidle', timeout: 60000 })
  await pub.waitForTimeout(600)
  const testo = await pub.locator('body').innerText()
  ok(`${nota}: si apre`, testo.trim().length > 20, testo.slice(0, 60))
  ok(`${nota}: nessun marcatore o segnaposto a schermo`, senzaResidui(testo), testo.slice(0, 120))
  ok(
    `${nota}: il selettore di lingua c'è`,
    await pub.getByRole('group', { name: 'Lingua dell’interfaccia' }).isVisible(),
  )
}

// Su /nip05 la pagina ha contenuto vero: si controlla il passaggio di lingua.
await pub.goto(`${BASE}/#/nip05`, { waitUntil: 'networkidle', timeout: 60000 })
await pub.waitForTimeout(600)
const nip05It = await pub.locator('body').innerText()
await pub.getByRole('button', { name: 'English' }).click()
await pub.waitForTimeout(600)
const nip05En = await pub.locator('body').innerText()
ok('la pagina NIP-05 cambia lingua', nip05It !== nip05En, `it=${nip05It.slice(0, 40)}`)
ok('nessun residuo dopo il cambio', senzaResidui(nip05En))
ok(
  'il linguaggio tecnico resta invariato fra le due lingue',
  nip05It.includes('NIP-05') && nip05En.includes('NIP-05'),
)
await pub.screenshot({ path: `${SHOTS}nip05-en.png` })
ok('nessuna eccezione JavaScript', erroriPub.length === 0, erroriPub.slice(0, 2).join(' | '))
await ctxPub.close()

// ── 8. I prefissi di lingua ─────────────────────────────────────────────────
// Questa sezione ha senso solo contro un server che esegue le Pages Functions
// (`wrangler pages dev`): su `vite preview` i prefissi non esistono e l'HTML
// arriva sempre in inglese.
//
// La proprietà che si verifica è delicata e vale da sola tutto lo step: il
// PERCORSO decide la lingua della pagina, la PREFERENZA resta dell'utente, e le
// due cose non si scrivono a vicenda.
console.log('\n─ Prefissi di lingua')

const ctxIt2 = await browser.newContext({ locale: 'it-IT' })
const suIt = await ctxIt2.newPage()
const erroriPrefissi = []
suIt.on('pageerror', (e) => erroriPrefissi.push(String(e)))

// Browser ITALIANO su `/en/`: vince il percorso. È il caso che distingue un
// sito multilingua vero da uno che si limita a seguire il browser.
await suIt.goto(`${BASE}/en/`, { waitUntil: 'networkidle', timeout: 60000 })
await suIt.waitForTimeout(900)
ok('browser italiano su /en/: la pagina è inglese', await suIt.getByText('Speak freely.').isVisible())
ok('lang segue il percorso', (await suIt.evaluate(() => document.documentElement.lang)) === 'en')
ok(
  'l’avviso «disponibile in italiano» compare',
  await suIt.getByRole('status').isVisible(),
)
const testoAvviso = await suIt.getByRole('status').innerText()
ok('l’avviso è nella lingua della pagina', testoAvviso.includes('available in Italiano'), testoAvviso)

// Il pulsante dell'avviso deve portare al percorso italiano, non solo cambiare
// una preferenza che su questa pagina non avrebbe effetto.
await suIt.getByRole('button', { name: 'Switch to Italiano' }).click()
await suIt.waitForLoadState('networkidle').catch(() => {})
await suIt.waitForTimeout(1200)
ok('l’avviso porta a /it/', new URL(suIt.url()).pathname === '/it/', suIt.url())
ok('e la pagina è in italiano', await suIt.getByText('Parla libero.').isVisible())
ok('lang = it', (await suIt.evaluate(() => document.documentElement.lang)) === 'it')

// Il selettore, da `/it/`, deve tornare alla RADICE inglese e non a `/en/`:
// `/` è l'URL canonico della versione inglese (lo dichiara index.html).
await suIt.getByRole('button', { name: 'English' }).click()
await suIt.waitForLoadState('networkidle').catch(() => {})
await suIt.waitForTimeout(1200)
ok('il selettore porta a / (canonical inglese)', new URL(suIt.url()).pathname === '/', suIt.url())
ok('e la pagina è inglese', await suIt.getByText('Speak freely.').isVisible())
const salvataDopo = await suIt.evaluate(() => localStorage.getItem('nostr-locale'))
ok('la scelta esplicita è salvata come preferenza', !!salvataDopo && salvataDopo.includes('"locale":"en"'), salvataDopo)
await ctxIt2.close()

/**
 * La garanzia opposta, e la più facile da rompere: il PERCORSO non deve
 * scrivere nella preferenza.
 *
 * Se lo facesse, un utente che ha scelto italiano in Impostazioni e apre una
 * volta `/en/` (per esempio da un risultato di ricerca) si ritroverebbe l'app
 * in inglese per sempre, senza averlo mai chiesto e senza capire perché. Il
 * difetto si manifesterebbe lontano dalla causa, dentro la chat.
 */
const ctxEn2 = await browser.newContext({ locale: 'en-US' })
const suEn = await ctxEn2.newPage()
// Preferenza italiana seminata PRIMA che l'app parta, come fa l'harness e2e.
await suEn.addInitScript(() => {
  localStorage.setItem('nostr-locale', JSON.stringify({ state: { locale: 'it', isManual: true }, version: 0 }))
})
await suEn.goto(`${BASE}/en/`, { waitUntil: 'networkidle', timeout: 60000 })
await suEn.waitForTimeout(900)
ok('la pagina segue il percorso (inglese)', await suEn.getByText('Speak freely.').isVisible())
const preferenzaIntatta = await suEn.evaluate(() => localStorage.getItem('nostr-locale'))
ok(
  'la preferenza salvata NON è stata toccata dal percorso',
  !!preferenzaIntatta && preferenzaIntatta.includes('"locale":"it"'),
  preferenzaIntatta,
)
// E uscendo dal prefisso, la preferenza torna a valere: è la prova che le due
// cose sono davvero separate, non solo che una non è stata scritta.
await suEn.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 60000 })
await suEn.waitForTimeout(900)
ok('fuori dal prefisso torna la preferenza italiana', await suEn.getByText('Parla libero.').isVisible())
ok('nessuna eccezione JavaScript sui prefissi', erroriPrefissi.length === 0, erroriPrefissi.slice(0, 2).join(' | '))
await ctxEn2.close()

// ── 9. Il pannello Impostazioni tradotto ────────────────────────────────────
console.log('\n─ Impostazioni in inglese')

const ctxImp = await browser.newContext({ locale: 'it-IT' })
const imp = await ctxImp.newPage()
const erroriImp = []
imp.on('pageerror', (e) => erroriImp.push(String(e)))
await imp.addInitScript(() => {
  localStorage.setItem('nostr-locale', JSON.stringify({ state: { locale: 'it', isManual: true }, version: 0 }))
})

const idImp = newIdentity('impostazioni')
await imp.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
await imp.getByRole('button', { name: 'Chiave' }).click()
await imp.locator('input[placeholder="nsec1..."]').fill(idImp.nsec)
await imp.getByRole('button', { name: 'Accedi' }).click()
await imp.waitForTimeout(4000)

await imp.getByRole('button', { name: 'Menu account' }).click()
await imp.getByRole('button', { name: 'Impostazioni' }).click()
await imp.waitForTimeout(500)

// In italiano le tab sono quelle di sempre.
const tabIt = await imp.getByRole('tab').allInnerTexts()
ok('tab in italiano', tabIt.join(',') === 'Privacy,Chiamate,Rete,Spazio,Info', tabIt.join(','))

await imp.getByRole('tab', { name: 'Info' }).click()
await imp.waitForTimeout(400)
await imp.getByRole('radio', { name: 'English' }).check({ force: true })
await imp.waitForTimeout(500)

const tabEn = await imp.getByRole('tab').allInnerTexts()
ok(
  'tab in inglese, secondo il glossario',
  tabEn.join(',') === 'Privacy,Calls,Network,Storage,About',
  tabEn.join(','),
)

const pannelloEn = await imp.locator('[role=dialog]').innerText()
ok('nessun marcatore o segnaposto a schermo', !pannelloEn.includes('[[') && !/\{[a-zA-Z_]+\}/.test(pannelloEn))
// Confronto case-insensitive: `innerText` restituisce il testo RENDERIZZATO, e
// il titolo della sezione ha `text-transform: uppercase` — quindi vale
// «LANGUAGE», non «Language». Un `includes('Language')` fallirebbe trovando la
// stringa giusta.
ok(
  'la sezione lingua è tradotta',
  /language/i.test(pannelloEn) && /your choice is saved/i.test(pannelloEn),
  pannelloEn.slice(0, 90),
)

// Il testo delle sezioni, non solo le tab.
await imp.getByRole('tab', { name: 'Privacy' }).click()
await imp.waitForTimeout(500)
const privacyEn = await imp.locator('[role=dialog]').innerText()
ok('la tab Privacy ha contenuto tradotto', /expose|exposes|privacy/i.test(privacyEn), privacyEn.slice(0, 90))
ok(
  'nessun residuo italiano evidente nelle Impostazioni',
  !/\b(impostazioni|notifiche|salva|chiudi|elimina|nessun|cartella)\b/i.test(privacyEn),
  (privacyEn.match(/\b(impostazioni|notifiche|salva|chiudi|elimina|nessun|cartella)\b/i) ?? []).join(' '),
)
await imp.screenshot({ path: `${SHOTS}impostazioni-en.png` })

await imp.getByRole('tab', { name: 'Calls' }).click()
await imp.waitForTimeout(400)
const callsEn = await imp.locator('[role=dialog]').innerText()
ok('la tab Calls è tradotta', callsEn.length > 100 && !/chiamat/i.test(callsEn), callsEn.slice(0, 90))

ok(
  'nessuna eccezione JavaScript',
  eccezioniVere(erroriImp).length === 0,
  eccezioniVere(erroriImp).slice(0, 2).join(' | '),
)
await ctxImp.close()

// ── 10. La schermata di accesso tradotta ────────────────────────────────────
// È l'ultima pagina pubblica: chi arriva qui non è ancora entrato, e se non
// capisce la lingua non ha un pannello Impostazioni in cui rimediare.
console.log('\n─ Accesso in inglese')

const ctxLog = await browser.newContext({ locale: 'en-US' })
const log = await ctxLog.newPage()
const erroriLog = []
log.on('pageerror', (e) => erroriLog.push(String(e)))
await log.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
await log.waitForTimeout(700)

ok('parte in inglese con browser inglese', await log.getByText(/sign in|get started/i).first().isVisible())
ok(
  'il selettore è raggiungibile prima del login',
  await log.getByRole('group', { name: 'Interface language' }).isVisible(),
)
const accessoEn = await log.locator('body').innerText()
ok('nessun marcatore o segnaposto a schermo', !accessoEn.includes('[[') && !/\{[a-zA-Z_]+\}/.test(accessoEn))
ok(
  'nessun residuo italiano evidente',
  !/\b(accedi|chiave|genera|nuova identità|mostra|nascondi|ripristina)\b/i.test(accessoEn),
  (accessoEn.match(/\b(accedi|chiave|genera|nuova identità|mostra|nascondi|ripristina)\b/i) ?? []).join(' '),
)
await log.screenshot({ path: `${SHOTS}accesso-en.png` })

// E il cambio lingua da qui deve funzionare: è l'unica via d'uscita per chi
// l'inglese non lo legge.
await log.getByRole('button', { name: 'Italiano' }).click()
await log.waitForTimeout(600)
const accessoIt = await log.locator('body').innerText()
ok('cambiando lingua la schermata diventa italiana', /accedi/i.test(accessoIt), accessoIt.slice(0, 80))
ok('nessuna eccezione JavaScript', erroriLog.length === 0, erroriLog.slice(0, 2).join(' | '))
await ctxLog.close()

// ── 11. La chat tradotta ────────────────────────────────────────────────────
// Gli stati VUOTI della chat bastano a verificare i tre file più grandi senza
// relay: la lista conversazioni, il pannello di destra e il campo di scrittura
// ci sono anche senza una sola conversazione.
console.log('\n─ Chat in inglese')

const ctxChat = await browser.newContext({ locale: 'it-IT' })
const chat = await ctxChat.newPage()
const erroriChat = []
chat.on('pageerror', (e) => erroriChat.push(String(e)))
await chat.addInitScript(() => {
  localStorage.setItem('nostr-locale', JSON.stringify({ state: { locale: 'it', isManual: true }, version: 0 }))
})

const idChat = newIdentity('chat')
await chat.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
await chat.getByRole('button', { name: 'Chiave' }).click()
await chat.locator('input[placeholder="nsec1..."]').fill(idChat.nsec)
await chat.getByRole('button', { name: 'Accedi' }).click()
await chat.waitForTimeout(4000)

// In italiano: i tre posti in cui vive il testo della chat.
ok('lista vuota in italiano', await chat.getByText('Nessuna conversazione', { exact: true }).first().isVisible())
ok('invito ad aprire una chat in italiano', await chat.getByText('Inizia una chat').isVisible())
ok('pannello destro in italiano', await chat.getByText('Nessuna conversazione aperta').isVisible())
// `MessageInput` non è montato senza una conversazione aperta: le sue
// stringhe restano garantite dal guardiano, non da qui.

// Il menu account: cinque voci, tutte tradotte.
await chat.getByRole('button', { name: 'Menu account' }).click()
await chat.waitForTimeout(300)
const menuIt = await chat.getByText('La mia identità').first().isVisible()
ok('menu account in italiano', menuIt)
await chat.getByRole('button', { name: 'Impostazioni' }).click()
await chat.waitForTimeout(500)
await chat.getByRole('tab', { name: 'Info' }).click()
await chat.waitForTimeout(400)
await chat.getByRole('radio', { name: 'English' }).check({ force: true })
await chat.waitForTimeout(600)
await chat.keyboard.press('Escape')
await chat.waitForTimeout(500)

ok('lista vuota in inglese', await chat.getByText('No conversations', { exact: true }).first().isVisible())
ok('invito ad aprire una chat in inglese', await chat.getByText('Start a chat').isVisible())
ok('pannello destro in inglese', await chat.getByText('No conversation open').isVisible())

await chat.getByRole('button', { name: 'Account menu' }).click()
await chat.waitForTimeout(400)
const vociEn = await chat.getByRole('menu').innerText().catch(async () => {
  // Il menu non ha role="menu": si legge il contenitore aperto dalla classe.
  return chat.locator('div.absolute.left-3.top-full').innerText()
})
ok('menu account in inglese', /My identity/.test(vociEn) && /Settings/.test(vociEn), vociEn.slice(0, 80))
ok('nessun residuo italiano nel menu', !/Impostazioni|Rubrica|La mia identità|Tema/.test(vociEn), vociEn.slice(0, 120))
await chat.screenshot({ path: `${SHOTS}chat-en.png` })

ok(
  'nessuna eccezione JavaScript nella chat',
  eccezioniVere(erroriChat).length === 0,
  eccezioniVere(erroriChat).slice(0, 2).join(' | '),
)
await ctxChat.close()

// ── 11. Un errore GIÀ a schermo cambia lingua con il resto ──────────────────
// Era l'ultima incoerenza del sito, e la più insidiosa: diversi componenti
// salvavano nello stato la FRASE TRADOTTA invece della chiave, quindi un
// messaggio già visibile restava nella lingua in cui era scattato. Si vede solo
// cambiando lingua MENTRE un errore è a schermo — cioè esattamente quando serve
// capirlo.
//
// L'innesco è la schermata di accesso: un nsec non valido produce un errore
// SENZA toccare la rete, e il selettore di lingua è sulla stessa schermata,
// quindi il componente non si smonta. Su una tab delle Impostazioni l'errore
// sparirebbe con la sezione, e il test proverebbe un'altra cosa.
console.log('\n─ Un messaggio a schermo segue la lingua')

const ctxMsg = await browser.newContext({ locale: 'en-US' })
const msgPage = await ctxMsg.newPage()
const erroriMsg = []
msgPage.on('pageerror', (e) => erroriMsg.push(String(e)))
// Lingua italiana seminata, browser inglese: così il cambio è voluto e non
// dipende dalla lingua della macchina che esegue i test.
await msgPage.addInitScript(() => {
  localStorage.setItem('nostr-locale', JSON.stringify({ state: { locale: 'it', isManual: true }, version: 0 }))
})
await msgPage.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
await msgPage.waitForTimeout(700)

await msgPage.getByRole('button', { name: 'Chiave' }).click()
await msgPage.locator('input[placeholder="nsec1..."]').fill('nsec1nonvalido')
await msgPage.getByRole('button', { name: 'Accedi' }).click()
await msgPage.waitForTimeout(500)

const conErroreIt = await msgPage.locator('body').innerText()
ok('l’errore compare in italiano', conErroreIt.includes('nsec non valido'), conErroreIt.slice(0, 80))
await msgPage.screenshot({ path: `${SHOTS}errore-it.png` })

// Nessuna nuova interazione: l'errore è lo STESSO, deve solo cambiare lingua.
await msgPage.getByRole('button', { name: 'English' }).click()
await msgPage.waitForTimeout(700)

const conErroreEn = await msgPage.locator('body').innerText()
ok(
  'lo stesso errore, già a schermo, passa all’inglese',
  conErroreEn.includes('Invalid nsec'),
  conErroreEn.slice(0, 140),
)
ok('la versione italiana non è più a schermo', !conErroreEn.includes('nsec non valido'))
ok('nessuna eccezione JavaScript', erroriMsg.length === 0, erroriMsg.slice(0, 2).join(' | '))
await ctxMsg.close()

await browser.close()
process.exit(summary() ? 0 : 1)

