// Export del database NIP-05 (D1), la copia che sopravvive a Cloudflare.
//
// Perché non basta Time Travel. D1 tiene 30 giorni di storia point-in-time
// gratis, ed è la difesa giusta contro il guasto più probabile: una migrazione
// sbagliata o una DELETE di troppo. Ma NON copre i due casi che perdono i dati
// per sempre:
//
//   - il database viene cancellato (la storia se ne va con lui);
//   - l'account Cloudflare si perde o viene compromesso.
//
// Per quelli serve una copia FUORI da Cloudflare. Questo script la produce.
//
// Il dump contiene dati personali dei clienti paganti: local-part NIP-05,
// pubkey, endpoint delle push subscription, riferimenti di pagamento. Non va
// lasciato in chiaro da nessuna parte, vedi --cifra e il RUNBOOK.
//
// Uso:
//   node scripts/d1-backup.mjs --out backup/                  (in chiaro, solo per uso locale immediato)
//   node scripts/d1-backup.mjs --out backup/ --cifra ops/backup-pubkey.pem
//   node scripts/d1-backup.mjs --out backup/ --db flectos-nip05-prova --local
//
// Richiede wrangler autenticato (`npx wrangler login`) per l'export remoto.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const DB_PRODUZIONE = 'flectos-nip05'

// Le tabelle che DEVONO esserci. Un dump che non le contiene tutte non è un
// backup parziale: è un backup rotto, e accorgersene al ripristino significa
// accorgersene quando i dati non ci sono più. Tenere in sync con migrations/.
const TABELLE_ATTESE = [
  'blob_billing',
  'blob_gc_meta',
  'blob_heads',
  'blob_objects',
  'blobs',              // proprietà dei blob Blossom
  'blossom_meta',
  'blossom_upload_log',
  'entitlements',       // chi ha pagato cosa e fino a quando
  'names',              // i nomi NIP-05: senza questa il servizio non esiste
  'nip05_settled_payments',
  'orphan_payments',
  'payment_reconciliation',
  'push_poll_schedule',
  'push_relay_snapshots',
  'push_subs',
  'rate_limit_log',
  'reminder_log',
  'used_auth_events',
  'zap_pending',
]

// Le due tabelle il cui contenuto vale davvero soldi: se un dump le trova
// vuote è quasi certo che qualcosa sia andato storto nell'export, non che il
// servizio non abbia clienti.
const TABELLE_CHE_NON_POSSONO_ESSERE_VUOTE = ['names']

function arg(nome, predefinito = undefined) {
  const i = process.argv.indexOf(nome)
  if (i === -1) return predefinito
  const v = process.argv[i + 1]
  if (v == null || v.startsWith('--')) {
    errore(`${nome} richiede un valore`)
  }
  return v
}

const haFlag = (nome) => process.argv.includes(nome)

function errore(msg) {
  console.error(`\n  ERRORE: ${msg}\n`)
  process.exit(1)
}

const destinazione = arg('--out')
if (!destinazione) errore('serve --out <cartella>')
const db = arg('--db', DB_PRODUZIONE)
const locale = haFlag('--local')
// Il repo NON ha un wrangler.toml attivo (Pages è configurato dal dashboard,
// vedi wrangler.example.toml), e i database LOCALI vivono nello stato legato a
// una config. Per le prove di ripristino serve quindi poterne indicare una.
const config = arg('--config')
const certificato = arg('--cifra')

mkdirSync(destinazione, { recursive: true })

// Timestamp UTC ordinabile: i backup si elencano da soli in ordine cronologico.
const istante = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', 'Z')
const base = `${db}-${istante}`
const dump = join(destinazione, `${base}.sql`)

console.log(`  database   ${db} (${locale ? 'LOCALE' : 'remoto'})`)
console.log(`  dump       ${dump}`)

try {
  execFileSync(
    'npx',
    ['wrangler', 'd1', 'export', db, locale ? '--local' : '--remote', '--output', dump, '-y', ...(config ? ['-c', config] : [])],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  )
} catch {
  errore('export fallito (wrangler autenticato? il database esiste?)')
}

// ── Verifica ────────────────────────────────────────────────────────────────
// Un backup non verificato non è un backup. Qui si controlla che il file sia
// plausibile PRIMA di considerare riuscito il giro: un dump vuoto o troncato
// che finisce nell'archivio senza lamentarsi è il modo in cui si scopre di non
// avere backup nel momento peggiore.

const sql = readFileSync(dump, 'utf8')
const byte = statSync(dump).size
if (byte < 512) errore(`dump sospetto: solo ${byte} byte`)

const tabelleTrovate = new Set(
  [...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?[`"']?(\w+)[`"']?/gi)].map((m) => m[1])
)
const mancanti = TABELLE_ATTESE.filter((t) => !tabelleTrovate.has(t))
if (mancanti.length) {
  errore(`il dump non contiene: ${mancanti.join(', ')}\n  (schema cambiato? aggiorna TABELLE_ATTESE in questo script)`)
}

// Righe per tabella: conteggio grezzo degli INSERT, che è quello che il
// ripristino rimetterà dentro.
const righe = {}
for (const t of tabelleTrovate) {
  righe[t] = (sql.match(new RegExp(`INSERT INTO [\`"']?${t}[\`"']?`, 'gi')) || []).length
}
for (const t of TABELLE_CHE_NON_POSSONO_ESSERE_VUOTE) {
  if (!righe[t]) errore(`la tabella "${t}" è vuota nel dump: export incompleto`)
}

const sha256 = createHash('sha256').update(sql).digest('hex')

const manifest = {
  database: db,
  remoto: !locale,
  istante: new Date().toISOString(),
  file: `${base}.sql${certificato ? '.cms' : ''}`,
  byte_in_chiaro: byte,
  // Lo sha256 è del DUMP IN CHIARO: è quello che il ripristino può riverificare
  // dopo aver decifrato, ed è l'unico confronto che dimostra che il file è
  // arrivato intatto.
  sha256_in_chiaro: sha256,
  cifrato: Boolean(certificato),
  righe,
}

// ── Cifratura ───────────────────────────────────────────────────────────────
// CMS con un certificato pubblico: chi fa il backup può SCRIVERLO ma non
// rileggerlo. La chiave privata sta offline con l'operatore, come la chiave A
// del root (vedi RUNBOOK-compromissione-chiavi.md). Così un archivio rubato - 
// o una CI compromessa, non è una fuga di dati dei clienti.
if (certificato) {
  const cifrato = `${dump}.cms`
  try {
    execFileSync('openssl', [
      // -binary e' obbligatorio: senza, CMS canonicalizza il contenuto come
      // testo MIME e converte i fine riga LF in CRLF. Il dump decifrato non
      // sarebbe piu' identico byte per byte all'originale, e il confronto
      // sha256 del ripristino fallirebbe su un file perfettamente sano.
      // (Scoperto nella prova di ripristino del 2026-09-12: il controllo
      // d'integrita' ha fatto proprio il suo mestiere.)
      'cms', '-encrypt', '-aes-256-cbc', '-binary',
      '-in', dump, '-out', cifrato, '-outform', 'DER',
      certificato,
    ], { stdio: ['ignore', 'inherit', 'inherit'] })
  } catch {
    errore('cifratura fallita (certificato valido? openssl presente?)')
  }
  // Il chiaro non deve sopravvivere alla cifratura, nemmeno per un minuto.
  unlinkSync(dump)
  console.log(`  cifrato    ${cifrato}`)
}

writeFileSync(join(destinazione, `${base}.manifest.json`), JSON.stringify(manifest, null, 2) + '\n')

console.log('\n  verifica')
for (const t of TABELLE_ATTESE) console.log(`    ${String(righe[t] ?? 0).padStart(7)}  ${t}`)
console.log(`\n  sha256     ${sha256}`)
console.log(`  OK         backup completo e verificato\n`)
console.log('  Un backup diventa un backup solo quando il RIPRISTINO è stato provato.')
console.log('  Vedi scripts/d1-restore.mjs e il RUNBOOK.\n')
