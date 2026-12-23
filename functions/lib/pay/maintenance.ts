// Manutenzione del ciclo di vita degli entitlement (idempotente, sicura a ogni
// esecuzione). Chiamata dal cron. NIENTE pool/reclaim (quello è di NIP-05/names):
// qui solo transizioni di stato. Il gating è già time-based e non dipende da
// questa passata (evaluateEntitlement calcola il grace dal registry); qui si
// tiene solo pulita la colonna `status` per query e reminder.
// Spec: design interno Fase 0 (payment rail generico) §5.2.

import { getService, ALL_SERVICES } from './services'

export interface EntitlementMaintenanceSummary {
  freed_pending: number   // pending scaduti (invoice mai pagata) rimossi
  moved_to_grace: number  // active scaduti passati a grace (service con graceSec>0)
  expired: number         // passati a expired (active con graceSec=0 + grace scaduti)
}

export async function runEntitlementMaintenance(
  db: D1Database,
  now: number,
): Promise<EntitlementMaintenanceSummary> {
  // 1. pending con TTL scaduto e mai pagati -> rimossi (rumore, non storia).
  const freedPending = await db
    .prepare("DELETE FROM entitlements WHERE status='pending' AND reserved_until IS NOT NULL AND reserved_until <= ?")
    .bind(now)
    .run()

  // 2. active scaduti: -> grace (graceSec>0) oppure dritto a expired (graceSec=0).
  // Per-service perché il grace è nel registry, non una costante globale.
  let movedToGrace = 0
  let expiredCount = 0
  for (const svc of ALL_SERVICES) {
    const grace = getService(svc).graceSec
    if (grace > 0) {
      const r = await db
        .prepare(
          "UPDATE entitlements SET status='grace', grace_until = paid_until + ?, updated_at = ? " +
            "WHERE service = ? AND status='active' AND paid_until IS NOT NULL AND paid_until <= ?",
        )
        .bind(grace, now, svc, now)
        .run()
      movedToGrace += r.meta.changes ?? 0
    } else {
      const r = await db
        .prepare(
          "UPDATE entitlements SET status='expired', updated_at = ? " +
            "WHERE service = ? AND status='active' AND paid_until IS NOT NULL AND paid_until <= ?",
        )
        .bind(now, svc, now)
        .run()
      expiredCount += r.meta.changes ?? 0
    }
  }

  // 3. grace con finestra scaduta -> expired (NON delete: storico pagamenti).
  const expiredGrace = await db
    .prepare("UPDATE entitlements SET status='expired', updated_at = ? WHERE status='grace' AND grace_until IS NOT NULL AND grace_until <= ?")
    .bind(now, now)
    .run()
  expiredCount += expiredGrace.meta.changes ?? 0

  return {
    freed_pending: freedPending.meta.changes ?? 0,
    moved_to_grace: movedToGrace,
    expired: expiredCount,
  }
}
