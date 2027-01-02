// Ripristino del database NIP-05 (D1) da un dump di scripts/d1-backup.mjs.
//
// Questo script serve due scopi, e il secondo è quello che conta di più:
//
//   1. il ripristino vero, il giorno brutto;
//   2. la PROVA periodica che il ripristino funziona. Un backup mai
//      ripristinato non è un backup: è un file di cui ci si fida.
//
// Per questo il bersaglio predefinito è un database di prova, non la
// produzione: la prova deve essere una cosa che si fa senza paura, altrimenti
// non si fa. Puntare alla produzione richiede una conferma esplicita.
//
// Uso:
//   node scripts/d1-restore.mjs --dump backup/x.sql --db flectos-nip05-prova --local
//   node scripts/d1-restore.mjs --dump backup/x.sql.cms --chiave ops/backup-key.pem --db flectos-nip05-prova
//   node scripts/d1-restore.mjs --dump backup/x.sql --db flectos-nip05 --conferma-produzione
//
// NOTA: il ripristino NON svuota il bersaglio. Un dump di D1 contiene
// `CREATE TABLE` senza IF NOT EXISTS, quindi su un database già popolato
// fallisce invece di mescolare i dati, che è il comportamento giusto.
// Per rifare la prova, cancella e ricrea il database di prova.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'

const DB_PRODUZIONE = 'flectos-nip05'

function arg(nome, predefinito = undefined) {
  const i = process.argv.indexOf(nome)
  if (i === -1) return predefinito
  const v = process.argv[i + 1]
  if (v == null || v.startsWith('--')) errore(`${nome} richiede un valore`)
  return v
}
const haFlag = (nome) => process.argv.includes(nome)

function errore(msg) {
  console.error(`\n  ERRORE: ${msg}\n`)
  process.exit(1)
}

const dumpArg = arg('--dump')
const db = arg('--db')
const locale = haFlag('--local')
// Il repo NON ha un wrangler.toml attivo (Pages è configurato dal dashboard,
// vedi wrangler.example.toml), e i database LOCALI vivono nello stato legato a
// una config. Per le prove di ripristino serve quindi poterne indicare una.
const config = arg('--config')
const chiave = arg('--chiave')

if (!dumpArg) errore('serve --dump <file>')
if (!db) errore('serve --db <nome>')
if (!existsSync(dumpArg)) errore(`dump non trovato: ${dumpArg}`)

// Il freno. Ripristinare sopra la produzione è un'operazione da fare solo
// sapendo esattamente cosa si sta facendo: qui la si rende impossibile per
// distrazione, non difficile.
if (db === DB_PRODUZIONE && !haFlag('--conferma-produzione')) {
  errore(
    `il bersaglio è il database di PRODUZIONE "${DB_PRODUZIONE}".\n` +
    `  Se è davvero quello che vuoi, ripeti con --conferma-produzione.\n` +
    `  Prima però considera Time Travel, che è meno distruttivo:\n` +
    `    npx wrangler d1 time-travel info ${DB_PRODUZIONE}\n` +
    `    npx wrangler d1 time-travel restore ${DB_PRODUZIONE} --timestamp=<ISO8601>`
  )
}

// ── Decifratura ─────────────────────────────────────────────────────────────
let dump = dumpArg
let temporaneo = null
if (dumpArg.endsWith('.cms')) {
  if (!chiave) errore('il dump è cifrato: serve --chiave <privata.pem>')
  temporaneo = dumpArg.replace(/\.cms$/, '.decifrato.sql')
  try {
    execFileSync('openssl', [
      // -binary: speculare alla cifratura, vedi d1-backup.mjs.
      'cms', '-decrypt', '-binary', '-inform', 'DER',
      '-in', dumpArg, '-out', temporaneo, '-inkey', chiave,
    ], { stdio: ['ignore', 'inherit', 'inherit'] })
  } catch {
    errore('decifratura fallita (chiave privata giusta?)')
  }
  dump = temporaneo
}

// ── Verifica prima di scrivere ──────────────────────────────────────────────
// Il manifest porta lo sha256 del chiaro. Confrontarlo qui è l'unico modo di
// sapere che si sta ripristinando il file che era stato salvato, e non una
// copia troncata dal trasferimento.
const manifestPath = dumpArg.replace(/\.sql(\.cms)?$/, '.manifest.json')
const sql = readFileSync(dump, 'utf8')
const sha256 = createHash('sha256').update(sql).digest('hex')

let manifest = null
if (existsSync(manifestPath)) {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.sha256_in_chiaro !== sha256) {
    if (temporaneo) unlinkSync(temporaneo)
    errore(
      `lo sha256 NON corrisponde al manifest.\n` +
      `    atteso  ${manifest.sha256_in_chiaro}\n` +
      `    trovato ${sha256}\n` +
      `  Il dump è corrotto o non è quello del manifest: NON ripristinarlo.`
    )
  }
  console.log(`  manifest   verificato (${manifest.istante})`)
} else {
  console.log(`  manifest   ASSENTE, ripristino senza verifica di integrità`)
}

console.log(`  database   ${db} (${locale ? 'LOCALE' : 'remoto'})`)

try {
  execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', db, locale ? '--local' : '--remote', '--file', dump, '-y', ...(config ? ['-c', config] : [])],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  )
} catch {
  if (temporaneo) unlinkSync(temporaneo)
  errore('ripristino fallito (il bersaglio era già popolato? esiste?)')
}

if (temporaneo) unlinkSync(temporaneo) // il chiaro decifrato non sopravvive

// ── Controprova ─────────────────────────────────────────────────────────────
// Ricontare le righe NEL DATABASE dopo il ripristino, e confrontarle col
// manifest. È la differenza fra "il comando non ha dato errore" e "i dati ci
// sono": senza questo passo la prova di ripristino non prova niente.
if (manifest) {
  console.log('\n  controprova (righe nel database contro il manifest)')
  let disallineate = 0
  for (const [tabella, attese] of Object.entries(manifest.righe)) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(tabella)) {
      errore(`nome tabella non valido nel manifest: ${JSON.stringify(tabella)}`)
    }
    let trovate = null
    try {
      const out = execFileSync('npx', [
        'wrangler', 'd1', 'execute', db, locale ? '--local' : '--remote',
        '--command', `SELECT COUNT(*) AS n FROM ${tabella};`, '--json', '-y', ...(config ? ['-c', config] : []),
      ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      trovate = JSON.parse(out)[0]?.results?.[0]?.n ?? null
    } catch {
      trovate = null
    }
    const esito = trovate === attese ? 'ok' : 'DIVERSO'
    if (trovate !== attese) disallineate++
    console.log(`    ${String(attese).padStart(7)} attese  ${String(trovate ?? '?').padStart(7)} trovate  ${esito.padEnd(8)} ${tabella}`)
  }
  if (disallineate) {
    errore(`${disallineate} tabelle non corrispondono al manifest: il ripristino NON è valido`)
  }
  console.log('\n  OK         ripristino completo e verificato riga per riga\n')
} else {
  console.log('\n  Ripristino eseguito, ma senza manifest non è verificabile.\n')
}
