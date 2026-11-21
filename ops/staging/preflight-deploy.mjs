#!/usr/bin/env node
// Preflight READ-ONLY del deploy staging. Non pubblica nulla.
//
// Perché esiste. `wrangler pages deploy` non ha `--dry-run` e non chiede
// conferma: se la configurazione risolta o l'account sono sbagliati, il deploy
// parte. Questo script verifica il contesto EFFETTIVO di Wrangler (non solo il
// CLI `cf`), la configurazione realmente risolta, gli artefatti e la freschezza
// della build. Se qualcosa non torna esce 1 e il deploy non va eseguito.
//
// Uso:  node ops/staging/preflight-deploy.mjs [--dir <cartella>] [--json]
//       --dir  cartella di deploy da controllare (default: ops/staging/deploy-staging)

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { newestSourceMtimeMs } from '../../scripts/lib/source-mtime.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..') // root web
const argDir = process.argv.indexOf('--dir')
if (argDir === -1 || !process.argv[argDir + 1]) {
  console.error('Serve --dir <cartella di deploy materializzata fuori dal repo> (lo crea il wrapper).')
  process.exit(2)
}
const DEPLOY = resolve(process.argv[argDir + 1])
const WRANGLER = resolve(ROOT, 'node_modules/.bin/wrangler')

const ATTESO = {
  account: 'e73728dbe06dbd9a0813e45e11a83b14',
  project: 'flectos-staging',
  projectId: '8a2d7cfb-5219-45b5-9786-aa96791d316f',
  d1Uuid: 'a44d739d-d8ca-4e00-8a2f-9e0ad6e501bd',
  d1Name: 'flectos-nip05-staging',
  r2: 'flectos-blossom-staging',
  compatibilityDate: '2026-05-18',
  marker: 'flectos-staging-config-v1',
}

const PRODUZIONE = {
  project: 'flectos',
  d1Uuid: 'd2aa6624-e036-4400-88d0-146c2d76133e',
  d1Name: 'flectos-nip05',
  r2: 'flectos-blossom',
}

const esiti = []
async function check(nome, fn) {
  try {
    const dettaglio = await fn()
    esiti.push({ nome, ok: true, dettaglio })
  } catch (e) {
    esiti.push({ nome, ok: false, dettaglio: e instanceof Error ? e.message : String(e) })
  }
}
function deve(condizione, messaggio) {
  if (!condizione) throw new Error(messaggio)
}
function cf(...args) {
  return JSON.parse(execFileSync('cf', args, { encoding: 'utf8', cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }))
}

// --- parser minimale del TOML di staging (file nostro, forma fissa) ----------
function leggiToml(percorso) {
  const testo = readFileSync(percorso, 'utf8')
  // `attivo` = senza righe di commento: i controlli sugli identificativi
  // guardano i valori, non la prosa (un commento che cita la produzione non
  // deve far fallire il preflight).
  const attivo = testo.split('\n').filter((r) => !r.trim().startsWith('#')).join('\n')
  const out = { testo, attivo, vars: {}, d1: {}, r2: {} }
  let sezione = null
  for (const riga of testo.split('\n')) {
    const r = riga.trim()
    if (!r || r.startsWith('#')) continue
    if (r === '[vars]') { sezione = 'vars'; continue }
    if (r === '[[d1_databases]]') { sezione = 'd1'; continue }
    if (r === '[[r2_buckets]]') { sezione = 'r2'; continue }
    const m = r.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/)
    if (!m) continue
    const chiave = m[1]
    const valore = m[2].trim().replace(/^"(.*)"$/, '$1')
    if (sezione === 'vars') out.vars[chiave] = valore
    else if (sezione === 'd1') out.d1[chiave] = valore
    else if (sezione === 'r2') out.r2[chiave] = valore
    else out[chiave] = valore
  }
  return out
}

const configPath = resolve(DEPLOY, 'wrangler.toml')
const config = existsSync(configPath) ? leggiToml(configPath) : null

function portaLibera() {
  return new Promise((ok, ko) => {
    const s = createServer()
    s.on('error', ko)
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => ok(p))
    })
  })
}

// --- 1. account `cf` ---------------------------------------------------------
await check('account cf autenticato', () => {
  const who = cf('auth', 'whoami')
  deve(who.authenticated === true, 'cf non risulta autenticato')
  const ids = (who.accounts || []).map((a) => a.id)
  deve(ids.includes(ATTESO.account), `atteso ${ATTESO.account}, trovati ${ids.join(', ') || 'nessuno'}`)
  return ATTESO.account
})

// --- 2. contesto EFFETTIVO di Wrangler --------------------------------------
// Il CLI `cf` e Wrangler possono essere autenticati su account diversi. Il
// deploy lo esegue Wrangler: si controlla lui, con l'ambiente che erediterà.
await check('contesto Wrangler effettivo', () => {
  const envAccount = process.env.CLOUDFLARE_ACCOUNT_ID
  if (envAccount && envAccount !== ATTESO.account) {
    throw new Error(`CLOUDFLARE_ACCOUNT_ID=${envAccount} != ${ATTESO.account}`)
  }
  let who
  try {
    who = JSON.parse(execFileSync(WRANGLER, ['whoami', '--json'], {
      cwd: DEPLOY, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
    }))
  } catch (e) {
    throw new Error(`wrangler whoami è fallito: ${String(e.stderr || e.message).slice(0, 200)}`)
  }
  deve(who.loggedIn === true, 'Wrangler non risulta autenticato')
  const ids = (who.accounts || []).map((a) => a.id)
  deve(ids.length === 1, `Wrangler vede ${ids.length} account: ${ids.join(', ')}`)
  deve(
    ids[0] === ATTESO.account,
    `Wrangler è autenticato su ${ids[0]} (${who.email ?? '?'}), non su ${ATTESO.account}. ` +
      'Usare il wrapper di deploy, che impone token e account di Flectos.',
  )
  return `${who.email ?? '?'} · ${ids[0]}`
})

// --- 3. progetto Pages -------------------------------------------------------
await check('progetto Pages', () => {
  const p = cf('pages', 'projects', 'get', ATTESO.project)
  deve(p.name === ATTESO.project, `nome progetto inatteso: ${p.name}`)
  deve(p.name !== PRODUZIONE.project, 'il progetto è quello di produzione')
  deve(p.id === ATTESO.projectId, `id progetto inatteso: ${p.id}`)
  deve(!(p.domains || []).includes('flectos.com'), 'il progetto staging ha il dominio di produzione')
  return `${p.name} ${p.id.slice(0, 8)}…`
})

await check('deploy esistenti', () => {
  const lista = cf('pages', 'projects', 'deployments', 'list', '--project-name', ATTESO.project)
  return `${Array.isArray(lista) ? lista.length : 0} (informativo)`
})

// --- 4. D1 -------------------------------------------------------------------
await check('D1 staging', () => {
  const d = cf('d1', 'get', ATTESO.d1Uuid)
  deve(d.uuid === ATTESO.d1Uuid, `uuid inatteso: ${d.uuid}`)
  deve(d.name === ATTESO.d1Name, `nome inatteso: ${d.name}`)
  deve(d.uuid !== PRODUZIONE.d1Uuid, 'il database è quello di produzione')
  deve(d.name !== PRODUZIONE.d1Name, 'il nome del database è quello di produzione')
  return `${d.name} ${d.uuid}`
})

// --- 5. R2 -------------------------------------------------------------------
await check('R2 staging privato', () => {
  const b = cf('r2', 'buckets', 'get', ATTESO.r2)
  deve(b.name === ATTESO.r2, `bucket inatteso: ${b.name}`)
  deve(b.name !== PRODUZIONE.r2, 'il bucket è quello di produzione')
  const acceso = cf('r2', 'buckets', 'domains', 'managed', 'list', '--bucket-name', ATTESO.r2)
  deve(acceso.enabled === false, 'accesso r2.dev abilitato')
  const custom = cf('r2', 'buckets', 'domains', 'custom', 'list', '--bucket-name', ATTESO.r2)
  deve((custom.domains || []).length === 0, 'il bucket ha domini personalizzati')
  return `${b.name}, r2.dev spento, 0 domini`
})

// --- 6. configurazione: un solo file, valori attesi -------------------------
await check('catena di config pulita', () => {
  // Wrangler può risolvere una config in una directory SUPERIORE: verificato
  // con un wrangler.json nel parent che vinceva sul TOML del figlio, con nome
  // di staging e UUID di produzione. Per questo il deploy avviene in una
  // directory materializzata fuori dal repo e qui si pretende che NESSUNA
  // directory antenata contenga un file wrangler.*.
  const trovate = []
  let d = resolve(DEPLOY)
  for (;;) {
    const padre = dirname(d)
    if (padre === d) break
    d = padre
    let voci = []
    try { voci = readdirSync(d) } catch { continue }
    for (const f of voci) if (/^wrangler\.(toml|json|jsonc|json5)$/.test(f)) trovate.push(`${d}/${f}`)
  }
  deve(trovate.length === 0, `config antenate (possono prevalere): ${trovate.join(', ')}`)
  return 'nessun wrangler.* sopra la directory di deploy'
})

await check('nessuna config concorrente', () => {
  const ammessi = new Set(['wrangler.toml'])
  const presenti = readdirSync(DEPLOY).filter((f) => /^wrangler\.(toml|json|jsonc|json5)$/.test(f))
  const extra = presenti.filter((f) => !ammessi.has(f))
  deve(extra.length === 0, `config concorrenti nella directory di deploy: ${extra.join(', ')}`)
  deve(presenti.includes('wrangler.toml'), 'manca wrangler.toml')
  return 'solo wrangler.toml'
})

await check('config di deploy', () => {
  deve(config, `manca ${configPath}`)
  deve(config.name === ATTESO.project, `name=${config.name}`)
  deve(config.pages_build_output_dir === 'dist', `pages_build_output_dir=${config.pages_build_output_dir}`)
  deve(config.compatibility_date === ATTESO.compatibilityDate, `compatibility_date=${config.compatibility_date}`)
  deve(config.d1.binding === 'DB', `binding D1=${config.d1.binding}`)
  deve(config.d1.database_id === ATTESO.d1Uuid, `database_id=${config.d1.database_id}`)
  deve(config.d1.database_name === ATTESO.d1Name, `database_name=${config.d1.database_name}`)
  deve(config.r2.binding === 'BLOSSOM_BUCKET', `binding R2=${config.r2.binding}`)
  deve(config.r2.bucket_name === ATTESO.r2, `bucket=${config.r2.bucket_name}`)
  return `${config.name}: DB ${config.d1.database_name}, R2 ${config.r2.bucket_name}`
})

await check('nessun identificativo di produzione', () => {
  deve(config, 'config assente')
  // Confronti esatti: "flectos-blossom-staging" CONTIENE "flectos-blossom".
  deve(!config.attivo.includes(PRODUZIONE.d1Uuid), `la config contiene l'UUID D1 di produzione`)
  deve(config.d1.database_name !== PRODUZIONE.d1Name, 'la config contiene il database_name di produzione')
  deve(config.r2.bucket_name !== PRODUZIONE.r2, 'la config contiene il bucket di produzione')
  deve(!/^\s*database_name\s*=\s*"?flectos-nip05"?\s*$/m.test(config.attivo), 'database_name di produzione')
  deve(!/^\s*bucket_name\s*=\s*"?flectos-blossom"?\s*$/m.test(config.attivo), 'bucket di produzione')
  return 'assenti'
})

await check('variabili ammesse', () => {
  deve(config, 'config assente')
  const chiavi = Object.keys(config.vars).sort()
  deve(
    chiavi.length === 2 && chiavi[0] === 'INVOICE_CREATION_PAUSED' && chiavi[1] === 'STAGING_CONFIG_MARKER',
    `variabili inattese: ${chiavi.join(', ')}`,
  )
  deve(config.vars.INVOICE_CREATION_PAUSED === '1', 'INVOICE_CREATION_PAUSED non è "1"')
  deve(config.vars.STAGING_CONFIG_MARKER === ATTESO.marker, 'marker di configurazione assente o diverso')
  return 'INVOICE_CREATION_PAUSED=1 + marker'
})

await check('nessun file di segreti nel deploy', () => {
  for (const rel of ['.dev.vars', '.env', '.env.local', '.env.production']) {
    deve(!existsSync(resolve(DEPLOY, rel)), `presente ${rel} nella directory di deploy`)
  }
  return 'nessuno'
})

// --- 7. collegamenti e artefatti --------------------------------------------
await check('link della directory di deploy', () => {
  const attesi = { dist: 'dist', functions: 'functions', shared: 'shared', node_modules: 'node_modules' }
  for (const [link, target] of Object.entries(attesi)) {
    const percorso = resolve(DEPLOY, link)
    deve(existsSync(percorso), `link mancante o rotto: ${link}`)
    const reale = realpathSync(percorso)
    deve(reale === realpathSync(resolve(ROOT, target)), `${link} punta a ${reale}, atteso ${resolve(ROOT, target)}`)
  }
  return 'dist, functions, shared, node_modules → root web'
})

await check('artefatti di build', () => {
  for (const rel of ['index.html', 'sw.js', 'manifest.json']) {
    deve(existsSync(resolve(DEPLOY, 'dist', rel)), `manca dist/${rel}`)
  }
  return 'index.html, sw.js, manifest.json'
})

// --- 8. build di staging, non di produzione ---------------------------------
await check('marcatura build staging', () => {
  const p = resolve(DEPLOY, 'dist', 'staging-build.json')
  deve(existsSync(p), 'manca dist/staging-build.json: eseguire `npm run build:staging`')
  const s = JSON.parse(readFileSync(p, 'utf8'))
  deve(s.format === 'flectos-staging-build-v3', `formato marcatura inatteso: ${s.format}`)
  deve(s.staging === true, 'la marcatura non dichiara staging')
  deve(s.mode === 'staging', `mode=${s.mode}`)
  deve(/^[0-9a-f]{40}$/.test(String(s.commit)), `commit non valido nella marcatura: ${s.commit}`)
  deve(typeof s.buildId === 'string' && s.buildId.length >= 8, 'buildId assente nella marcatura')
  return `commit ${String(s.commit).slice(0, 12)}, build ${s.builtAt}`
})

// La marcatura deve descrivere QUESTO bundle, non uno precedente. Il buildId è
// impresso nell'HTML dalla stessa build: se la build fallisce e resta il vecchio
// bundle, i due valori non coincidono (controesempio della revisione).
await check('marcatura legata al bundle', () => {
  const s = JSON.parse(readFileSync(resolve(DEPLOY, 'dist', 'staging-build.json'), 'utf8'))
  const html = readFileSync(resolve(DEPLOY, 'dist', 'index.html'), 'utf8')
  const m = html.match(/<meta name="flectos-build-id" content="([^"]+)"/)
  deve(m, 'dist/index.html non contiene il build id: build non staging o HTML vecchio')
  deve(m[1] === s.buildId, `buildId dell'HTML (${m[1]}) != marcatura (${s.buildId}): bundle e marcatura non corrispondono`)
  return `buildId ${s.buildId}`
})

// La freschezza va misurata sui FILE, non sulle directory: cambiare un file
// annidato non aggiorna l'mtime di `src` (controesempio della revisione).
await check('build più nuova dei sorgenti', () => {
  const p = resolve(DEPLOY, 'dist', 'staging-build.json')
  deve(existsSync(p), 'manca dist/staging-build.json: eseguire `npm run build:staging`')
  const s = JSON.parse(readFileSync(p, 'utf8'))
  const piuRecente = newestSourceMtimeMs(ROOT, [
    'src', 'functions', 'shared', 'index.html', 'vite.config.ts', 'package.json',
    'tsconfig.json', 'tsconfig.functions.json',
  ])
  deve(
    s.builtAtMs >= piuRecente,
    `build ${new Date(s.builtAtMs).toISOString()} più vecchia del sorgente ${new Date(piuRecente).toISOString()}: ricostruire`,
  )
  return `build ${new Date(s.builtAtMs).toISOString()} ≥ ${new Date(piuRecente).toISOString()}`
})

await check('bundle: inbox iniziale vuota', () => {
  const dir = resolve(DEPLOY, 'dist', 'assets')
  deve(existsSync(dir), 'manca dist/assets')
  const file = readdirSync(dir).filter((f) => f.endsWith('.js'))
  const trovate = []
  for (const f of file) {
    const testo = readFileSync(resolve(dir, f), 'utf8')
    for (const m of testo.matchAll(/blossomServer:[^,{}]+,inboxHost:([^,}]+)/g)) trovate.push({ file: f, valore: m[1] })
  }
  deve(trovate.length > 0, 'stato iniziale inboxHost non trovato nel bundle (build inattesa)')
  const vuota = (v) => v === '""' || v === "''" || v === '``'
  const nonVuote = trovate.filter((t) => !vuota(t.valore))
  deve(
    nonVuote.length === 0,
    `bundle con inboxHost iniziale non vuota: ${nonVuote.map((t) => `${t.file}:${t.valore}`).join(', ')} — build non staging?`,
  )
  return `inboxHost vuota (${trovate.length} occorrenza/e)`
})

// La marcatura non basta: la build deve essere COMPLETA, PWA inclusa.
// Un service worker con il placeholder `self.__WB_MANIFEST` significa che la
// fase finale non ha compilato la precache (controesempio della revisione).
await check('service worker compilato', () => {
  const p = resolve(DEPLOY, 'dist', 'sw.js')
  deve(existsSync(p), 'manca dist/sw.js')
  const sw = readFileSync(p, 'utf8')
  deve(!sw.includes('self.__WB_MANIFEST'), 'service worker incompleto: placeholder self.__WB_MANIFEST presente')
  deve(sw.length >= 1000, `service worker sospettosamente piccolo: ${sw.length} byte`)
  return `${sw.length} byte, placeholder assente`
})

// --- 9. binding risolti davvero da Wrangler ---------------------------------
// Verifica dinamica: avvia `pages dev` (locale) e legge la tabella dei binding.
// Copre i casi in cui un file di configurazione diverso prevalga senza che il
// TOML ispezionato lo mostri.
await check('binding risolti da Wrangler', async () => {
  const porta = await portaLibera()
  const figlio = spawn(
    WRANGLER,
    ['pages', 'dev', 'dist', '--ip', '127.0.0.1', '--port', String(porta)],
    { cwd: DEPLOY, env: process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let out = ''
  const raccogli = (d) => { out += d.toString() }
  figlio.stdout.on('data', raccogli)
  figlio.stderr.on('data', raccogli)

  const esito = await new Promise((ok) => {
    const timer = setTimeout(() => ok('timeout'), 30000)
    const guarda = () => {
      if (out.includes('Ready on')) { clearTimeout(timer); ok('ready') }
    }
    figlio.stdout.on('data', guarda)
    figlio.stderr.on('data', guarda)
    figlio.on('exit', () => ok('exit'))
  })
  try { process.kill(-figlio.pid, 'SIGTERM') } catch { /* già terminato */ }
  // Escalation: se un figlio (workerd) sopravvive al gruppo, non deve restare in ascolto.
  await new Promise((r) => setTimeout(r, 300))
  try { process.kill(-figlio.pid, 'SIGKILL') } catch { /* già terminato */ }

  if (esito !== 'ready') throw new Error(`pages dev non pronto (${esito}): ${out.slice(-300)}`)
  const db = out.match(/env\.DB \(([^)]+)\)/)
  const r2 = out.match(/env\.BLOSSOM_BUCKET \(([^)]+)\)/)
  const marker = out.match(/env\.STAGING_CONFIG_MARKER \("([^"]+)"\)/)
  deve(db, 'binding DB non risolto da Wrangler')
  deve(r2, 'binding BLOSSOM_BUCKET non risolto da Wrangler')
  // Il marker prova QUALE config è stata usata: con una config antenata che
  // vince sul TOML, il marker non compare (controesempio della revisione).
  deve(marker, 'marker della config staging assente: Wrangler sta usando un\'altra configurazione')
  deve(marker[1] === ATTESO.marker, `marker inatteso: ${marker[1]}`)
  deve(db[1] === ATTESO.d1Name, `Wrangler risolve DB=${db[1]}, atteso ${ATTESO.d1Name}`)
  deve(r2[1] === ATTESO.r2, `Wrangler risolve BLOSSOM_BUCKET=${r2[1]}, atteso ${ATTESO.r2}`)
  return `${db[1]} / ${r2[1]} / marker ok`
})

// --- output ------------------------------------------------------------------
const json = process.argv.includes('--json')
const falliti = esiti.filter((e) => !e.ok)
if (json) {
  console.log(JSON.stringify({ go: falliti.length === 0, deployDir: DEPLOY, checks: esiti }, null, 2))
} else {
  for (const e of esiti) {
    console.log(`${e.ok ? '[ OK ]' : '[FAIL]'} ${e.nome.padEnd(34)} ${e.dettaglio}`)
  }
  console.log('')
  if (falliti.length === 0) {
    console.log('GO — nessun controllo fallito. Il deploy NON è stato eseguito.')
    console.log('Comando da lanciare manualmente, solo con approvazione:')
    console.log('  cd ops/staging/deploy-staging && ../../../node_modules/.bin/wrangler pages deploy dist \\')
    console.log('    --project-name flectos-staging --branch staging')
    console.log('Prima di confermare, rileggere la tabella dei binding stampata da Wrangler.')
  } else {
    console.log(`NO-GO — ${falliti.length} controllo/i fallito/i. Non eseguire il deploy.`)
  }
}
process.exit(falliti.length === 0 ? 0 : 1)
