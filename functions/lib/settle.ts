// Conferma pagamento -> attivazione/rinnovo del nome. Condiviso tra ln-webhook
// (trigger) e cron (riconciliazione). La verità è phoenixd: si interroga sempre
// getIncomingPayment, non ci si fida del body del webhook.

import { getName } from './db'
import { tierToExpiry } from './lifecycle'
import { priceForTier, type LightningProvider } from './lightning'
import { parseExternalId } from './pay/externalId'

export type SettleResult = 'activated' | 'renewed' | 'ignored' | 'not_paid' | 'unknown'

/**
 * Verifica su phoenixd che `paymentHash` sia pagato e, in caso, applica
 * l'effetto alla entry collegata (via externalId + invoice_id sul row).
 * Idempotente: l'UPDATE ha `AND invoice_id=?`, quindi una seconda esecuzione
 * (webhook ritentato + cron) non riapplica nulla.
 */
export async function settleByPaymentHash(
  db: D1Database,
  provider: LightningProvider,
  paymentHash: string,
  now: number,
): Promise<SettleResult> {
  const pay = await provider.getIncomingPayment(paymentHash)
  if (!pay || !pay.isPaid) return 'not_paid'

  // parseExternalId ora è generico: accetta legacy 3-parti (invoice in volo) E
  // il nuovo flectos:nip05:<name>:<tier>. Qui gestiamo solo i pagamenti NIP-05.
  const parsed = parseExternalId(pay.externalId)
  if (!parsed || parsed.service !== 'nip05') return 'unknown'

  const row = await getName(db, parsed.name)
  if (!row) return 'unknown'
  // Il row deve essere in attesa proprio di QUESTA invoice.
  if (row.invoice_id !== paymentHash) return 'ignored'
  // Pagamento sufficiente per il tier richiesto.
  if (pay.receivedSat < priceForTier(parsed.tier)) return 'ignored'

  if (row.status === 'pending') {
    const expiresAt = tierToExpiry(parsed.tier, now)
    await db
      .prepare(
        "UPDATE names SET status='active', tier=?, expires_at=?, reserved_until=NULL, " +
          'grace_until=NULL, invoice_id=NULL, updated_at=? WHERE name=? AND invoice_id=?',
      )
      .bind(parsed.tier, expiresAt, now, parsed.name, paymentHash)
      .run()
    return 'activated'
  }

  if (row.status === 'active' || row.status === 'grace') {
    // Rinnovo: estende dalla scadenza attuale se ancora attivo, altrimenti da ora.
    const base = row.status === 'active' && row.expires_at && row.expires_at > now ? row.expires_at : now
    const expiresAt = tierToExpiry(parsed.tier, base)
    await db
      .prepare(
        "UPDATE names SET status='active', tier=?, expires_at=?, grace_until=NULL, " +
          'invoice_id=NULL, reminded_stage=NULL, updated_at=? WHERE name=? AND invoice_id=?',
      )
      .bind(parsed.tier, expiresAt, now, parsed.name, paymentHash)
      .run()
    return 'renewed'
  }

  return 'ignored'
}
