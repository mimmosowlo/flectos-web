// Verifica DAL VIVO che un errore dell'API arrivi tradotto a schermo.
//
// Le tre parti che devono incontrarsi, e che nessun test unitario può unire:
//
//   1. il SERVER vero risponde `{ error: <CODICE> }` — nessuna frase, nessun
//      campo `message`;
//   2. il CLIENT vero legge quella risposta con `erroreHttpApi`;
//   3. il DIZIONARIO vero rende la frase, nella lingua dell'utente.
//
// L'errore usato è `NIP05_NAME_TAKEN`, ed è scelto perché è raggiungibile senza
// stubbare niente: il controllo di disponibilità del client interroga
// `/.well-known/nostr.json`, che riporta solo le entry ATTIVE. Una prenotazione
// `pending` di un'altra pubkey non compare lì — è documentato nel codice — ma il
// server la rifiuta con 409. Quindi il nome risulta libero in pagina e l'errore
// arriva dal server, che è esattamente il percorso che si vuole verificare.
//
// COME RIPRODURLO. Servono un server vero e una riga seminata, perché il caso da
// verificare è un 409 che il server produce e il client non può prevedere.
//
//   1. un `wrangler.toml` con il binding D1. Non si committa — la root è in
//      `.gitignore` apposta, e il modello versionato è `wrangler.example.toml`
//      — quindi si può tenere lì fra una sessione e l'altra. Poi:
//        npx wrangler d1 migrations apply flectos-nip05 --local
//   2. la prenotazione `pending` di un'ALTRA pubkey, sul nome del test:
//        INSERT INTO names (name, pubkey_hex, status, tier, created_at,
//                           updated_at, reserved_until, invoice_id)
//        VALUES ('verifica6b', '<64 a>', 'pending', '1y', <now>, <now>,
//                <now+3600>, 'stub_seed');
//      Deve essere `pending` e non `active`: il controllo di disponibilità del
//      client interroga `/.well-known/nostr.json`, che riporta solo le ATTIVE,
//      quindi il nome risulta libero in pagina — ed è proprio il percorso che si
//      vuole verificare, perché il rifiuto arriva dal server.
//   3. npm run build
//      npx wrangler pages dev dist --port 8795
//   4. BASE=http://localhost:8795 node e2e/errori-api.mjs
//
// In una sandbox con la home in sola lettura, wrangler ha bisogno di
// `XDG_CONFIG_HOME` puntato dentro il workspace, altrimenti non riesce a
// scrivere il proprio registro.
import { mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BASE, launch, newIdentity, ok, info, summary } from './harness.mjs'

/** Il nome seminato come prenotazione `pending` di un'altra pubkey. */
const NOME_SEMINATO = 'verifica6b'

/**
 * Il valore di una voce del dizionario inglese.
 *
 * Letto dal file e non scritto qui: se il test ricopiasse la frase, verificherebbe
 * di saper copiare una stringa. Così invece verifica che la frase a schermo sia
 * QUELLA del dizionario, e resta valido anche quando la traduzione cambia.
 */
function voce(locale, chiave) {
  const sorgente = readFileSync(`src/i18n/locales/${locale}.ts`, 'utf8')
  const m = new RegExp(`^  '${chiave.replace(/\./g, '\\.')}':\\s*'([^']*)',$`, 'm').exec(sorgente)
  if (!m) throw new Error(`voce non trovata in ${locale}: ${chiave}`)
  return m[1]
}

const voceEn = (chiave) => voce('en', chiave)
const voceIt = (chiave) => voce('it', chiave)

const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url))
mkdirSync(SHOTS, { recursive: true })

const browser = await launch()
const identity = newIdentity('errori-api')

// Accesso in inglese, senza `openSession`: l'harness seleziona i controlli per
// nome ITALIANO («Chiave», «Accedi»), e qui la lingua è seminata in inglese —
// apposta, perché è la lingua nuova e quella che si vuole verificare. Gli
// etichetti si leggono dal dizionario, il campo nsec per id (`#login-nsec`):
// strutturale, quindi indipendente dalla lingua.
const ctx = await browser.newContext({ locale: 'en-US' })
await ctx.addInitScript(() => {
  localStorage.setItem('nostr-locale', JSON.stringify({ state: { locale: 'en', isManual: true }, version: 0 }))
})
const page = await ctx.newPage()
const errori = []
/**
 * Il rumore di relay non è un errore dell'app.
 *
 * Un'identità appena generata non ha relay configurati, e l'AUTH dei relay
 * pubblici fallisce con «relay needs serviceUrl to be configured before AUTH can
 * work». È lo stesso pattern che `main.tsx` filtra già prima di mostrare la
 * schermata d'errore (`isRelayAuthNoise`): riusare QUELLA definizione, invece di
 * inventarne una nuova qui, evita che le due divergano.
 */
const RUMORE_RELAY = /serviceUrl|before AUTH can work|no challenge was received|can't perform auth|auth timed out|auth-required|firma AUTH/i
page.on('pageerror', (e) => {
  const testo = String(e)
  if (!RUMORE_RELAY.test(testo)) errori.push(testo)
})

await page.goto(`${BASE}/#/login`, { waitUntil: 'networkidle', timeout: 60000 })
// `exact` necessario: «Key» è contenuto in «Sign in with a passkey».
await page.getByRole('button', { name: voceEn('auth.tab.import'), exact: true }).click()
await page.locator('#login-nsec').fill(identity.nsec)
// Anche qui `exact`: «Sign in» è contenuto in «Sign in with a passkey».
await page.getByRole('button', { name: voceEn('auth.import.submit'), exact: true }).click()
await page.waitForTimeout(4000)
const s = { page, errors: errori }

console.log('\n─ Un errore reale dell’API, tradotto a schermo')

await s.page.goto(`${BASE}/#/nip05`, { waitUntil: 'networkidle', timeout: 60000 })
await s.page.waitForTimeout(1200)

// Quello che il server risponderà davvero, registrato mentre accade.
let risposta = null
s.page.on('response', async (r) => {
  if (r.url().includes('/api/nip05/reserve')) {
    risposta = { stato: r.status(), corpo: await r.json().catch(() => null) }
  }
})

const campo = s.page.locator('input[autocapitalize="none"]')
await campo.waitFor({ state: 'visible', timeout: 20000 })
await campo.fill(NOME_SEMINATO)
// La disponibilità la decide il server: si aspetta che il campo la riporti.
await s.page.waitForTimeout(1500)

const primaDelClick = await s.page.locator('body').innerText()
info(`disponibilità in pagina: ${/free|available/i.test(primaDelClick) ? 'libero' : 'da controllare'}`)

await s.page.getByRole('button', { name: voceEn('nip05.action.reserve') }).click()
await s.page.waitForTimeout(2500)

// ── 1. Il server ha risposto con un CODICE ─────────────────────────────────
ok('il client ha chiamato davvero /api/nip05/reserve', risposta !== null)
ok('lo stato è 409', risposta?.stato === 409, `stato=${risposta?.stato}`)
ok(
  'il corpo porta `error: NIP05_NAME_TAKEN`',
  risposta?.corpo?.error === 'NIP05_NAME_TAKEN',
  JSON.stringify(risposta?.corpo),
)
ok(
  'il corpo NON porta più il campo `message`',
  risposta?.corpo?.message === undefined,
  JSON.stringify(risposta?.corpo),
)

// ── 2. Il client l'ha reso nella lingua dell'utente ────────────────────────
const atteso = voceEn('api.NIP05_NAME_TAKEN')
const schermo = await s.page.locator('body').innerText()

ok('la frase tradotta è a schermo', schermo.includes(atteso), `atteso: «${atteso}»`)

// ── 1b. Il segnaposto della pagina è sostituito ────────────────────────────
// Il difetto trovato proprio qui: la frase sotto il titolo rendeva
// `@{domain}` letterale, perché `<Trans>` non riceveva `vars`. Visibile solo
// da autenticato, e solo in una lingua che non è quella di chi sviluppa — per
// questo la verifica dal vivo lo ha preso, e i test no.
ok(
  'il dominio nel sottotitolo è sostituito, non lasciato come {domain}',
  schermo.includes('@flectos.com') && !schermo.includes('{domain}'),
  schermo.includes('{domain}') ? 'a schermo c’è ancora {domain}' : 'ok',
)
ok('il codice grezzo NON è a schermo', !schermo.includes('NIP05_NAME_TAKEN'))
// Il difetto che il vecchio `err?.message || t('errors.http')` avrebbe prodotto:
// il campo `message` non esiste più, quindi ogni errore sarebbe diventato questo.
ok('non è il ripiego generico «Error 409»', !schermo.includes('Error 409'))
ok('nessuna chiave di dizionario a schermo', !schermo.includes('api.'))
await s.page.screenshot({ path: `${SHOTS}errore-api.png` })

// ── 3. Lo stesso codice, nell'altra lingua ────────────────────────────────
// Il server manda un CODICE, quindi la lingua la decide il client. Si verifica
// ripetendo l'errore DOPO il cambio di lingua, non guardando quello già a
// schermo: il messaggio vive nello stato del componente ed è la fotografia del
// momento in cui è successo, quindi non si ritraduce da solo. È una proprietà
// generale di come il progetto tiene gli errori (altrove conserva la CHIAVE
// invece della frase, e lì il problema non esiste) — qui la si documenta invece
// di nasconderla, e si verifica ciò che è garantito: la lingua ATTIVA.
await s.page.getByRole('button', { name: 'Italiano' }).click()
await s.page.waitForTimeout(800)

const attesoIt = voceIt('api.NIP05_NAME_TAKEN')

// L'etichetta del pulsante è cambiata con la lingua: si rilegge dal dizionario.
await s.page.getByRole('button', { name: voceIt('nip05.action.reserve') }).click()
await s.page.waitForTimeout(2500)
const schermoIt = await s.page.locator('body').innerText()

ok('in italiano lo stesso errore cambia frase', !!attesoIt && schermoIt.includes(attesoIt), `atteso: «${attesoIt}»`)
ok('e la frase inglese non è più a schermo', !schermoIt.includes(atteso))
ok('il codice grezzo non è a schermo nemmeno in italiano', !schermoIt.includes('NIP05_NAME_TAKEN'))

await browser.close()
process.exit(summary() ? 0 : 1)
