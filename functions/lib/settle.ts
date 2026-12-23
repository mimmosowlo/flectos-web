// Conferma pagamento -> attivazione/rinnovo del nome. Condiviso tra ln-webhook
// (trigger) e cron (riconciliazione). La verità è phoenixd: si interroga sempre
// getIncomingPayment, non ci si fida del body del webhook.

import { getName } from './db'
import { type LightningProvider, type IncomingPayment } from './lightning'
import { getInvoiceTerms, knownTerms, nip05Expiry } from './pay/terms'
import { parseExternalId } from './pay/externalId'
import { recordOrphanPayment } from './pay/orphans'

export type SettleResult = 'activated' | 'renewed' | 'ignored' | 'not_paid' | 'unknown'

/**
 * Verifica su phoenixd che `paymentHash` sia pagato e, in caso, applica
 * l'effetto alla entry collegata (via externalId + invoice_id sul row).
 *
 * Idempotente: la WHERE ha `AND invoice_id=?`, quindi una seconda esecuzione
 * (webhook ritentato + cron) non riapplica nulla. Se l'UPDATE tocca 0 righe la
 * riga è cambiata sotto (un'altra reserve/settle ha vinto): NON si dichiara un
 * successo falso, si risponde `ignored` e l'incasso viene registrato come orfano
 * se non risulta già accreditato (FL-02).
 */
export async function settleByPaymentHash(
  db: D1Database,
  provider: LightningProvider,
  paymentHash: string,
  now: number,
  incoming?: IncomingPayment,
): Promise<SettleResult> {
  const pay = incoming ?? await provider.getIncomingPayment(paymentHash)
  if (!pay || !pay.isPaid) return 'not_paid'

  // Record only real paid-but-uncredited invoices. The exact credit ledger
  // distinguishes a repeated webhook from a replaced renewal even while the
  // name is active; current status alone never proves a payment was credited.
  const registraOrfano = (result: string, extra: { name?: string; tier?: string } = {}) =>
    recordOrphanPayment(db, {
      paymentHash,
      receivedSat: pay.receivedSat,
      externalId: pay.externalId,
      service: 'nip05',
      name: extra.name,
      tier: extra.tier,
      result,
      now,
    })

  // La registrazione è atomica all'UPDATE tramite il trigger di migration
  // 0018. Copre anche webhook in ritardo dopo rinnovi successivi: guardare
  // soltanto lo stato attuale del nome non identifica il pagamento accreditato.
  const giaAccreditato = async () => !!(await db.prepare(
    'SELECT payment_hash FROM nip05_settled_payments WHERE payment_hash = ?',
  ).bind(paymentHash).first())

  // parseExternalId ora è generico: accetta legacy 3-parti (invoice in volo) E
  // il nuovo flectos:nip05:<name>:<tier>. Qui gestiamo solo i pagamenti NIP-05.
  const parsed = parseExternalId(pay.externalId)
  if (!parsed || parsed.service !== 'nip05') {
    await registraOrfano('unknown')
    return 'unknown'
  }

  const terms = await getInvoiceTerms(db, paymentHash)
  if (terms?.credited_at != null || await giaAccreditato()) return 'ignored'
  if (terms?.account_deleted) {
    await registraOrfano('account_deleted')
    return 'ignored'
  }
  const row = await getName(db, parsed.name)
  if (!row) {
    await registraOrfano('unknown', { name: parsed.name, tier: parsed.tier })
    return 'unknown'
  }
  // Il row deve essere in attesa proprio di QUESTA invoice. Un mismatch significa
  // che una prenotazione successiva ha sovrascritto invoice_id (FL-02): il
  // pagamento è arrivato e nessuno lo accrediterà più. Only the credit ledger
  // can identify an already credited payment, regardless of the current status.
  if (row.invoice_id !== paymentHash) {
    if (await giaAccreditato()) return 'ignored'
    await registraOrfano('ignored', { name: parsed.name, tier: parsed.tier })
    return 'ignored'
  }
  // Pagamento insufficiente per il tier richiesto: incassato ma non accreditato.
  if (!knownTerms(terms) || terms.service !== 'nip05' || terms.name !== parsed.name ||
      terms.pubkey_hex !== row.pubkey_hex || terms.tier !== parsed.tier) {
    await registraOrfano('terms_unknown', { name: parsed.name, tier: parsed.tier })
    return 'unknown'
  }
  if (pay.receivedSat < terms.amount_sat) {
    await registraOrfano('ignored', { name: parsed.name, tier: parsed.tier })
    return 'ignored'
  }

  if (row.status === 'pending') {
    const expiresAt = nip05Expiry(terms, now)
    const res = await db
      .prepare(
        "UPDATE names SET status='active', tier=?, expires_at=?, reserved_until=NULL, " +
          'grace_until=NULL, invoice_id=NULL, updated_at=? WHERE name=? AND invoice_id=? AND status=? AND EXISTS (SELECT 1 FROM payment_reconciliation WHERE payment_hash=? AND account_deleted=0)',
      )
      .bind(parsed.tier, expiresAt, now, parsed.name, paymentHash, row.status, paymentHash)
      .run()
    if ((res.meta.changes ?? 0) === 0) {
      if (await giaAccreditato()) return 'ignored'
      await registraOrfano('ignored', { name: parsed.name, tier: parsed.tier })
      return 'ignored'
    }
    return 'activated'
  }

  if (row.status === 'active' || row.status === 'grace') {
    // Rinnovo: estende dalla scadenza attuale se ancora attivo, altrimenti da ora.
    const base = row.status === 'active' && row.expires_at && row.expires_at > now ? row.expires_at : now
    const expiresAt = nip05Expiry(terms, base)
    const res = await db
      .prepare(
        "UPDATE names SET status='active', tier=?, expires_at=?, grace_until=NULL, " +
          'invoice_id=NULL, reminded_stage=NULL, updated_at=? WHERE name=? AND invoice_id=? AND status=? AND EXISTS (SELECT 1 FROM payment_reconciliation WHERE payment_hash=? AND account_deleted=0)',
      )
      .bind(parsed.tier, expiresAt, now, parsed.name, paymentHash, row.status, paymentHash)
      .run()
    if ((res.meta.changes ?? 0) === 0) {
      if (await giaAccreditato()) return 'ignored'
      await registraOrfano('ignored', { name: parsed.name, tier: parsed.tier })
      return 'ignored'
    }
    return 'renewed'
  }

  await registraOrfano('ignored', { name: parsed.name, tier: parsed.tier })
  return 'ignored'
}
