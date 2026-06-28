// Ciclo di vita delle entry: calcolo scadenze + manutenzione (pending/grace).
// Spec: "PROGETTO-NIP05-FLECTOS.md" §5, §7.6.

import type { Tier } from './db'

// ~365 giorni. (Niente fuso/anni bisestili: per uno scadenzario di nomi va bene.)
const YEAR_SEC = 365 * 24 * 60 * 60

// Grace period dopo la scadenza: ~30 giorni in cui solo il titolare può rinnovare.
export const GRACE_PERIOD_SEC = 30 * 24 * 60 * 60

// Finestra dopo la REVOCA: "qualche giorno" in cui solo il titolare originale
// può ri-registrare il nome; scaduta, torna libero per tutti (stessa logica
// della scadenza, applicata alla revoca volontaria).
export const REVOKE_GRACE_SEC = 7 * 24 * 60 * 60

// Quanto tenere gli id degli eventi di auth consumati (anti-replay): basta poco
// più della finestra di freschezza NIP-98 (60s), 1h con margine abbondante.
const AUTH_PRUNE_AGE_SEC = 60 * 60

/**
 * Scadenza per un tier a partire da `fromSec`. lifetime => null (mai scade).
 * Usata da reserve/renew (al pagamento) per calcolare `expires_at`.
 */
export function tierToExpiry(tier: Tier, fromSec: number): number | null {
  switch (tier) {
    case 'lifetime':
      return null
    case '5y':
      return fromSec + 5 * YEAR_SEC
    case '1y':
    default:
      return fromSec + YEAR_SEC
  }
}

export interface MaintenanceSummary {
  freed_pending: number
  moved_to_grace: number
  freed_grace: number
  freed_revoked: number
  pruned_auth: number
}

/**
 * Passata di manutenzione (idempotente, sicura a ogni esecuzione):
 *  1. pending con TTL scaduto e mai pagati -> rimossi (nome torna libero)
 *  2. active scaduti -> grace (grace_until = expires_at + 30gg)
 *  3. grace scaduti -> rimossi (nome torna nel pool pubblico)
 *  4. revoked con finestra di reclaim scaduta -> rimossi (tornano liberi)
 *  5. used_auth_events vecchi -> potati
 *
 * I revoked con grace_until NULL (revoche "legacy", pre-finestra) restano:
 * non hanno scadenza di reclaim, quindi non vengono liberati automaticamente.
 * I reminder NIP-17 NON sono qui: richiedono la chiave dell'account di servizio
 * Flectos (decisione/credenziale ancora da prendere) -> step successivo.
 */
export async function runMaintenance(db: D1Database, now: number): Promise<MaintenanceSummary> {
  const freedPending = await db
    .prepare("DELETE FROM names WHERE status='pending' AND reserved_until IS NOT NULL AND reserved_until <= ?")
    .bind(now)
    .run()

  const movedToGrace = await db
    .prepare(
      "UPDATE names SET status='grace', grace_until = expires_at + ?, updated_at = ? " +
        "WHERE status='active' AND expires_at IS NOT NULL AND expires_at <= ?",
    )
    .bind(GRACE_PERIOD_SEC, now, now)
    .run()

  const freedGrace = await db
    .prepare("DELETE FROM names WHERE status='grace' AND grace_until IS NOT NULL AND grace_until <= ?")
    .bind(now)
    .run()

  // Revoche con finestra di reclaim scaduta: il nome torna libero per tutti.
  const freedRevoked = await db
    .prepare("DELETE FROM names WHERE status='revoked' AND grace_until IS NOT NULL AND grace_until <= ?")
    .bind(now)
    .run()

  const prunedAuth = await db
    .prepare('DELETE FROM used_auth_events WHERE used_at < ?')
    .bind(now - AUTH_PRUNE_AGE_SEC)
    .run()

  return {
    freed_pending: freedPending.meta.changes ?? 0,
    moved_to_grace: movedToGrace.meta.changes ?? 0,
    freed_grace: freedGrace.meta.changes ?? 0,
    freed_revoked: freedRevoked.meta.changes ?? 0,
    pruned_auth: prunedAuth.meta.changes ?? 0,
  }
}
