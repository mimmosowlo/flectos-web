// Conferma pagamento -> attivazione/rinnovo dell'entitlement. Come per NIP-05,
// la verità è phoenixd (getIncomingPayment), MAI il body del webhook: il webhook
// è solo un trigger. Instrada su `service`: se l'externalId è NIP-05, delega al
// lifecycle esistente (invariato); altrimenti agisce sulla tabella entitlements.
// Spec: design interno Fase 0 (payment rail generico) §5.1.

import type { LightningProvider } from '../lightning'
import { settleByPaymentHash, type SettleResult } from '../settle'
import { parseExternalId } from './externalId'
import { getEntitlement, type EntitlementRow } from './entitlement'
import { getTierDef, LIFETIME_SENTINEL, type Service, type TierDef } from './services'

export interface SettlementPlan {
  result: SettleResult
  /** Se presente, i valori da scrivere sulla riga (sempre status='active'). */
  apply?: { tier: string; paid_until: number; payment_ref: string }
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
  if (!def) return { result: 'unknown' }        // tier non nel registry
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
 * NIP-05 -> delega a settleByPaymentHash (comportamento invariato).
 */
export async function settleGeneric(
  db: D1Database,
  provider: LightningProvider,
  paymentHash: string,
  now: number,
): Promise<SettleResult> {
  const pay = await provider.getIncomingPayment(paymentHash)
  if (!pay || !pay.isPaid) return 'not_paid'

  const parsed = parseExternalId(pay.externalId)
  if (!parsed) return 'unknown'

  // Routing: i pagamenti NIP-05 restano gestiti dal loro lifecycle.
  if (parsed.service === 'nip05') {
    return settleByPaymentHash(db, provider, paymentHash, now)
  }

  const service: Service = parsed.service
  const def = getTierDef(service, parsed.tier)
  const row = await getEntitlement(db, parsed.pubkey, service)
  const plan = planEntitlementSettlement(row, def, parsed.tier, pay.receivedSat, paymentHash, now)

  if (plan.apply) {
    // reminded_stage sempre azzerato: sui pending è già NULL (no-op), su un
    // rinnovo riparte il ciclo di reminder. Guardia idempotenza nella WHERE.
    await db
      .prepare(
        "UPDATE entitlements SET status='active', tier=?, paid_until=?, grace_until=NULL, " +
          'reserved_until=NULL, invoice_id=NULL, payment_ref=?, reminded_stage=NULL, updated_at=? ' +
          'WHERE pubkey_hex=? AND service=? AND invoice_id=?',
      )
      .bind(plan.apply.tier, plan.apply.paid_until, plan.apply.payment_ref, now, parsed.pubkey, service, paymentHash)
      .run()
  }

  return plan.result
}
