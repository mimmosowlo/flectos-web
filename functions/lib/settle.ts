// Conferma pagamento -> attivazione/rinnovo del nome. Condiviso tra ln-webhook
// (trigger) e cron (riconciliazione). La verità è phoenixd: si interroga sempre
// getIncomingPayment, non ci si fida del body del webhook.

import { getName } from './db'
import { tierToExpiry } from './lifecycle'
import { priceForTier, type LightningProvider } from './lightning'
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
): Promise<SettleResult> {
  const pay = await provider.getIncomingPayment(paymentHash)
  if (!pay || !pay.isPaid) return 'not_paid'

  // L'orfano si registra solo per gli esiti che scartano un pagamento REALE
  // (`ignored`/`unknown` con `isPaid` vero). `names` non ha un payment_ref,
  // quindi un webhook ritentato dopo un settle riuscito non è distinguibile con
  // certezza: si evita il falso allarme richiedendo che il nome non sia già
  // `active`. Vedi pay/orphans.ts per la semantica della tabella.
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

  const row = await getName(db, parsed.name)
  if (!row) {
    await registraOrfano('unknown', { name: parsed.name, tier: parsed.tier })
    return 'unknown'
  }
  // Il row deve essere in attesa proprio di QUESTA invoice. Un mismatch significa
  // che una prenotazione successiva ha sovrascritto invoice_id (FL-02): il
  // pagamento è arrivato e nessuno lo accrediterà più. Si registra, tranne
  // quando il nome è già `active` (webhook ritentato su un settle riuscito).
  if (row.invoice_id !== paymentHash) {
    if (await giaAccreditato()) return 'ignored'
    if (row.status !== 'active') await registraOrfano('ignored', { name: parsed.name, tier: parsed.tier })
    return 'ignored'
  }
  // Pagamento insufficiente per il tier richiesto: incassato ma non accreditato.
  if (pay.receivedSat < priceForTier(parsed.tier)) {
    await registraOrfano('ignored', { name: parsed.name, tier: parsed.tier })
    return 'ignored'
  }

  if (row.status === 'pending') {
    const expiresAt = tierToExpiry(parsed.tier, now)
    const res = await db
      .prepare(
        "UPDATE names SET status='active', tier=?, expires_at=?, reserved_until=NULL, " +
          'grace_until=NULL, invoice_id=NULL, updated_at=? WHERE name=? AND invoice_id=? AND status=?',
      )
      .bind(parsed.tier, expiresAt, now, parsed.name, paymentHash, row.status)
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
    const expiresAt = tierToExpiry(parsed.tier, base)
    const res = await db
      .prepare(
        "UPDATE names SET status='active', tier=?, expires_at=?, grace_until=NULL, " +
          'invoice_id=NULL, reminded_stage=NULL, updated_at=? WHERE name=? AND invoice_id=? AND status=?',
      )
      .bind(parsed.tier, expiresAt, now, parsed.name, paymentHash, row.status)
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
