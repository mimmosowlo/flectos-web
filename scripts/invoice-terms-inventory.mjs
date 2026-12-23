#!/usr/bin/env node
// Operator inventory only: no recovery, settlement, provider lookup or SQL writes.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

const TABLES = ['names', 'entitlements', 'payment_reconciliation', 'orphan_payments', 'nip05_settled_payments']
const COUNTERS = ['live_references', 'queue_rows', 'missing_queue_refs', 'legacy_without_credit_marker', 'legacy_live_pending', 'queue_credit_markers', 'deleted_account_queue_rows', 'never_polled_without_current_reference', 'invalid_known_snapshots', 'open_orphans', 'historical_nip05_receipts', 'nip05_receipts_without_queue', 'current_entitlement_credit_refs', 'case_count']
export const SCHEMA_SQL = `SELECT name,sql FROM sqlite_master WHERE type='table' AND name IN (${TABLES.map(t => `'${t}'`).join(',')}) ORDER BY name`
const COLUMNS_SQL = TABLES.map(t => `SELECT '${t}' AS table_name,name AS column_name FROM pragma_table_info('${t}')`).join(' UNION ALL ')
const quote = value => `'${String(value).replaceAll("'", "''")}'`
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function parseWranglerResult(raw) {
  const parsed = JSON.parse(raw)
  const entries = Array.isArray(parsed) ? parsed : [parsed]
  if (entries.length !== 1 || entries[0]?.success !== true || !Array.isArray(entries[0].results)) {
    throw new Error('Expected one successful Wrangler JSON query result')
  }
  return entries[0].results
}

export function inventoryQueries(columns) {
  const has = (table, col) => columns.get(table)?.has(col) ?? false
  const exists = table => (columns.get(table)?.size ?? 0) > 0
  const required = (table, names) => {
    if (exists(table) && names.some(name => !has(table, name))) throw new Error(`Unsupported ${table} schema`)
  }
  if (!exists('names')) throw new Error('Not a Flectos database: names table missing')
  required('names', ['invoice_id', 'status', 'updated_at'])
  required('entitlements', ['invoice_id', 'service', 'status', 'updated_at', 'payment_ref'])
  required('payment_reconciliation', ['payment_hash', 'service', 'created_at', 'attempts', 'resolved_at'])
  required('orphan_payments', ['payment_hash', 'service', 'created_at', 'received_sat'])
  required('nip05_settled_payments', ['payment_hash', 'settled_at'])
  const qcol = (name, fallback = 'NULL') => has('payment_reconciliation', name) ? name : fallback
  const emptyRefs = `SELECT NULL AS payment_hash,NULL AS service,NULL AS status,0 AS created_at WHERE 0`
  const names = `SELECT invoice_id AS payment_hash,'nip05' AS service,status,updated_at AS created_at FROM names WHERE invoice_id IS NOT NULL AND invoice_id NOT LIKE 'stub_%' AND status IN ('pending','active','grace')`
  const entitlements = exists('entitlements') ? `SELECT invoice_id AS payment_hash,service,status,updated_at AS created_at FROM entitlements WHERE invoice_id IS NOT NULL AND invoice_id NOT LIKE 'stub_%' AND status IN ('pending','active','grace')` : emptyRefs
  const queueFields = ['payment_hash', 'service', 'created_at', 'amount_sat', 'tier', 'duration_sec', 'terms_source', 'account_deleted', 'credited_at', 'resolved_at', 'attempts']
  const queue = exists('payment_reconciliation')
    ? `SELECT ${queueFields.map(c => `${qcol(c, c === 'terms_source' ? "'legacy_unknown'" : 'NULL')} AS ${c}`).join(',')} FROM payment_reconciliation`
    : `SELECT ${queueFields.map(c => `NULL AS ${c}`).join(',')} WHERE 0`
  const orphan = exists('orphan_payments') ? `SELECT payment_hash,service,created_at,received_sat FROM orphan_payments ${has('orphan_payments', 'resolved_at') ? 'WHERE resolved_at IS NULL' : ''}` : 'SELECT NULL AS payment_hash,NULL AS service,0 AS created_at,0 AS received_sat WHERE 0'
  const receipts = exists('nip05_settled_payments') ? 'SELECT payment_hash,settled_at FROM nip05_settled_payments' : 'SELECT NULL AS payment_hash,0 AS settled_at WHERE 0'
  const currentCredits = exists('entitlements') ? `SELECT payment_ref AS payment_hash,service,updated_at FROM entitlements WHERE payment_ref IS NOT NULL AND payment_ref NOT LIKE 'stub_%'` : 'SELECT NULL AS payment_hash,NULL AS service,0 AS updated_at WHERE 0'
  const cte = `WITH refs AS (${names} UNION ALL ${entitlements}),q AS (${queue}),orphans AS (${orphan}),receipts AS (${receipts}),current_credits AS (${currentCredits}),cases AS (
    SELECT 'queue:'||q.payment_hash AS case_key,q.payment_hash,q.service,
      CASE WHEN q.account_deleted=1 THEN 'deleted_account' WHEN q.terms_source='legacy_unknown' THEN 'legacy_unknown' ELSE 'snapshot' END AS category,
      q.created_at,q.amount_sat,q.tier,q.duration_sec,q.terms_source,q.account_deleted,q.credited_at,q.resolved_at,q.attempts,NULL AS received_sat,
      EXISTS(SELECT 1 FROM refs WHERE refs.payment_hash=q.payment_hash) AS has_live_reference FROM q
    UNION ALL SELECT 'missing:'||r.service||':'||r.payment_hash,r.payment_hash,r.service,'reference_without_queue',r.created_at,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,1 FROM refs r WHERE NOT EXISTS(SELECT 1 FROM q WHERE q.payment_hash=r.payment_hash)
    UNION ALL SELECT 'orphan:'||payment_hash,payment_hash,service,'open_orphan',created_at,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,received_sat,0 FROM orphans
    UNION ALL SELECT 'nip05_receipt:'||payment_hash,payment_hash,'nip05','historical_receipt_unverified',settled_at,NULL,NULL,NULL,NULL,NULL,settled_at,NULL,NULL,NULL,0 FROM receipts
    UNION ALL SELECT 'current_credit:'||service||':'||payment_hash,payment_hash,service,'current_entitlement_credit',updated_at,NULL,NULL,NULL,NULL,NULL,updated_at,NULL,NULL,NULL,0 FROM current_credits
  )`
  const summary = `${cte} SELECT
    (SELECT COUNT(*) FROM refs) AS live_references,
    (SELECT COUNT(*) FROM q) AS queue_rows,
    (SELECT COUNT(*) FROM refs r WHERE NOT EXISTS(SELECT 1 FROM q WHERE q.payment_hash=r.payment_hash)) AS missing_queue_refs,
    (SELECT COUNT(*) FROM q WHERE terms_source='legacy_unknown' AND credited_at IS NULL AND COALESCE(account_deleted,0)=0) AS legacy_without_credit_marker,
    (SELECT COUNT(*) FROM q WHERE terms_source='legacy_unknown' AND credited_at IS NULL AND COALESCE(account_deleted,0)=0 AND EXISTS(SELECT 1 FROM refs r WHERE r.payment_hash=q.payment_hash)) AS legacy_live_pending,
    (SELECT COUNT(*) FROM q WHERE credited_at IS NOT NULL) AS queue_credit_markers,
    (SELECT COUNT(*) FROM q WHERE account_deleted=1) AS deleted_account_queue_rows,
    (SELECT COUNT(*) FROM q WHERE attempts=0 AND NOT EXISTS(SELECT 1 FROM refs r WHERE r.payment_hash=q.payment_hash)) AS never_polled_without_current_reference,
    (SELECT COUNT(*) FROM q WHERE terms_source IN ('created','recovered_verified') AND (typeof(amount_sat)<>'integer' OR amount_sat<=0 OR tier IS NULL OR tier='' OR (duration_sec IS NOT NULL AND (typeof(duration_sec)<>'integer' OR duration_sec<=0)))) AS invalid_known_snapshots,
    (SELECT COUNT(*) FROM orphans) AS open_orphans,
    (SELECT COUNT(*) FROM receipts) AS historical_nip05_receipts,
    (SELECT COUNT(*) FROM receipts s WHERE NOT EXISTS(SELECT 1 FROM q WHERE q.payment_hash=s.payment_hash)) AS nip05_receipts_without_queue,
    (SELECT COUNT(*) FROM current_credits) AS current_entitlement_credit_refs,
    (SELECT COUNT(*) FROM cases) AS case_count`
  return {
    summary,
    page: (cursor, size) => {
      if (!Number.isInteger(size) || size < 1 || size > 1000) throw new Error('Page size must be 1..1000')
      return `${cte} SELECT * FROM cases WHERE case_key>${quote(cursor)} ORDER BY case_key COLLATE BINARY LIMIT ${size}`
    },
    termsSnapshotAvailable: ['amount_sat', 'tier', 'duration_sec', 'terms_source', 'account_deleted', 'credited_at', 'terms_proof_sha256'].every(c => has('payment_reconciliation', c)),
    queueAvailable: exists('payment_reconciliation'),
    orphanResolutionAvailable: has('orphan_payments', 'resolved_at'),
  }
}

export async function collectInvoiceInventory(query, { pageSize = 500, onPage = () => {}, now = () => new Date().toISOString() } = {}) {
  const startedAt = now()
  const schema = await query(SCHEMA_SQL)
  const columns = new Map(TABLES.map(t => [t, new Set()]))
  for (const row of await query(COLUMNS_SQL)) {
    if (!columns.has(row.table_name) || typeof row.column_name !== 'string') throw new Error('Malformed schema response')
    columns.get(row.table_name).add(row.column_name)
  }
  const plan = inventoryQueries(columns)
  const readSummary = async () => {
    const rows = await query(plan.summary)
    if (rows.length !== 1 || COUNTERS.some(key => !Number.isSafeInteger(rows[0]?.[key]) || rows[0][key] < 0)) throw new Error('Malformed inventory counters')
    return rows[0]
  }
  const summary = await readSummary()
  let cursor = '', count = 0
  for (;;) {
    const rows = await query(plan.page(cursor, pageSize))
    if (rows.length > pageSize || rows.some(row => typeof row.case_key !== 'string')) throw new Error('Malformed inventory page')
    if (!rows.length) break
    const last = rows.at(-1).case_key
    if (last === cursor) throw new Error('Inventory cursor did not advance')
    await onPage(rows)
    count += rows.length
    cursor = last
    if (rows.length < pageSize) break
  }
  const finalSummary = await readSummary()
  const finalSchema = await query(SCHEMA_SQL)
  if (digest(schema) !== digest(finalSchema)) throw new Error('Schema changed during inventory; repeat after writer drain')
  const countsChanged = digest(summary) !== digest(finalSummary)
  const blockers = []
  if (!plan.termsSnapshotAvailable) blockers.push('schema_before_or_incomplete_0024')
  if (summary.missing_queue_refs) blockers.push('live_references_without_queue')
  if (summary.legacy_live_pending) blockers.push('legacy_live_invoices_need_classification')
  if (summary.invalid_known_snapshots) blockers.push('invalid_snapshot_terms')
  if (countsChanged || count !== summary.case_count) blockers.push('data_changed_or_export_incomplete')
  return {
    format: 'flectos-invoice-inventory-v1', startedAt, finishedAt: now(),
    mode: 'read_only', deploymentApproved: false,
    schemaSha256: digest(schema),
    capabilities: { queue: plan.queueAvailable, terms0024: plan.termsSnapshotAvailable, orphanResolution: plan.orphanResolutionAvailable },
    summary, finalSummary, exportedCases: count, blockers,
    consistency: { countersChanged: countsChanged, caseCountMatches: count === summary.case_count, transactionalSnapshot: false },
    manualReviewRequired: ['original_terms_require_archived_evidence', 'entitlement_credits_before_current_payment_ref_not_reconstructible', 'historical_nip05_receipts_not_independently_validated', 'unreferenced_queue_rows_not_proven_unpresented', 'stable_counters_do_not_prove_snapshot_consistency', ...(!plan.orphanResolutionAvailable ? ['orphan_resolution_column_unavailable'] : [])],
  }
}

export function parseInventoryArgs(args) {
  if (args.includes('--help') || args.includes('-h')) return { help: true }
  const values = new Map(), flags = new Set()
  for (let i = 0; i < args.length; i++) {
    const key = args[i]
    if (['--local', '--remote'].includes(key)) { if (flags.has(key)) throw new Error('Duplicate flag'); flags.add(key); continue }
    if (!['--database', '--config', '--out', '--persist-to', '--page-size'].includes(key) || values.has(key) || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Unknown, duplicate or missing argument')
    values.set(key, args[++i])
  }
  if (flags.has('--local') && flags.has('--remote')) throw new Error('Choose local OR remote')
  for (const key of ['--database', '--config', '--out']) if (!values.get(key)) throw new Error(`${key} is required`)
  if (values.get('--database').startsWith('-')) throw new Error('Invalid database name')
  const pageSize = Number(values.get('--page-size') ?? 500)
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new Error('Page size must be 1..1000')
  if (flags.has('--remote') && values.has('--persist-to')) throw new Error('--persist-to is local only')
  return { database: values.get('--database'), config: resolve(values.get('--config')), out: resolve(values.get('--out')), persistTo: values.has('--persist-to') ? resolve(values.get('--persist-to')) : undefined, remote: flags.has('--remote'), pageSize }
}

export async function inventoryMain(args) {
  const options = parseInventoryArgs(args)
  if (options.help) {
    console.log('Usage: node scripts/invoice-terms-inventory.mjs --database NAME --config FILE --out NEW_DIRECTORY [--local | --remote] [--persist-to DIRECTORY] [--page-size 1..1000]\nDefault: local. Uses installed Wrangler; fixed SELECT/PRAGMA only. Exit 0 means collection completed, NOT release approved; exit 2 means collection failed. Output contains private payment references.')
    return
  }
  // Never overwrite previous evidence. Private files omit names, owners and external IDs.
  mkdirSync(options.out, { mode: 0o700 })
  const casesFile = resolve(options.out, 'cases.jsonl')
  writeFileSync(casesFile, '', { mode: 0o600, flag: 'wx' })
  const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url))
  const query = sql => {
    const command = [wrangler, 'd1', 'execute', options.database, options.remote ? '--remote' : '--local', '--config', options.config, '--json', '--command', sql]
    if (options.persistTo) command.push('--persist-to', options.persistTo)
    let raw
    try { raw = execFileSync(process.execPath, command, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } }) }
    catch { throw new Error('Wrangler inventory query failed; no successful inventory was produced') }
    return parseWranglerResult(raw)
  }
  const report = await collectInvoiceInventory(query, { pageSize: options.pageSize, onPage: rows => appendFileSync(casesFile, rows.map(row => JSON.stringify(row)).join('\n') + '\n') })
  report.target = { database: options.database, config: options.config, remote: options.remote }
  writeFileSync(resolve(options.out, 'summary.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  console.log(JSON.stringify({ status: 'inventory_collected', remote: options.remote, summary: report.summary, blockers: report.blockers, deploymentApproved: false }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  inventoryMain(process.argv.slice(2)).catch(error => { console.error(`Inventory failed: ${error.message}`); process.exitCode = 2 })
}
