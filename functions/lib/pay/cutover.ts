// Cutover helpers for the invoice-terms migration.
//
// The pause switch is deliberately separate from settlement: during the
// cutover window reserve/renew must stop minting new provider invoices, while
// webhooks and cron must still be able to settle invoices already in flight.
import type { Env } from '../db'
import { CODICI } from '../codici'
import { corpoErrore } from '../errore'

const TRUTHY = new Set(['1', 'true', 'yes', 'on'])

export function invoiceCreationPaused(env: Pick<Env, 'INVOICE_CREATION_PAUSED'>): boolean {
  const value = env.INVOICE_CREATION_PAUSED?.trim().toLowerCase()
  return value !== undefined && TRUTHY.has(value)
}

/** 503 with a short Retry-After: clients must not start a new invoice. */
export function invoicePausedResponse(): Response {
  return new Response(JSON.stringify(corpoErrore(CODICI.INVOICE_CREATION_PAUSED)), {
    status: 503,
    headers: {
      'Content-Type': 'application/json',
      'Retry-After': '120',
    },
  })
}

export interface InvoiceCutoverInventory {
  /** Legacy invoices whose hash is still referenced by a name/entitlement. */
  legacy_pending: number
  /** Live name/entitlement references with no payment_reconciliation row. */
  missing_queue_refs: number
  /** Legacy hashes never proven credited, including old expired attempts. */
  legacy_uncredited: number
  /** Legacy hashes already credited (kept as financial history). */
  legacy_credited: number
  /** Money cases that still need an operator decision. */
  open_orphans: number
}

export async function readInvoiceCutoverInventory(db: D1Database): Promise<InvoiceCutoverInventory> {
  const row = await db.prepare(`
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
  `).first<{
    legacy_total: number
    legacy_credited: number
    legacy_uncredited: number
    legacy_pending: number
    missing_queue_refs: number
    open_orphans: number
  }>()

  return {
    legacy_pending: Number(row?.legacy_pending ?? 0),
    missing_queue_refs: Number(row?.missing_queue_refs ?? 0),
    legacy_uncredited: Number(row?.legacy_uncredited ?? 0),
    legacy_credited: Number(row?.legacy_credited ?? 0),
    open_orphans: Number(row?.open_orphans ?? 0),
  }
}

/** A non-zero pending/missing-ref count means the cutover is not drained yet. */
export function invoiceCutoverBlockers(inventory: InvoiceCutoverInventory): string[] {
  const blockers: string[] = []
  if (inventory.legacy_pending > 0) {
    blockers.push(`${inventory.legacy_pending} legacy invoice(s) still referenced by a pending/active row`)
  }
  if (inventory.missing_queue_refs > 0) {
    blockers.push(`${inventory.missing_queue_refs} live invoice reference(s) have no payment_reconciliation row`)
  }
  return blockers
}
