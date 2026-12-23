#!/usr/bin/env node
// Read-only cutover preflight. Run it before enabling the new invoice code.
//
// Usage:
//   node scripts/invoice-terms-preflight.mjs <d1-database-name> [--local]
//
// Default is --remote. The command never writes: it only counts legacy rows
// whose hash is still referenced by a pending/active name or entitlement.
// Exit 1 means "do not cut over yet"; exit 2 means "could not inspect".
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node scripts/invoice-terms-preflight.mjs <d1-database-name> [--local]')
  process.exit(0)
}
const database = args.find(arg => !arg.startsWith('--')) ?? process.env.D1_DATABASE_NAME
if (!database) {
  console.error('Missing D1 database name (argument or D1_DATABASE_NAME).')
  process.exit(2)
}
const target = args.includes('--local') ? '--local' : '--remote'

const sql = `
  SELECT
    (SELECT COUNT(*) FROM payment_reconciliation
      WHERE terms_source='legacy_unknown') AS legacy_total,
    (SELECT COUNT(*) FROM payment_reconciliation
      WHERE terms_source='legacy_unknown' AND credited_at IS NOT NULL) AS legacy_credited,
    (SELECT COUNT(*) FROM payment_reconciliation
      WHERE terms_source='legacy_unknown' AND credited_at IS NULL AND account_deleted=0) AS legacy_uncredited,
    (SELECT COUNT(*) FROM payment_reconciliation p
      WHERE p.terms_source='legacy_unknown' AND p.credited_at IS NULL AND p.account_deleted=0
        AND (
          EXISTS (SELECT 1 FROM names n
            WHERE n.invoice_id=p.payment_hash AND n.status IN ('pending','active','grace'))
          OR EXISTS (SELECT 1 FROM entitlements e
            WHERE e.invoice_id=p.payment_hash AND e.status IN ('pending','active','grace'))
        )) AS legacy_pending,
    (SELECT COUNT(*) FROM names n
      WHERE n.invoice_id IS NOT NULL AND n.invoice_id NOT LIKE 'stub_%'
        AND n.status IN ('pending','active','grace')
        AND NOT EXISTS (SELECT 1 FROM payment_reconciliation p WHERE p.payment_hash=n.invoice_id))
    + (SELECT COUNT(*) FROM entitlements e
      WHERE e.invoice_id IS NOT NULL AND e.invoice_id NOT LIKE 'stub_%'
        AND e.status IN ('pending','active','grace')
        AND NOT EXISTS (SELECT 1 FROM payment_reconciliation p WHERE p.payment_hash=e.invoice_id))
      AS missing_queue_refs,
    (SELECT COUNT(*) FROM orphan_payments
      WHERE resolved_at IS NULL) AS open_orphans
`

let raw
try {
  raw = execFileSync('npx', ['wrangler', 'd1', 'execute', database, target, '--json', '--command', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
} catch {
  console.error('Preflight failed: wrangler could not inspect D1.')
  process.exit(2)
}

let parsed
try {
  parsed = JSON.parse(raw)
} catch {
  console.error('Preflight failed: wrangler did not return JSON.')
  process.exit(2)
}
const row = Array.isArray(parsed) ? parsed[0]?.results?.[0] : parsed?.results?.[0]
if (!row) {
  console.error('Preflight failed: the inventory query returned no row.')
  process.exit(2)
}
const result = {
  legacy_total: Number(row.legacy_total ?? 0),
  legacy_pending: Number(row.legacy_pending ?? 0),
  missing_queue_refs: Number(row.missing_queue_refs ?? 0),
  legacy_uncredited: Number(row.legacy_uncredited ?? 0),
  legacy_credited: Number(row.legacy_credited ?? 0),
  open_orphans: Number(row.open_orphans ?? 0),
}
console.log(JSON.stringify(result, null, 2))
if (result.legacy_pending > 0) {
  console.error(`BLOCKED: ${result.legacy_pending} legacy invoice(s) are still referenced by a pending/active row.`)
  process.exit(1)
}
if (result.missing_queue_refs > 0) {
  console.error(`BLOCKED: ${result.missing_queue_refs} live invoice reference(s) have no payment_reconciliation row.`)
  process.exit(1)
}
if (result.legacy_uncredited > 0 || result.open_orphans > 0) {
  console.warn(
    `WARNING: ${result.legacy_uncredited} uncredited legacy row(s), ${result.open_orphans} open orphan(s). ` +
    'Classify them manually before closing the cutover.',
  )
}
console.log('Cutover preflight passed: no live legacy pending invoice.')
