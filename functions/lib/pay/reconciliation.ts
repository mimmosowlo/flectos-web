import type { LightningProvider } from '../lightning'
import { settleByPaymentHash } from '../settle'
import { settleGeneric } from './settle'

interface Invoice { payment_hash: string; service: string; attempts: number }
export interface ReconciliationSummary { checked: number; credited: number; paid: number; failed: number }

/** A bounded due queue, rather than the first 50 live reservations on every run.
 * Only paid outcomes are terminal. Missing/unpaid/provider-error outcomes remain
 * retryable even after maintenance frees the associated reservation.
 */
const UNPAID_ARCHIVE_AGE_SEC = 7 * 24 * 3600
const UNPAID_ARCHIVE_MIN_ATTEMPTS = 24

export async function reconcilePayments(db: D1Database, provider: LightningProvider, now: number, options: { budgetMs?: number; lookupTimeoutMs?: number; clock?: () => number } = {}): Promise<ReconciliationSummary> {
  const clock = options.clock ?? (() => performance.now())
  const deadline = clock() + (options.budgetMs ?? 15_000)
  const summary = { checked: 0, credited: 0, paid: 0, failed: 0 }
  // Archivia invoice scadute/non pagate molto vecchie con abbastanza tentativi falliti.
  await db.prepare(
    'UPDATE payment_reconciliation SET resolved_at = ? ' +
    'WHERE resolved_at IS NULL AND created_at < ? AND attempts >= ? AND lease_until <= ?',
  ).bind(now, now - UNPAID_ARCHIVE_AGE_SEC, UNPAID_ARCHIVE_MIN_ATTEMPTS, now).run()
  const rows = await db.prepare(
    `WITH fresh AS (
       SELECT payment_hash,service,attempts FROM payment_reconciliation
       WHERE resolved_at IS NULL AND next_attempt_at<=? AND lease_until<=? AND attempts=0
       ORDER BY created_at DESC,payment_hash LIMIT 25
     ), due AS (
       SELECT payment_hash,service,attempts FROM payment_reconciliation
       WHERE resolved_at IS NULL AND next_attempt_at<=? AND lease_until<=?
         AND payment_hash NOT IN (SELECT payment_hash FROM fresh)
       ORDER BY next_attempt_at,created_at,payment_hash LIMIT 50
     ) SELECT * FROM fresh UNION ALL SELECT * FROM due LIMIT 50`,
  ).bind(now, now, now, now).all<Invoice>()
  for (const row of rows.results ?? []) {
    if (clock() >= deadline) break
    const token = crypto.randomUUID()
    const claimed = await db.prepare(
      'UPDATE payment_reconciliation SET lease_token=?, lease_until=? ' +
      'WHERE payment_hash=? AND resolved_at IS NULL AND next_attempt_at <= ? AND lease_until <= ?',
    ).bind(token, now + 120, row.payment_hash, now, now).run()
    if (!claimed.meta.changes) continue
    summary.checked++
    let resolvedAt: number | null = null
    try {
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const bounded: LightningProvider = { ...provider, getIncomingPayment: hash => {
        const timeout = new Promise<never>((_,reject) => {
          timer = setTimeout(() => { controller.abort(); reject(new Error('provider lookup timeout')) },
            Math.max(1,Math.min(options.lookupTimeoutMs ?? 5_000,deadline-clock())))
        })
        return Promise.race([provider.getIncomingPayment(hash,controller.signal),timeout]).finally(() => { if (timer !== undefined) clearTimeout(timer) })
      } }
      const result = row.service === 'nip05'
        ? await settleByPaymentHash(db, bounded, row.payment_hash, now)
        : await settleGeneric(db, bounded, row.payment_hash, now)
      if (result !== 'not_paid') { resolvedAt = now; summary.paid++ }
      if (result === 'activated' || result === 'renewed') summary.credited++
    } catch { summary.failed++ }
    const delay = Math.min(3600, 60 * 2 ** Math.min(row.attempts, 6))
    await db.prepare(
      'UPDATE payment_reconciliation SET resolved_at=?, next_attempt_at=?, attempts=attempts+1, lease_token=NULL, lease_until=0 ' +
      'WHERE payment_hash=? AND lease_token=?',
    ).bind(resolvedAt, now + delay, row.payment_hash, token).run()
  }
  return summary
}
