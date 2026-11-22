// Conferma pagamento -> attivazione/rinnovo dell'entitlement. Come per NIP-05,
// la verità è phoenixd (getIncomingPayment), MAI il body del webhook: il webhook
// è solo un trigger. Instrada su `service`: se l'externalId è NIP-05, delega al
// lifecycle nomi; entrambi usano i termini immutabili della fattura.
// Spec: design interno Fase 0 (payment rail generico) §5.1.

import type { LightningProvider } from '../lightning'
import { settleByPaymentHash, type SettleResult } from '../settle'
import { getInvoiceTerms, knownTerms } from './terms'
import { parseExternalId } from './externalId'
import { getEntitlement, type EntitlementRow } from './entitlement'
import { recordOrphanPayment } from './orphans'
import { LIFETIME_SENTINEL, type Service, type TierDef } from './services'

export interface SettlementPlan {
  result: SettleResult
  /** Se presente, i valori da scrivere sulla riga (sempre status='active'). */
  apply?: { tier: string; paid_until: number; payment_ref: string }
}

/**
 * Esito del settle con l'informazione che il solo `SettleResult` perde: phoenixd
 * ha confermato l'incasso? Serve a reserve (per non sovrascrivere un'invoice già
 * pagata) e alla rete degli orfani (per registrare solo incassi REALI).
 */
export interface SettleOutcome {
  result: SettleResult
  paid: boolean
}

function paidUntilFrom(def: TierDef, fromSec: number): number {
  return def.durationSec === null ? LIFETIME_SENTINEL : fromSec + def.durationSec
}

/**
 * Decisione PURA di settlement (nessun DB): dato lo stato della riga, il tier
 * pagato e l'importo ricevuto, dice cosa fare. Idempotente per costruzione: il
 * mismatch `invoice_id !== paymentHash` (già NULL dopo un primo settle) produce
 * `ignored`, quindi un secondo webhook per lo stesso hash non riapplica nulla.
 * Testabile da sola.
 */
export function planEntitlementSettlement(
  row: EntitlementRow | null,
  def: TierDef | null,
  tier: string,
  receivedSat: number,
  paymentHash: string,
  now: number,
): SettlementPlan {
  if (!def) return { result: 'unknown' }        // original invoice terms unavailable
  if (!row) return { result: 'unknown' }
  // La riga deve attendere PROPRIO questa invoice (guardia di idempotenza).
  if (row.invoice_id !== paymentHash) return { result: 'ignored' }
  if (receivedSat < def.priceSat) return { result: 'ignored' }

  if (row.status === 'pending') {
    // Prima attivazione: il periodo parte da adesso.
    return { result: 'activated', apply: { tier, paid_until: paidUntilFrom(def, now), payment_ref: paymentHash } }
  }
  if (row.status === 'active' || row.status === 'grace') {
    // Rinnovo: estende dalla scadenza attuale se ancora futura (no tempo perso),
    // altrimenti da adesso (era in grace o appena scaduto).
    const base = row.paid_until && row.paid_until > now ? row.paid_until : now
    return { result: 'renewed', apply: { tier, paid_until: paidUntilFrom(def, base), payment_ref: paymentHash } }
  }
  // status 'expired' con un'invoice pendente residua: non riattiviamo qui (un
  // nuovo acquisto passa da reserve -> pending). Difensivo, normalmente irraggiungibile.
  return { result: 'ignored' }
}

/**
 * Verifica su phoenixd che `paymentHash` sia pagato e applica l'effetto.
 * NIP-05 -> delega a settleByPaymentHash riusando la stessa risposta verificata.
 *
 * `settleGenericOutcome` è la versione che dice anche SE phoenixd ha incassato:
 * il chiamante che deve decidere se sovrascrivere un'invoice pendente (reserve)
 * non può ricavarlo dal solo `SettleResult` (`ignored` copre sia "importo
 * sbagliato" sia "riga già saldata", e in entrambi i casi il denaro è entrato).
 */
export async function settleGeneric(
  db: D1Database,
  provider: LightningProvider,
  paymentHash: string,
  now: number,
): Promise<SettleResult> {
  return (await settleGenericOutcome(db, provider, paymentHash, now)).result
}

export async function settleGenericOutcome(
  db: D1Database,
  provider: LightningProvider,
  paymentHash: string,
  now: number,
): Promise<SettleOutcome> {
  const pay = await provider.getIncomingPayment(paymentHash)
  if (!pay || !pay.isPaid) return { result: 'not_paid', paid: false }

  const parsed = parseExternalId(pay.externalId)
  if (!parsed) {
    // Pagato ma non attribuibile a nessuna riga: nessuno lo accrediterà mai.
    await recordOrphanPayment(db, {
      paymentHash,
      receivedSat: pay.receivedSat,
      externalId: pay.externalId,
      result: 'unknown',
      now,
    })
    return { result: 'unknown', paid: true }
  }

  // Routing: i pagamenti NIP-05 restano gestiti dal loro lifecycle, che
  // registra il proprio orfano (functions/lib/settle.ts).
  if (parsed.service === 'nip05') {
    return { result: await settleByPaymentHash(db, provider, paymentHash, now, pay), paid: true }
  }

  const service: Service = parsed.service
  const orphan = {
    paymentHash,
    receivedSat: pay.receivedSat,
    externalId: pay.externalId,
    service,
    pubkeyHex: parsed.pubkey,
    tier: parsed.tier,
    now,
  }

  const terms = await getInvoiceTerms(db, paymentHash)
  if (terms?.credited_at != null) return { result: 'ignored', paid: true }
  if (terms?.account_deleted) {
    await recordOrphanPayment(db, { ...orphan, result: 'account_deleted' })
    return { result: 'ignored', paid: true }
  }
  const def: TierDef | null = knownTerms(terms) && terms.service === service &&
    terms.pubkey_hex === parsed.pubkey && terms.tier === parsed.tier
    ? { priceSat: terms.amount_sat, durationSec: terms.duration_sec, reminderDaysBefore: [] } : null
  const row = await getEntitlement(db, parsed.pubkey, service)
  const plan = planEntitlementSettlement(row, def, parsed.tier, pay.receivedSat, paymentHash, now)

  if (plan.apply) {
    // reminded_stage sempre azzerato: sui pending è già NULL (no-op), su un
    // rinnovo riparte il ciclo di reminder. Guardia idempotenza nella WHERE.
    const res = await db
      .prepare(
        "UPDATE entitlements SET status='active', tier=?, paid_until=?, grace_until=NULL, " +
          'reserved_until=NULL, invoice_id=NULL, bolt11=NULL, payment_ref=?, reminded_stage=NULL, updated_at=? ' +
          'WHERE pubkey_hex=? AND service=? AND invoice_id=? AND EXISTS (SELECT 1 FROM payment_reconciliation WHERE payment_hash=? AND account_deleted=0)',
      )
      .bind(plan.apply.tier, plan.apply.paid_until, plan.apply.payment_ref, now, parsed.pubkey, service, paymentHash, paymentHash)
      .run()

    // 0 righe = la riga è cambiata tra la lettura e la scrittura. Non è un
    // successo. O è un webhook ritentato dopo un settle riuscito (payment_ref
    // già uguale: idempotenza che funziona, non un orfano), o è un incasso che
    // nessuno ha accreditato e va registrato.
    if ((res.meta.changes ?? 0) === 0) {
      const after = await getEntitlement(db, parsed.pubkey, service)
      if (after?.payment_ref !== paymentHash) {
        await recordOrphanPayment(db, { ...orphan, result: 'ignored' })
      }
      return { result: 'ignored', paid: true }
    }
    return { result: plan.result, paid: true }
  }

  if (plan.result === 'ignored' || plan.result === 'unknown') {
    // `payment_ref` uguale all'hash significa che questo stesso pagamento è già
    // stato accreditato: è la ripetizione di un webhook, non un orfano.
    if (row?.payment_ref !== paymentHash) {
      await recordOrphanPayment(db, { ...orphan, result: plan.result })
    }
  }

  return { result: plan.result, paid: true }
}
