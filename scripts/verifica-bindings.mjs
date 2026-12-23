// FL-67 — la produzione ha davvero i binding che il codice pretende?
//
// Il test `functions/__tests__/bindingsProduzione.test.ts` verifica che l'elenco
// combaci con il CODICE. Questo script verifica l'altra meta': che il progetto
// Pages di produzione abbia quei binding. Le due cose insieme chiudono il buco
// che l'audit chiamava «gestiti dalla dashboard, non verificabili dal repo»: la
// dashboard resta il posto dove si configurano, ma la domanda «manca qualcosa?»
// ha adesso una risposta meccanica.
//
// Uso:
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/verifica-bindings.mjs
//   (CF_PAGES_PROJECT per puntare a un progetto diverso da quello dell'elenco)
//
// Il token serve in LETTURA, con il permesso "Pages:Read" (e nient'altro). Non
// viene mai stampato, e non serve a deployare niente: questo script non cambia
// la produzione, la guarda.
//
// TRE ESITI, e la distinzione e' il punto:
//   0  verificato e combacia
//   1  DIVERGENZA: manca un binding richiesto, o l'API risponde male
//   2  NON ESEGUITO: mancano le credenziali, o la forma della risposta e' cambiata
//
// Il 2 non e' un verde: la CI lo tratta come rosso, perche' un controllo che non
// gira deve vedersi invece di sembrare un controllo che passa.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const qui = dirname(fileURLToPath(import.meta.url))
const elenco = JSON.parse(readFileSync(join(qui, '..', 'bindings-produzione.json'), 'utf8'))

const ESITO_OK = 0
const ESITO_DIVERGENZA = 1
const ESITO_NON_ESEGUITO = 2

const token = process.env.CLOUDFLARE_API_TOKEN
const account = process.env.CLOUDFLARE_ACCOUNT_ID
const progetto = process.env.CF_PAGES_PROJECT ?? elenco.pages.progetto

if (!token || !account) {
  console.error(
    'NON ESEGUITO: servono CLOUDFLARE_API_TOKEN (permesso Pages:Read) e CLOUDFLARE_ACCOUNT_ID.\n' +
      'Senza, questo controllo non verifica niente — e un controllo che non verifica non deve passare in silenzio.',
  )
  process.exit(ESITO_NON_ESEGUITO)
}

/**
 * I binding presenti in produzione, letti dalla risposta dell'API.
 *
 * Fail-closed sulla FORMA: se la risposta non ha `deployment_configs.production`
 * lo script si ferma con esito 2 e stampa le chiavi che ha visto, invece di
 * concludere «tutto a posto» da una risposta che non ha capito. Una verifica che
 * non riconosce il proprio input non e' una verifica.
 */
function bindingInProduzione(risposta) {
  const produzione = risposta?.deployment_configs?.production
  if (!produzione || typeof produzione !== 'object') return null
  const presenti = new Set()
  // Variabili e segreti: un oggetto nome -> { type, value|null }.
  for (const nome of Object.keys(produzione.env_vars ?? {})) presenti.add(nome)
  // Binding veri: mappe di nome -> config, con forme diverse per tipo.
  for (const chiave of ['d1_databases', 'r2_buckets', 'kv_namespaces', 'analytics_engine_datasets', 'services', 'ai']) {
    for (const nome of Object.keys(produzione[chiave] ?? {})) presenti.add(nome)
  }
  // I Durable Object sono una lista di { name, class_name }.
  for (const b of produzione.durable_objects?.bindings ?? []) {
    if (b?.name) presenti.add(b.name)
  }
  return presenti
}

const url = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${encodeURIComponent(progetto)}`
let risposta
try {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
  const testo = await res.text()
  let corpo = null
  try {
    corpo = JSON.parse(testo)
  } catch {
    /* corpo non JSON: si decide dallo stato */
  }
  // Un token assente, scaduto o senza permesso NON e' una divergenza di
  // produzione: e' un controllo che non e' stato eseguito. Cloudflare usa 400
  // con codice 9106 («Authentication failed») oltre ai canonici 401/403 — e
  // trattare quel 400 come divergenza significherebbe dire «manca un binding in
  // produzione» quando il problema e' che non abbiamo potuto guardare. E' il
  // difetto che questo script aveva alla prima esecuzione.
  const codiciAuth = new Set([9106, 10000])
  const erroreAuth = (corpo?.errors ?? []).some((e) => codiciAuth.has(e?.code))
  if (res.status === 401 || res.status === 403 || (res.status === 400 && erroreAuth)) {
    console.error(
      `NON ESEGUITO: l'API ha risposto ${res.status} (${corpo?.errors?.[0]?.message ?? 'autenticazione'}). ` +
        `Il token esiste ma non e' valido o non ha il permesso "Pages:Read": senza, la produzione non si puo' leggere.`,
    )
    process.exit(ESITO_NON_ESEGUITO)
  }
  if (!res.ok) {
    console.error(`DIVERGENZA: l'API di Cloudflare ha risposto ${res.status} su ${url}`)
    console.error(testo.slice(0, 400))
    process.exit(ESITO_DIVERGENZA)
  }
  risposta = corpo?.result
} catch (e) {
  console.error(`DIVERGENZA: la chiamata all'API e' fallita: ${e}`)
  process.exit(ESITO_DIVERGENZA)
}

const presenti = bindingInProduzione(risposta)
if (!presenti) {
  console.error('NON ESEGUITO: la risposta non ha `deployment_configs.production`.')
  console.error('Chiavi viste nella risposta:', Object.keys(risposta ?? {}).join(', ') || '(nessuna)')
  console.error('La forma dell\'API e\' cambiata: aggiornare questo script prima di fidarsi del suo esito.')
  process.exit(ESITO_NON_ESEGUITO)
}

const richiesti = elenco.pages.binding.filter((v) => v.richiesto && v.fornitoDallaPiattaforma !== true)
const opzionali = elenco.pages.binding.filter((v) => !v.richiesto && v.fornitoDallaPiattaforma !== true)
const noti = new Set(elenco.pages.binding.map((v) => v.nome))

const mancantiRichiesti = richiesti.filter((v) => !presenti.has(v.nome)).map((v) => v.nome)
const mancantiOpzionali = opzionali.filter((v) => !presenti.has(v.nome)).map((v) => v.nome)
const nonDocumentati = [...presenti].filter((n) => !noti.has(n)).sort()

console.log(`progetto Pages «${progetto}»: ${presenti.size} binding in produzione`)
if (mancantiOpzionali.length) {
  console.log(`opzionali assenti (hanno un default nel codice, ma la funzione che li usa e' spenta): ${mancantiOpzionali.join(', ')}`)
}
if (nonDocumentati.length) {
  console.log(`in produzione ma non nell'elenco (verificare se sono avanzi, o vanno dichiarati): ${nonDocumentati.join(', ')}`)
}

if (mancantiRichiesti.length) {
  console.error(`DIVERGENZA: mancano ${mancantiRichiesti.length} binding RICHIESTI: ${mancantiRichiesti.join(', ')}`)
  for (const nome of mancantiRichiesti) {
    const voce = elenco.pages.binding.find((v) => v.nome === nome)
    console.error(`  - ${nome}: ${voce?.nota ?? ''}`)
  }
  process.exit(ESITO_DIVERGENZA)
}

console.log('OK: tutti i binding richiesti sono presenti in produzione')
process.exit(ESITO_OK)
